import { join, resolve } from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { withMcp } from './mcp-client.mjs'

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
  for (const step of steps) {
    if (!step || Object.keys(step).length !== 1) throw Error('One action per step')
    const [k, v] = Object.entries(step)[0]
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
    if (k === 'shot' && typeof v === 'string' && /^[a-z0-9][a-z0-9_-]{0,40}$/.test(v)) continue
    if (['expect', 'select'].includes(k) && typeof v === 'string' && v.length && v.length <= 200) continue
    throw Error('Invalid step: ' + k)
  }
  const shots = steps.flatMap((step) => (step.shot ? [step.shot] : []))
  if (new Set([...shots, 'final']).size !== shots.length + 1) throw Error('Duplicate or reserved shot name')
  return { url, width, height, steps }
}

const pageStats = String(() => {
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
  const visible = (el) => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'
  const rect = (el) => {
    const { x, y, width, height } = el.getBoundingClientRect()
    return { x, y, width, height }
  }
  const createsFixedCB = (st) =>
    st.transform !== 'none' ||
    st.filter !== 'none' ||
    st.perspective !== 'none' ||
    (st.backdropFilter && st.backdropFilter !== 'none') ||
    /\b(paint|layout|strict|content)\b/.test(st.contain)
  const containsNode = (root, node) => {
    let cur = node
    while (cur) {
      if (cur === root) return true
      cur = cur.parentNode || cur.host || null
    }
    return false
  }
  const isTransparent = (st) => {
    const op = parseFloat(st.opacity)
    return Number.isFinite(op) && op <= 0
  }
  const buttons = Array.from(document.querySelectorAll('button,[role=button],a[href]')).filter(visible)
  const pressed = []
  for (let i = 0; i < buttons.length; i++) {
    if (buttons[i].getAttribute('aria-pressed') === 'true') pressed.push(i)
  }
  const sampled = buttons.slice(0, controlLimit)
  const controls = sampled.map((el) => ({
    box: rect(el),
    type: el.tagName,
    fontSize: getComputedStyle(el).fontSize,
    overflow: el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1,
    disabled: el.matches(':disabled,[aria-disabled=true]'),
    verticalOverflow: el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 1,
  }))
  let active = document.activeElement
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
  let focus = null
  if (active && active !== document.body && active !== document.documentElement) {
    const activeStyle = getComputedStyle(active)
    const b = active.getBoundingClientRect()
    const hasBox = active.getClientRects().length > 0 && b.width > 0 && b.height > 0
    let isShown = hasBox && activeStyle.visibility !== 'hidden' && !isTransparent(activeStyle)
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
    let absStop = pos === 'absolute' ? active.offsetParent : null
    let cur = active
    let clippedByAncestor = false
    let clippedByScrollable = false
    let clippedByUnscrollable = false
    let anyScrollableAncestor = false
    while (true) {
      const parent = cur.parentElement || (cur.getRootNode && cur.getRootNode().host) || null
      if (!parent) break
      cur = parent
      const st = getComputedStyle(cur)
      if (isTransparent(st)) isShown = false
      if (cur === document.documentElement || cur === document.body) continue
      if (pos === 'fixed') {
        if (!createsFixedCB(st)) continue
        pos = st.position
        absStop = pos === 'absolute' ? cur.offsetParent : null
      } else if (pos === 'absolute') {
        const isCB = cur === absStop || st.position !== 'static' || createsFixedCB(st)
        if (!isCB) continue
        pos = st.position
        absStop = pos === 'absolute' ? cur.offsetParent : null
      } else {
        pos = st.position
        absStop = pos === 'absolute' ? cur.offsetParent : null
      }
      if (st.display === 'inline') continue
      const ox = st.overflowX
      const oy = st.overflowY
      const containClips = /\b(paint|strict|content)\b/.test(st.contain)
      const clipsX = ['hidden', 'clip', 'scroll', 'auto', 'overlay'].includes(ox) || containClips
      const clipsY = ['hidden', 'clip', 'scroll', 'auto', 'overlay'].includes(oy) || containClips
      const canScrollX = (ox === 'auto' || ox === 'scroll' || ox === 'overlay') && cur.scrollWidth > cur.clientWidth + 1
      const canScrollY = (oy === 'auto' || oy === 'scroll' || oy === 'overlay') && cur.scrollHeight > cur.clientHeight + 1
      if (canScrollX || canScrollY) anyScrollableAncestor = true
      if (clipsX || clipsY) {
        const ar = cur.getBoundingClientRect()
        const ow = typeof cur.offsetWidth === 'number' ? cur.offsetWidth : 0
        const oh = typeof cur.offsetHeight === 'number' ? cur.offsetHeight : 0
        const scaleX = ow > 0 ? Math.max(0, ar.width / ow) : 1
        const scaleY = oh > 0 ? Math.max(0, ar.height / oh) : 1
        const bl = parseFloat(st.borderLeftWidth) || 0
        const br = parseFloat(st.borderRightWidth) || 0
        const bt = parseFloat(st.borderTopWidth) || 0
        const bb = parseFloat(st.borderBottomWidth) || 0
        const leftInset = bl + Math.max(0, (cur.clientLeft || 0) - bl)
        const topInset = bt + Math.max(0, (cur.clientTop || 0) - bt)
        const clipLeft = ar.left + leftInset * scaleX
        const clipTop = ar.top + topInset * scaleY
        const clipRight =
          ow > 0
            ? Math.min(ar.right - br * scaleX, clipLeft + cur.clientWidth * scaleX)
            : ar.right - br * scaleX
        const clipBottom =
          oh > 0
            ? Math.min(ar.bottom - bb * scaleY, clipTop + cur.clientHeight * scaleY)
            : ar.bottom - bb * scaleY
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
      while (hit?.shadowRoot) {
        const inner = hit.shadowRoot.elementFromPoint(cx, cy)
        if (!inner || inner === hit) break
        hit = inner
      }
      if (hit) pointerHit = containsNode(active, hit) ? 'hit' : 'occluded'
    }
    const rawRole = active.getAttribute('role')?.trim().toLowerCase() || ''
    focus = {
      type: active.tagName,
      inputType: active.tagName === 'INPUT' ? active.type : null,
      role: knownRoles.has(rawRole) ? rawRole : null,
      inSample: sampled.includes(active),
      box: { x: b.x, y: b.y, width: b.width, height: b.height },
      viewport,
      visibleBox,
      clippedByAncestor,
      scrollableAncestor: clippedByAncestor ? clippedByScrollable && !clippedByUnscrollable : anyScrollableAncestor,
      pointerHit,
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
})
export async function capture(recipe, job, output) {
  const cwd = resolve(output)
  await mkdir(cwd, { recursive: false })
  const { url, width, height, steps } = job
  return withMcp(
    recipe,
    async ({ call, server }) => {
      const images = []
      const text = async (name, args) =>
        (await call(name, args)).content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('\n')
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
        const stats = await text('browser_evaluate', { function: pageStats })
        const json = stats.match(/### Result\s+([\s\S]*?)(?=\n### |$)/)?.[1]
        if (!json) throw Error('Missing page metrics')
        images.push({ filename, metrics: JSON.parse(json) })
      }
      await call('browser_resize', { width, height })
      await call('browser_navigate', { url })
      for (const step of steps) {
        if (step.key) await call('browser_press_key', { key: step.key })
        if (step.select) await call('browser_click', { target: step.select })
        if (step.click) await call('browser_mouse_click_xy', { x: step.click[0], y: step.click[1] })
        if (step.wait) await call('browser_wait_for', { time: step.wait })
        if (step.expect) await call('browser_wait_for', { text: step.expect })
        if (step.shot) await shot(step.shot)
      }
      await shot('final')
      const errors = await text('browser_console_messages', { level: 'error' })
      const report = { server, origin: new URL(url).origin, width, height, images, errors }
      await writeFile(join(cwd, 'capture.json'), JSON.stringify(report, null, 2), { flag: 'wx' })
      return report
    },
    { cwd },
  )
}
