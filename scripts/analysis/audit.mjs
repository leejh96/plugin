import { styleKeys } from './dom.mjs'

const states = ['selected', 'expanded', 'pressed', 'checked', 'disabled', 'focused', 'invalid', 'required']
const sizes = ['minWidth', 'minHeight', 'minFont']
const flags = ['inside', 'hit', 'fit']
const axes = ['row', 'column']
const keys = ['selector', 'count', 'reference', 'match', 'axis', 'gap', 'minGap', 'align', 'tolerance',
  'state', 'minContrast', ...sizes, ...flags]
const metrics = [...styleKeys, 'fontFamily', 'borderTopWidth', 'borderTopColor', 'borderTopStyle', 'width', 'height']
const bounded = (n, min, max) => Number.isFinite(n) && n >= min && n <= max
const selector = s => typeof s === 'string' && s.length <= 200 && s.trim().length > 0
const object = value => value && typeof value === 'object' && !Array.isArray(value)

export function validateAudit(spec) {
  const invalid = () => { throw Error('Invalid component audit. See docs/AUDIT.md') }
  if (!object(spec) || Object.keys(spec).some(key => !keys.includes(key)) || !selector(spec.selector) ||
      !Number.isInteger(spec.count) || !bounded(spec.count, 1, 64)) invalid()
  for (const key of sizes) if (key in spec && !bounded(spec[key], 0.01, 8192)) invalid()
  for (const key of flags) if (key in spec && spec[key] !== true) invalid()
  if ('minContrast' in spec && !bounded(spec.minContrast, 1, 21)) invalid()
  if ('state' in spec && (!object(spec.state) || !Object.keys(spec.state).length ||
      Object.entries(spec.state).some(([key, value]) => !states.includes(key) || typeof value !== 'boolean'))) invalid()
  if ('reference' in spec || 'match' in spec) {
    if (!selector(spec.reference) || spec.reference === spec.selector ||
        !Array.isArray(spec.match) || !spec.match.length || spec.match.length > metrics.length ||
        new Set(spec.match).size !== spec.match.length || spec.match.some(key => !metrics.includes(key))) invalid()
  }
  if (['axis', 'align', 'gap', 'minGap'].some(k => k in spec)) {
    if (!axes.includes(spec.axis) || spec.count < 2 ||
        !['gap', 'minGap', 'align'].some(k => k in spec) || ('gap' in spec && 'minGap' in spec)) invalid()
    for (const key of ['gap', 'minGap']) if (key in spec && !bounded(spec[key], 0, 8192)) invalid()
    if ('align' in spec && !['start', 'center', 'end'].includes(spec.align)) invalid()
  }
  if ('tolerance' in spec && (!bounded(spec.tolerance, 0, 4) ||
      !('align' in spec || 'gap' in spec || spec.match?.some(k => ['width','height'].includes(k))))) invalid()
}

