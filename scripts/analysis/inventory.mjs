// Runs inside the inspected page. Return aggregate hints and example boxes, never the content.
export async function inventory() {
  const limit = 2500
  const rows = {}
  const labels = new Map()
  const surfaces = new WeakSet()
  const add = (key, box) => {
    const row = rows[key] ??= { count: 0, examples: [] }
    row.count++
    if (row.examples.length < 4) row.examples.push(box)
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
  let scanned = 0, sampled = 0
  const candidates = []
  let el
  while ((el = walker.nextNode()) && scanned < limit) {
    scanned++
    if (!(el instanceof HTMLElement) || Element.prototype.matches.call(el,
      'input,textarea,select,option,script,style,noscript,[contenteditable]:not([contenteditable=false])')) continue
    if (Reflect.get(HTMLElement.prototype, 'isContentEditable', el)) continue
    const rect = Element.prototype.getBoundingClientRect.call(el)
    if (rect.width < 2 || rect.height < 2 || rect.right <= 0 || rect.bottom <= 0 ||
        rect.x >= innerWidth || rect.y >= innerHeight) continue
    if (!Element.prototype.checkVisibility.call(el, { checkOpacity: true, checkVisibilityCSS: true })) continue
    candidates.push(el)
  }
  // IntersectionObserver includes scrollport and ancestor clips that client rectangles omit.
  const seen = new Set()
  if (candidates.length) await new Promise((resolve, reject) => {
    let pending = candidates.length
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        observer.unobserve(entry.target)
        if (entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0) seen.add(entry.target)
        pending--
      }
      if (!pending) {
        clearTimeout(timer)
        observer.disconnect()
        resolve()
      }
    })
    const timer = setTimeout(() => {
      observer.disconnect()
      reject(Error('Inventory visibility check timed out'))
    }, 3000)
    for (const candidate of candidates) observer.observe(candidate)
  })
  for (const el of candidates) {
    if (!seen.has(el)) continue
    const rect = Element.prototype.getBoundingClientRect.call(el)
    sampled++
    const style = getComputedStyle(el)
    const box = [rect.x, rect.y, rect.width, rect.height].map(Math.round)
    const gradient = /(?:linear|conic|radial)-gradient\(/.test(style.backgroundImage)
    const glass = style.backdropFilter?.includes('blur(')
    const shadow = style.boxShadow !== 'none'
    if (gradient) add('gradient', box)
    if (glass) add('backdropBlur', box)
    if (shadow) add('shadow', box)
    const rounded = parseFloat(style.borderTopLeftRadius) > 0
    const painted = gradient || glass || shadow || parseFloat(style.borderTopWidth) > 0 ||
      style.backgroundColor !== 'rgba(0, 0, 0, 0)'
    if (rounded && painted && rect.width >= 64 && rect.height >= 44) {
      add('roundedPanel', box)
      for (let p = Reflect.get(Node.prototype, 'parentElement', el); p; p = Reflect.get(Node.prototype, 'parentElement', p)) {
        if (surfaces.has(p)) {
          add('nestedPanel', box)
          break
        }
      }
      surfaces.add(el)
    }
    // Only direct, short text nodes. Do not aggregate descendants into repeated labels.
    const nodes = Reflect.get(Node.prototype, 'childNodes', el)
    if (nodes.length > 12) continue
    const label = Array.from(nodes).filter(n => n.nodeType === Node.TEXT_NODE && n.length < 160)
      .map(n => n.data).join(' ').replace(/\s+/g, ' ').trim().normalize('NFC')
    if (!label || label.length > 120) continue
    if (label.length <= 36 && /^[A-Z][A-Z /&-]{2,}$/.test(style.textTransform === 'uppercase' ? label.toUpperCase() : label))
      add('capitals', box)
    if (/(?:버튼을?\s*(?:눌|클릭)|아래.{0,30}(?:하세요|주세요)|한눈에 보는|(?:click|tap) (?:here|the .{1,35} button)\b)/i.test(label))
      add('instruction', box)
    if (label.length >= 2 && /\p{L}/u.test(label)) {
      if (labels.has(label)) {
        if (labels.get(label)) add('repeatedText', labels.get(label))
        labels.set(label, null)
        add('repeatedText', box)
      } else labels.set(label, box)
    }
  }
  return { scanned, sampled, truncated: !!el, signals: rows }
}
