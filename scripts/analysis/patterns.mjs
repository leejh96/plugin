// Self-contained for page.evaluate. Keep text, selectors and computed CSS inside the page.
export async function samplePatterns(survey) {
  const context = { shell: 0, list: 0, selection: 0, meaning: 0 }
  const regions = {
    shell: 'nav,[role=navigation],[role=banner],[role=contentinfo],:is(header,footer,aside):not(:is(main,[role=main],article,section) *)',
    list: 'ul,ol,dl,li,table,[role=list],[role=listitem],[role=grid],[role=table],[role=row],[role=feed]',
    selection: '[aria-selected],[aria-pressed],[aria-checked],[aria-current],[role=option],[role=tablist],[role=listbox],[role=radiogroup],[role=switch],[role=radio],[role=checkbox],label',
    meaning: 'mark,time,output,progress,meter,[role=status],[role=alert],[role=progressbar],[aria-live],[aria-invalid]',
  }
  const viewport = [innerWidth, innerHeight]
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
  const candidates = [], pendingBoxes = [], visible = new Set()
  let scanned = 0
  for (; scanned < 2500; scanned++) {
    const el = walker.nextNode()
    if (!el) break
    if (!(el instanceof HTMLElement) || Reflect.get(HTMLElement.prototype, 'isContentEditable', el) ||
        Element.prototype.closest.call(el, 'script,style,input,textarea,select,option,noscript,:is(button,[role=button]) *')) continue
    const observed = survey?.boxes.get(el)
    const r = Element.prototype.getBoundingClientRect.call(el)
    if (r.width < 2 || r.height < 2 || r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) continue
    if (!Element.prototype.checkVisibility.call(el, { checkOpacity: true, checkVisibilityCSS: true })) continue
    candidates.push({ el, r })
    // Reuse clipping only for unchanged geometry. A transition can start between the two reads.
    const prior = observed?.boundingClientRect
    if (!prior || r.x !== prior.x || r.y !== prior.y || r.width !== prior.width || r.height !== prior.height)
      pendingBoxes.push(el)
    else if (observed.intersectionRect.width > 0 && observed.intersectionRect.height > 0) visible.add(el)
  }
  let truncated = scanned === 2500 && !!walker.nextNode()
  // A client rectangle alone includes content fully clipped by a scrolling ancestor.
  // Standalone use or a body extending beyond the token walker limit.
  if (pendingBoxes.length) await new Promise((resolve, reject) => {
    let pending = pendingBoxes.length
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        observer.unobserve(entry.target)
        if (entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0) visible.add(entry.target)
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
      reject(Error('Pattern visibility check timed out'))
    }, 3000)
    for (const el of pendingBoxes) observer.observe(el)
  })

  const signals = {}
  const layout = []
  const groups = new Map()
  const namedLinks = new WeakSet()
  // Computed legacy rgba() uses commas. Modern color spaces use a slash for alpha.
  const hasInk = color => color !== 'transparent' && !/(?:^rgba\([^,]+,[^,]+,[^,]+,|\/)\s*0(?:\.0+)?%?\s*\)$/.test(color)
  const hasPaintedColor = value => {
    const colors = value.match(/(?:rgba?|hsla?|hwb|(?:ok)?l(?:ab|ch)|color)\([^()]*\)/g)
    return colors?.some(hasInk) ?? false
  }
  const add = (key, box) => {
    const row = signals[key] ??= { count: 0, examples: [] }
    row.count++
    if (row.examples.length < 4) row.examples.push(box)
  }
  for (const { el, r } of candidates) {
    if (!visible.has(el)) continue
    const matches = selector => Element.prototype.matches.call(el, selector)
    const region = Object.keys(regions).find(key => Element.prototype.closest.call(el, regions[key]))
    if (region) {
      context[region]++
      continue
    }
    const box = [r.x, r.y, r.width, r.height].map(Math.round)
    const style = getComputedStyle(el)
    const image = style.backgroundImage.slice(0, 2048)
    const gradient = /(?:linear|radial|conic)-gradient\(/.test(image) && hasPaintedColor(image)
    const painted = gradient || hasInk(style.backgroundColor) ||
      (parseFloat(style.borderTopWidth) > 0 && hasInk(style.borderTopColor)) ||
      (style.boxShadow !== 'none' && hasPaintedColor(style.boxShadow.slice(0, 2048)))
    const radius = parseFloat(style.borderTopLeftRadius)
    const action = matches('button,a[href],[role=button],[role=link]')
    const media = matches('img,video,canvas,[role=img]')
    const panel = painted && !media && !action && !matches('main,[role=main]') && r.width >= 96 && r.height >= 56
    const nodes = Reflect.get(Node.prototype, 'childNodes', el)
    let length = 0
    for (let i = 0; i < Math.min(nodes.length, 16); i++) {
      if (nodes[i].nodeType === Node.TEXT_NODE) length += nodes[i].substringData(0, 256).trim().length
    }
    // Reserve the link's own text or first visible text wrapper as its label.
    const link = length && Element.prototype.closest.call(el, 'a[href],[role=link]')
    const label = link && !namedLinks.has(link)
    if (label) namedLinks.add(link)
    const copy = matches('p,[role=paragraph]') || (matches('div,span,small') && length >= 100)
    if (panel) {
      const parent = Reflect.get(Node.prototype, 'parentElement', el)
      if (!groups.has(parent)) groups.set(parent, [])
      const siblings = groups.get(parent)
      let group = siblings.find(([first]) => Math.abs(first[2] - box[2]) <= first[2] * 0.12 &&
        Math.abs(first[3] - box[3]) <= first[3] * 0.2)
      if (!group) siblings.push(group = [])
      group.push(box)
      if (radius >= 8) add('rounded', box)
    }
    if (!action && !media && gradient) add('gradient', box)
    if (!action && !label && painted && length > 0 && length <= 36 && radius >= 4 &&
        r.width <= 200 && r.height <= 40 && !matches('h1,h2,h3,h4,h5,h6,[role=heading]')) add('badge', box)
    if (copy && length >= 100) add('longCopy', box)
    let kind
    if (matches('h1,h2,h3,h4,h5,h6,[role=heading]')) kind = 'heading'
    else if (matches('form,[role=form]')) kind = 'form'
    else if (action) kind = 'action'
    else if (media) kind = 'media'
    else if (panel) kind = 'panel'
    else if (matches('article,section,[role=region]')) kind = 'section'
    else if (copy) kind = 'copy'
    if (kind) {
      if (layout.length < 48) layout.push({ kind, box })
      else truncated = true
    }
  }
  for (const siblings of groups.values()) {
    for (const group of siblings) if (group.length >= 3) for (const box of group) add('card', box)
  }
  for (const [key, minimum] of Object.entries({ rounded: 3, gradient: 2, badge: 3 })) {
    if (signals[key]?.count < minimum) delete signals[key]
  }
  return {
    scanned, sampled: visible.size, truncated, viewport, signals, context, layout,
    limits: [
      '현재 보이는 HTML 일부만 조사합니다. 가림, 그림 내부, 가상 요소와 여러 태그에 걸친 문구는 직접 확인하세요.',
      '목록·선택·상태와 공통 영역은 마크업으로 추정합니다. 반복이 기능에 필요한지 화면에서 확인하세요.',
    ],
  }
}

