import { randomUUID } from 'node:crypto'
import { validateCopy, previewCopy, captureAndRestore } from './analysis/copy.mjs'
import { readPng } from './analysis/compare.mjs'
import { join, resolve } from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { withMcp } from './mcp-client.mjs'
import { assessMeasure, styleKeys, validateMeasure } from './analysis/dom.mjs'
import { assessAudit, inspectGroup, validateAudit } from './analysis/audit.mjs'
import { inventory } from './analysis/inventory.mjs'

const range = (x, min, max) => Number.isInteger(x) && x >= min && x <= max
export function plan(url, size = '1366x768', steps = []) {
  const { protocol, hostname, username, password } = new URL(url)
  if (
    !['http:', 'https:'].includes(protocol) ||
    username ||
    password ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(hostname)
  )
    throw Error('로컬 테스트 URL만 입력하세요')
  const match = /^(\d+)x(\d+)$/.exec(size)
  const width = Number(match?.[1]),
    height = Number(match?.[2])
  if (!range(width, 240, 4096) || !range(height, 200, 4096)) throw Error('Invalid viewport')
  if (!Array.isArray(steps) || steps.length > 60) throw Error('Expected up to 60 steps')
  const shots = []
  for (const [index, step] of steps.entries()) {
    if (!step || Object.keys(step).length !== 1) throw Error('One action per step')
    const [k, v] = Object.entries(step)[0]
    if (k === 'copy') {
      if (width * height > 4096 * 2160) throw Error('Copy preview exceeds PNG pixel limit')
      shots.push(...validateCopy(v))
      continue
    }
    if (k === 'audit') {
      validateAudit(v)
      continue
    }
    if (k === 'measure') {
      validateMeasure(v)
      continue
    }
    if (k === 'wait' && range(v, 1, 30)) continue
    if (
      k === 'click' &&
      Array.isArray(v) &&
      v.length === 2 &&
      range(v[0], 0, width - 1) &&
      range(v[1], 0, height - 1)
    )
      continue
    if (k === 'key' && typeof v === 'string' && /^[\w+ -]{1,48}$/.test(v)) continue
    if (['shot', 'inventory'].includes(k) && typeof v === 'string' && /^[a-z0-9][a-z0-9_-]{0,40}$/.test(v)) {
      shots.push(v)
      continue
    }
    if (['expect', 'select'].includes(k) && typeof v === 'string' && v.length && v.length <= 200) continue
    throw Error('Invalid step ' + (index + 1))
  }
  if (new Set([...shots, 'final']).size !== shots.length + 1) throw Error('Duplicate or reserved shot name')
  return { url, width, height, steps }
}