// Runs in pageStats. Return only counts, rule names, indices and numeric diagnostics.
// A same-page reference is checked for layout and compared without exporting font names or text.
export function inspectGroup(spec, { inspect, bounds, prop, attribute, disabled, active }) {
  let elements, ref
  try {
    elements = document.querySelectorAll(spec.selector)
    if (elements.length !== spec.count) return { error: 'count', count: elements.length }
    if (spec.reference) {
      const refs = document.querySelectorAll(spec.reference)
      if (refs.length !== 1 || [...elements].includes(refs[0]) || !inspect(refs[0]).visibleBox)
        return { error: 'reference' }
      ref = refs[0]
    }
  } catch {
    return { error: 'selector' }
  }
  // Flat, opaque sRGB only. Reject uncertain paint rather than assuming a white background.
  function contrast(element, visibleBox) {
    const rgb = value => {
      const m = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(value)
      if (!m) return null
      const [r, g, b] = m.slice(1).map(v => Number(v) / 255)
        .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const style = getComputedStyle(element)
    const fg = rgb(style.color)
    if (!(element instanceof HTMLElement) || !(parseFloat(style.fontSize) > 0) ||
        parseFloat(style.webkitTextStrokeWidth) > 0) return null
    const range = document.createRange()
    range.selectNodeContents(element)
    if (!visibleBox || ![...range.getClientRects()].some(r => r.width > 0 && r.height > 0 &&
      r.right > visibleBox.x && r.left < visibleBox.x + visibleBox.width &&
      r.bottom > visibleBox.y && r.top < visibleBox.y + visibleBox.height)) return null
    if (fg == null || !prop(element, 'textContent')?.trim() || prop(element, 'childElementCount') ||
        style.textShadow !== 'none' || (style.webkitTextFillColor && style.webkitTextFillColor !== style.color)) return null
    let bg
    for (let el = element; el; el = prop(el, 'parentElement')) {
      const st = getComputedStyle(el)
      if (st.display === 'contents') continue
      if (st.clipPath !== 'none' || st.maskImage !== 'none' || st.clip !== 'auto') return null
      if (st.contentVisibility === 'hidden' || st.opacity !== '1' || st.filter !== 'none' || st.mixBlendMode !== 'normal') return null
      if (bg != null) continue
      if (st.backgroundImage !== 'none' || st.backgroundClip === 'text' || st.boxShadow.includes('inset')) return null
      if (st.backgroundColor === 'rgba(0, 0, 0, 0)') continue
      bg = rgb(st.backgroundColor)
      if (bg == null) return null
    }
    return bg == null ? null : (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)
  }
  function state(el, key) {
    // A custom radio often hides the input visually. Inspect the label's geometry and
    // the linked control's state without certifying an invisible hit target on its own.
    if (el instanceof HTMLLabelElement && el.control) el = el.control
    if (key === 'focused') return el === active
    if (key === 'disabled') return disabled(el)
    const aria = attribute(el, 'aria-' + key)
    const value = aria === 'true' ? true : aria === 'false' ? false : null
    const native = key === 'selected' && el instanceof HTMLOptionElement ||
      key === 'checked' && el instanceof HTMLInputElement && ['checkbox','radio'].includes(el.type) ||
      key === 'required' && (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)
    if (!native) return value
    if (key === 'checked' && el.indeterminate) return null
    return aria !== null && value !== el[key] ? null : el[key]
  }
  const { tolerance = 0.5 } = spec
  const row = spec.axis === 'row'
  const cross = box => {
    const start = row ? box.top : box.left
    const span = row ? box.height : box.width
    return start + span * ({ start: 0, center: 0.5, end: 1 })[spec.align]
  }
  const refStyle = ref && getComputedStyle(ref)
  const refBox = ref && bounds(ref)
  const failures = []
  let first, previous
  elements.forEach((el, i) => {
    const fail = (rule, actual) => failures.push({ item: i + 1, rule, ...(Number.isFinite(actual) ? { actual } : {}) })
    const box = bounds(el)
    const view = inspect(el)
    const style = getComputedStyle(el)
    if (!view.visibleBox || style.contentVisibility === 'hidden') fail('visible')
    if (spec.inside && (view.viewport !== 'inside' || view.clippedByAncestor)) fail('inside')
    if (spec.hit && view.pointerHit !== 'hit') fail('hit')
    if (spec.fit && (prop(el, 'scrollWidth') > prop(el, 'clientWidth') || prop(el, 'scrollHeight') > prop(el, 'clientHeight')))
      fail('fit')
    if (spec.minWidth && box.width < spec.minWidth) fail('minWidth', box.width)
    if (spec.minHeight && box.height < spec.minHeight) fail('minHeight', box.height)
    const font = parseFloat(style.fontSize)
    if (spec.minFont && !(font >= spec.minFont)) fail('minFont', font)
    if (spec.minContrast) {
      const ratio = contrast(el, view.visibleBox)
      if (ratio == null) fail('contrastUnknown')
      else if (ratio < spec.minContrast) fail('minContrast', ratio)
    }
    for (const [key, expected] of Object.entries(spec.state ?? {}))
      if (state(el, key) !== expected) fail(key)
    for (const key of spec.match ?? []) {
      if (key === 'width' || key === 'height') {
        const delta = box[key] - refBox[key]
        if (Math.abs(delta) > tolerance) fail(key, delta)
      } else if (style[key] !== refStyle[key]) fail(key)
    }
    if (!first) first = box
    if (previous && spec.axis) {
      const gap = row ? box.left - previous.right : box.top - previous.bottom
      if ((row ? box.left < previous.left : box.top < previous.top)) fail('order')
      if (spec.gap !== undefined && Math.abs(gap - spec.gap) > tolerance) fail('gap', gap)
      if (spec.minGap !== undefined && gap < spec.minGap) fail('minGap', gap)
      const delta = spec.align && cross(box) - cross(first)
      if (spec.align && Math.abs(delta) > tolerance) fail('align', delta)
    }
    previous = box
  })
  return { count: elements.length, failures }
}

export function assessAudit(step, spec, result) {
  const failed = { step, type: 'audit', status: 'failed' }
  if (result?.error === 'count' && Number.isSafeInteger(result.count) && result.count >= 0)
    return { ...failed, error: 'count', count: result.count }
  if (['reference','selector'].includes(result?.error)) return { ...failed, error: result.error }
  const allowed = new Set([...states, ...flags, ...sizes, ...metrics, 'minContrast', 'contrastUnknown',
    'visible', 'order', 'gap', 'minGap', 'align'])
  if (!object(result) || Object.keys(result).some(k => !['count','failures'].includes(k)) ||
      result.count !== spec.count || !Array.isArray(result.failures) ||
      Array.from(result.failures).some(f => !object(f) || !Number.isInteger(f.item) || !bounded(f.item, 1, spec.count) ||
        !allowed.has(f.rule) || ('actual' in f && !Number.isFinite(f.actual)) ||
        Object.keys(f).some(k => !['item', 'rule', 'actual'].includes(k)))) return { ...failed, error: 'invalid-observation' }
  return { step, type: 'audit', status: result.failures.length ? 'failed' : 'passed',
    count: result.count, failures: result.failures }
}