const thresholds = { card: 3, badge: 3, rounded: 3, gradient: 2, longCopy: 1 }
const kinds = ['heading', 'form', 'action', 'media', 'panel', 'section', 'copy']
const valid = (values, size) => Array.isArray(values) && values.length === size &&
  Array.from(values).every(Number.isSafeInteger)

function compareLayout(a, b) {
  if (!a || !b) return 'insufficient'
  if (a.viewport.some((v, i) => v !== b.viewport[i])) return 'viewport-mismatch'
  const usable = s => !s.truncated && s.layout.length >= 3 && new Set(s.layout.map(row => row.kind)).size >= 2
  if (!usable(a) || !usable(b)) return 'insufficient'
  if (a.layout.length !== b.layout.length) return 'different'
  // Keep document order. Small variations in label width need not change the structure.
  const same = a.layout.every(({ kind, box }, index) => {
    const other = b.layout[index]
    return kind === other.kind && box.every((v, i) =>
      Math.abs(v - other.box[i]) <= Math.max(8, a.viewport[i % 2] * 0.04))
  })
  return same ? 'similar' : 'different'
}

export function comparePatterns(samples) {
  if (!Array.isArray(samples) || samples.length > 32) throw Error('Expected up to 32 pattern samples')
  const rows = Array.from(samples, s => {
    if (!valid(s?.viewport, 2) || s.viewport.some(v => v <= 0) || !Array.isArray(s.layout) ||
        s.layout.length > 48 || !Array.from(s.layout).every(r => kinds.includes(r?.kind) && valid(r.box, 4))) return null
    const signals = Object.keys(thresholds).filter(key => {
      const count = s.signals?.[key]?.count
      return Number.isSafeInteger(count) && count >= thresholds[key] && count <= 2500
    })
    return { viewport: s.viewport, layout: s.layout, truncated: s.truncated !== false, signals }
  })
  const shared = []
  for (const signal of Object.keys(thresholds)) {
    const screens = rows.flatMap((row, i) => row?.signals.includes(signal) ? [i + 1] : [])
    if (screens.length >= 2) shared.push({ signal, screens })
  }
  const pairs = []
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i], b = rows[j]
      const common = [], differences = []
      if (a && b) for (const key of Object.keys(thresholds)) {
        const left = a.signals.includes(key), right = b.signals.includes(key)
        if (left && right) common.push(key)
        else if (left !== right && !a.truncated && !b.truncated) differences.push(key)
      }
      pairs.push({ screens: [i + 1, j + 1], layout: compareLayout(a, b), common, differences })
    }
  }
  return {
    screens: rows.length, shared, pairs,
    limits: [
      '공통 후보는 종류가 같다는 뜻입니다. 원문이나 실제 이름은 비교하지 않습니다.',
      '같은 구조가 업무의 일관성을 돕는지, 서로 다른 목적과 주요 행동을 가리는지 확인하세요.',
    ],
  }
}