// This function executes in the page. A measurement uses the same clip and hit tests as a focus shot.
function pageStats(request, audit) {
  const controlLimit = 80
  const eps = 0.5
  const knownRoles = new Set([
    'button',
    'link',
    'textbox',
    'searchbox',
    'combobox',
    'listbox',
    'option',
    'checkbox',
    'radio',
    'switch',
    'slider',
    'spinbutton',
    'tab',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'treeitem',
    'gridcell',
    'dialog',
    'alertdialog',
  ])
  // Named form controls can mask inherited methods and getters, including parentElement.
  const prop = (el, key) => el instanceof HTMLFormElement ? Reflect.get(HTMLFormElement.prototype, key, el) : el[key]
  const bounds = (el) => Element.prototype.getBoundingClientRect.call(el)
  const hasRects = (el) => Element.prototype.getClientRects.call(el).length > 0
  const disabled = (el) => Element.prototype.matches.call(el, ':disabled,[aria-disabled=true]')
  const attribute = (el, key) => Element.prototype.getAttribute.call(el, key)
  const visible = (el) => hasRects(el) && getComputedStyle(el).visibility !== 'hidden'
  const rect = (el) => {
    const { x, y, width, height } = bounds(el)
    return { x, y, width, height }
  }
  const createsFixedCB = (st) =>
    st.transform !== 'none' ||
    [st.translate, st.rotate, st.scale].some((v) => v && v !== 'none') ||
    st.willChange.split(',').some((v) =>
      ['transform', 'translate', 'rotate', 'scale', 'perspective', 'filter', 'backdrop-filter'].includes(v.trim())) ||
    st.contentVisibility === 'auto' ||
    st.filter !== 'none' ||
    st.perspective !== 'none' ||
    (st.backdropFilter && st.backdropFilter !== 'none') ||
    /\b(paint|layout|strict|content)\b/.test(st.contain)
  function* ancestors(node, forClipping = false) {
    const seen = new Set([node])
    while (true) {
      if (forClipping && Element.prototype.matches.call(node, ':is(:popover-open,:modal,:fullscreen)')) return
      const parent = Reflect.get(Node.prototype, 'parentElement', node)
      const tree = parent ? null : Node.prototype.getRootNode.call(node)
      node = parent || (tree instanceof ShadowRoot && tree.host)
      if (!node || seen.has(node)) return
      seen.add(node)
      yield node
    }
  }
  const isTransparent = (st) => {
    const op = parseFloat(st.opacity)
    return Number.isFinite(op) && op <= 0
  }
  const inspect = (active) => {
    const activeStyle = getComputedStyle(active)
    const b = bounds(active)
    const hasBox = hasRects(active) && b.width > 0 && b.height > 0
    let isShown = hasBox && activeStyle.visibility === 'visible' && !isTransparent(activeStyle)
    const viewport =
      !hasBox || b.right <= 0 || b.left >= innerWidth || b.bottom <= 0 || b.top >= innerHeight
        ? 'outside'
        : b.left >= -eps && b.top >= -eps && b.right <= innerWidth + eps && b.bottom <= innerHeight + eps
          ? 'inside'
          : 'partial'
    let vLeft = isShown ? Math.max(b.left, 0) : 0
    let vTop = isShown ? Math.max(b.top, 0) : 0
    let vRight = isShown ? Math.min(b.right, innerWidth) : 0
    let vBottom = isShown ? Math.min(b.bottom, innerHeight) : 0
    let pos = activeStyle.position
    let absStop = pos === 'absolute' ? prop(active, 'offsetParent') : null
    let clippedByAncestor = false
    let clippedByScrollable = false
    let clippedByUnscrollable = false
    let anyScrollableAncestor = false
    for (const cur of ancestors(active, true)) {
      const st = getComputedStyle(cur)
      if (st.display === 'contents') continue
      if (isTransparent(st) || st.contentVisibility === 'hidden') isShown = false
      if (cur === document.documentElement || cur === document.body) continue
      if (pos === 'fixed' && !createsFixedCB(st)) continue
      if (pos === 'absolute' && cur !== absStop && st.position === 'static' && !createsFixedCB(st)) continue
      pos = st.position
      absStop = pos === 'absolute' ? prop(cur, 'offsetParent') : null
      if (st.display === 'inline') continue
      const ox = st.overflowX
      const oy = st.overflowY
      const containClips = /\b(paint|strict|content)\b/.test(st.contain)
      const clipsX = ['hidden', 'clip', 'scroll', 'auto', 'overlay'].includes(ox) || containClips
      const clipsY = ['hidden', 'clip', 'scroll', 'auto', 'overlay'].includes(oy) || containClips
      const canScrollX = (ox === 'auto' || ox === 'scroll' || ox === 'overlay') && prop(cur, 'scrollWidth') > prop(cur, 'clientWidth') + 1
      const canScrollY = (oy === 'auto' || oy === 'scroll' || oy === 'overlay') && prop(cur, 'scrollHeight') > prop(cur, 'clientHeight') + 1
      if (canScrollX || canScrollY) anyScrollableAncestor = true
      if (clipsX || clipsY) {
        const ar = bounds(cur)
        const ow = prop(cur, 'offsetWidth') || 0
        const oh = prop(cur, 'offsetHeight') || 0
        const scaleX = ow > 0 ? Math.max(0, ar.width / ow) : 1
        const scaleY = oh > 0 ? Math.max(0, ar.height / oh) : 1
        const bl = parseFloat(st.borderLeftWidth) || 0
        const br = parseFloat(st.borderRightWidth) || 0
        const bt = parseFloat(st.borderTopWidth) || 0
        const bb = parseFloat(st.borderBottomWidth) || 0
        const leftInset = Math.max(bl, prop(cur, 'clientLeft') || 0)
        const topInset = Math.max(bt, prop(cur, 'clientTop') || 0)
        const left = ar.left + leftInset * scaleX
        const top = ar.top + topInset * scaleY
        const right =
          ow > 0
            ? Math.min(ar.right - br * scaleX, left + prop(cur, 'clientWidth') * scaleX)
            : ar.right - br * scaleX
        const bottom =
          oh > 0
            ? Math.min(ar.bottom - bb * scaleY, top + prop(cur, 'clientHeight') * scaleY)
            : ar.bottom - bb * scaleY
        const margin = parseFloat(st.overflowClipMargin) || 0
        const marginX = ox === 'clip' || (containClips && ox === 'visible') ? margin * scaleX : 0
        const marginY = oy === 'clip' || (containClips && oy === 'visible') ? margin * scaleY : 0
        const clipLeft = left - marginX
        const clipTop = top - marginY
        const clipRight = right + marginX
        const clipBottom = bottom + marginY
        if (clipsX) {
          if (hasBox && (b.left < clipLeft - eps || b.right > clipRight + eps)) {
            clippedByAncestor = true
            if (canScrollX) clippedByScrollable = true
            else clippedByUnscrollable = true
          }
          if (isShown) {
            vLeft = Math.max(vLeft, clipLeft)
            vRight = Math.min(vRight, clipRight)
          }
        }
        if (clipsY) {
          if (hasBox && (b.top < clipTop - eps || b.bottom > clipBottom + eps)) {
            clippedByAncestor = true
            if (canScrollY) clippedByScrollable = true
            else clippedByUnscrollable = true
          }
          if (isShown) {
            vTop = Math.max(vTop, clipTop)
            vBottom = Math.min(vBottom, clipBottom)
          }
        }
      }
    }
    const visibleBox =
      isShown && vRight > vLeft && vBottom > vTop
        ? { x: vLeft, y: vTop, width: vRight - vLeft, height: vBottom - vTop }
        : null
    let pointerHit = 'unmeasured'
    if (visibleBox) {
      const cx = Math.min(Math.max(visibleBox.x + visibleBox.width / 2, 0), Math.max(0, innerWidth - 0.01))
      const cy = Math.min(Math.max(visibleBox.y + visibleBox.height / 2, 0), Math.max(0, innerHeight - 0.01))
      let hit = document.elementFromPoint(cx, cy)
      const seen = new Set()
      while (hit && !seen.has(hit)) {
        seen.add(hit)
        const inner = prop(hit, 'shadowRoot')?.elementFromPoint(cx, cy)
        if (!inner) break
        hit = inner
      }
      if (hit) pointerHit = hit === active || [...ancestors(hit)].includes(active) ? 'hit' : 'occluded'
    }
    return {
      box: { x: b.x, y: b.y, width: b.width, height: b.height },
      viewport,
      visibleBox,
      clippedByAncestor,
      scrollableAncestor: clippedByAncestor ? clippedByScrollable && !clippedByUnscrollable : anyScrollableAncestor,
      pointerHit,
    }
  }
  let active = document.activeElement
  const seen = new Set()
  while (active && !seen.has(active)) {
    seen.add(active)
    const inner = prop(active, 'shadowRoot')?.activeElement
    if (!inner) break
    active = inner
  }
  if (request?.audit) return audit(request.audit, { inspect, bounds, prop, attribute, disabled, active })
  if (request) {
    const find = (key) => {
      let matches
      try {
        matches = document.querySelectorAll(request[key])
      } catch {
        return { error: key + ':invalid' }
      }
      if (matches.length !== 1) return { error: key + (matches.length ? ':multiple' : ':missing') }
      return { element: matches[0] }
    }
    const target = find('selector')
    if (target.error) return target
    const el = target.element
    const stats = inspect(el)
    const b = bounds(el)
    const hasBox = hasRects(el)
    const style = getComputedStyle(el)
    const actual = {
      x: hasBox ? b.x : null,
      y: hasBox ? b.y : null,
      width: hasBox ? b.width : null,
      height: hasBox ? b.height : null,
      right: hasBox ? b.right : null,
      bottom: hasBox ? b.bottom : null,
      visible: !!stats.visibleBox,
      viewport: stats.viewport,
      clippedByAncestor: stats.clippedByAncestor,
      pointerHit: stats.pointerHit,
      overflowX: hasBox && prop(el, 'scrollWidth') > prop(el, 'clientWidth'),
      overflowY: hasBox && prop(el, 'scrollHeight') > prop(el, 'clientHeight'),
      focused: el === active,
      disabled: disabled(el),
    }
    for (const key of request.styleKeys) actual[key] = style[key]
    if (request.relativeTo) {
      const ref = find('relativeTo')
      if (ref.error) return ref
      if (ref.element === el) return { error: 'relativeTo:same' }
      if (!hasBox || !hasRects(ref.element)) return { error: 'relativeTo:no-box' }
      const r = bounds(ref.element)
      Object.assign(actual, {
        gapX: b.left - r.right,
        gapY: b.top - r.bottom,
        centerX: b.left + b.width / 2 - (r.left + r.width / 2),
        centerY: b.top + b.height / 2 - (r.top + r.height / 2),
        leftDelta: b.left - r.left,
        rightDelta: b.right - r.right,
        topDelta: b.top - r.top,
        bottomDelta: b.bottom - r.bottom,
      })
    }
    return { actual }
  }
  const buttons = Array.from(document.querySelectorAll('button,[role=button],a[href]')).filter(visible)
  const pressed = []
  for (let i = 0; i < buttons.length; i++) {
    if (attribute(buttons[i], 'aria-pressed') === 'true') pressed.push(i)
  }
  const sampled = buttons.slice(0, controlLimit)
  const controls = sampled.map((el) => ({
    box: rect(el),
    type: prop(el, 'tagName'),
    fontSize: getComputedStyle(el).fontSize,
    overflow: prop(el, 'clientWidth') > 0 && prop(el, 'scrollWidth') > prop(el, 'clientWidth') + 1,
    disabled: disabled(el),
    verticalOverflow: prop(el, 'clientHeight') > 0 && prop(el, 'scrollHeight') > prop(el, 'clientHeight') + 1,
  }))
  let focus = null
  if (active && active !== document.body && active !== document.documentElement) {
    const rawRole = attribute(active, 'role')?.trim().toLowerCase() || ''
    focus = {
      type: prop(active, 'tagName'),
      inputType: prop(active, 'tagName') === 'INPUT' ? active.type : null,
      role: knownRoles.has(rawRole) ? rawRole : null,
      inSample: sampled.includes(active),
      ...inspect(active),
    }
  }
  return {
    documentWidth: document.documentElement.scrollWidth,
    viewport: [innerWidth, innerHeight],
    lang: document.documentElement.lang,
    canvases: Array.from(document.querySelectorAll('canvas')).filter(visible).map(rect),
    buttons: buttons.length,
    pressed,
    controls,
    documentHeight: document.documentElement.scrollHeight,
    dpr: Number(window.devicePixelRatio || 1),
    controlSample: {
      limit: controlLimit,
      sampled: sampled.length,
      total: buttons.length,
    },
    focus,
  }
}
export class CaptureMismatch extends Error {
  constructor(message, report) {
    super(message)
    this.report = report
  }
}

