// One controlled comparison per step. The analyst picks candidate copy, never a whole UI by default.
export function validateCopy(spec) {
  if (
    !spec || typeof spec !== 'object' || Array.isArray(spec) ||
    Object.keys(spec).some((key) => !['name', 'selector'].includes(key)) ||
    typeof spec.name !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,30}$/.test(spec.name) ||
    typeof spec.selector !== 'string' || !spec.selector.trim() || spec.selector.length > 200
  ) throw Error('Expected copy {name, selector}')
  return ['-original', '-masked', '-restored'].map((suffix) => spec.name + suffix)
}

// Always attempt restoration, retaining both causes if the page disappeared during a screenshot.
export async function captureAndRestore(captureMasked, restore) {
  let primary
  try {
    await captureMasked()
  } catch (error) {
    primary = error
  }
  try {
    const result = await restore()
    if (result?.restored !== true) throw Error('Copy preview lost during capture')
  } catch (error) {
    if (!primary) throw error
    throw new AggregateError([primary, error], 'Copy preview: ' + primary.message + ' / restore: ' + error.message)
  }
  if (primary) throw primary
}

// Serialized into a fresh measurement browser. Never pass page text or element identifiers back.
export function previewCopy({ selector, key, restore }) {
  if (!globalThis.CSS?.highlights || !globalThis.Highlight || !document.adoptedStyleSheets)
    return { error: 'unsupported' }
  const prefix = '::highlight(' + key + ')'
  if (restore) {
    const sheet = document.adoptedStyleSheets.find((item) => item.cssRules[0]?.selectorText === prefix)
    if (!sheet || !CSS.highlights.delete(key)) return { error: 'preview-lost' }
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((item) => item !== sheet)
    return { restored: true }
  }
  let found
  try {
    found = document.querySelectorAll(selector)
  } catch {
    return { error: 'invalid' }
  }
  if (found.length !== 1) return { error: found.length ? 'multiple' : 'missing' }
  const root = found[0]
  if (root === document.body || root === document.documentElement) return { error: 'too-broad' }
  if (CSS.highlights.has(key)) return { error: 'name-conflict' }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const mask = new Highlight()
  const selection = document.getSelection()
  const checked = new Set()
  let nodes = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (++nodes > 1000) return { error: 'too-broad' }
    const parent = node.parentElement
    if (!node.data.trim() || !(parent instanceof HTMLElement) || Element.prototype.closest.call(parent, 'script,style,textarea,select')) continue
    const style = getComputedStyle(parent)
    if (style.visibility !== 'visible') continue
    const range = new Range()
    range.selectNodeContents(node)
    if (![...range.getClientRects()].some((r) =>
      r.width > 0 && r.height > 0 && r.right > 0 && r.left < innerWidth && r.top < innerHeight && r.bottom > 0
    )) continue
    // Highlight color cannot reliably suppress selected text, decorative strokes or text-shaped backgrounds.
    if (selection && !selection.isCollapsed && selection.containsNode(node, true)) return { error: 'selected-text' }
    if (style.textShadow !== 'none' || parseFloat(style.webkitTextStrokeWidth) > 0) return { error: 'text-effect' }
    for (let el = parent; el && !checked.has(el); el = Reflect.get(Node.prototype, 'parentElement', el)) {
      checked.add(el)
      if (getComputedStyle(el).backgroundClip.includes('text')) return { error: 'text-effect' }
    }
    mask.add(range)
  }
  if (!mask.size) return { error: 'no-text-in-viewport' }
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(prefix + '{color:transparent;background-color:transparent;text-shadow:none}')
  if (sheet.cssRules[0]?.selectorText !== prefix) return { error: 'unsupported' }
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
  CSS.highlights.set(key, mask)
  return { ranges: mask.size }
}