export async function capture(recipe, job, output, onStage) {
  const cwd = resolve(output)
  await mkdir(cwd, { recursive: false })
  const { url, width, height, steps } = job
  // Automatic MCP accessibility snapshots run before our measurements and can crash
  // on a form control named getAttribute. Explicit CSS checks need no ARIA snapshot.
  const session = steps.some((step) => step.measure || step.audit || step.copy || step.inventory)
    ? { ...recipe, args: [...recipe.args, '--snapshot-mode', 'none'] }
    : recipe
  return withMcp(
    session,
    async ({ call, server }) => {
      const images = []
      const measurements = []
      const copyPreviews = []
      const failed = []
      const failedPreviews = []
      const text = async (name, args) =>
        (await call(name, args)).content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('\n')
      const evaluate = async (request, probe = pageStats) => {
        const helper = probe === pageStats && request?.audit ? ', ' + inspectGroup : ''
        const fn = '() => (' + probe + ')(' + JSON.stringify(request) + helper + ')'
        const stats = await text('browser_evaluate', { function: fn, format: 'json' })
        const json = stats.match(/### Result\s+([\s\S]*?)(?=\n### |$)/)?.[1]
        if (!json) throw Error('Missing page metrics')
        return JSON.parse(json)
      }
      const shot = async (label) => {
        const filename = label + '.png'
        await call('browser_take_screenshot', { filename, type: 'png', scale: 'css' })
        const data = await readFile(join(cwd, filename))
        if (
          data.readUInt32BE(0) !== 0x89504e47 ||
          data.readUInt32BE(16) !== width ||
          data.readUInt32BE(20) !== height
        )
          throw Error('Unexpected screenshot resolution')
        images.push({ filename, metrics: await evaluate(null) })
      }
      const preview = async (spec, step) => {
        const [original, masked, restored] = validateCopy(spec)
        const key = 'dm-' + randomUUID()
        await shot(original)
        const result = await evaluate({ selector: spec.selector, key }, previewCopy)
        if (result.error) throw Error('Copy preview step ' + step + ': ' + result.error)
        await captureAndRestore(() => shot(masked), () => evaluate({ key, restore: true }, previewCopy))
        await shot(restored)
        const pixels = (label) => readPng(join(cwd, label + '.png')).data
        const baseline = pixels(original)
        const changed = !pixels(masked).equals(baseline)
        const stable = pixels(restored).equals(baseline)
        copyPreviews.push({ step, original, masked, restored, ranges: result.ranges, changed, stable })
        if (!changed || !stable) failedPreviews.push(step)
      }
      onStage?.({ action: 'resize' })
      await call('browser_resize', { width, height })
      onStage?.({ action: 'navigate' })
      await call('browser_navigate', { url })
      for (const [index, step] of steps.entries()) {
        // Diagnose adjacent assertions together, but never interact after a failed precondition.
        if ((failed.length || failedPreviews.length) && !step.measure && !step.audit && !step.shot && !step.inventory) break
        onStage?.({ step: index + 1, action: Object.keys(step)[0] })
        if (step.copy) await preview(step.copy, index + 1)
        if (step.audit) {
          const result = await evaluate({ audit: step.audit })
          const check = assessAudit(index + 1, step.audit, result)
          measurements.push(check)
          if (check.status === 'failed') failed.push(check.step)
        }
        if (step.measure) {
          const { selector, relativeTo } = step.measure
          const result = await evaluate({ selector, relativeTo, styleKeys })
          const check = assessMeasure(index + 1, step.measure, result)
          measurements.push(check)
          if (check.status === 'failed') failed.push(check.step)
        }
        if (step.key) await call('browser_press_key', { key: step.key })
        if (step.select) await call('browser_click', { target: step.select })
        if (step.click) await call('browser_mouse_click_xy', { x: step.click[0], y: step.click[1] })
        if (step.wait) await call('browser_wait_for', { time: step.wait })
        if (step.expect) await call('browser_wait_for', { text: step.expect })
        if (step.shot) await shot(step.shot)
        if (step.inventory) {
          await shot(step.inventory)
          images.at(-1).inventory = await evaluate(null, inventory)
        }
      }
      onStage?.({ action: 'finalize' })
      await shot('final')
      const errors = await text('browser_console_messages', { level: 'error' })
      const report = { server, origin: new URL(url).origin, width, height, images, errors }
      if (measurements.length) report.measurements = measurements
      if (copyPreviews.length) report.copyPreviews = copyPreviews
      await writeFile(join(cwd, 'capture.json'), JSON.stringify(report, null, 2), { flag: 'wx' })
      const issues = []
      if (failedPreviews.length) issues.push('Unchanged or unstable copy preview at steps ' + failedPreviews.join(', '))
      if (failed.length) issues.push('DOM measurement failed at steps ' + failed.join(', '))
      if (issues.length) throw new CaptureMismatch(issues.join(' / ') + ' (capture.json, final.png)', report)
      return report
    },
    { cwd },
  )
}
