// Runs inside page.evaluate. Keep this function self-contained and return only bounded, typed values.
export async function sampleTokens(options) {
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ELEMENT)
  // nextNode() starts below the root, whose background can supply the page palette.
  const elements = [walker.currentNode]
  while (elements.length < 4096 && walker.nextNode()) elements.push(walker.currentNode)
  const truncated = !!walker.nextNode()

  // IntersectionObserver handles scrolling, clipping ancestors and fixed-position descendants.
  const entries = await new Promise((resolve, reject) => {
    const seen = new Map()
    const observer = new IntersectionObserver(records => {
      for (const record of records) seen.set(record.target, record)
      if (seen.size < elements.length) return
      clearTimeout(timer)
      observer.disconnect()
      resolve(seen)
    })
    const timer = setTimeout(() => {
      observer.disconnect()
      reject(Error('Token visibility sample timed out'))
    }, 3000)
    for (const element of elements) observer.observe(element)
  })
  const round = n => Math.round(n * 100) / 100
  function color(value) {
    const parts = /^rgba?\((\d{1,3}), (\d{1,3}), (\d{1,3})(?:, (0(?:\.\d+)?|1))?\)$/.exec(value)
    if (!parts) return
    const bytes = parts.slice(1, 4).map(Number)
    const alpha = Math.round(Number(parts[4] ?? 1) * 255)
    if (!alpha || bytes.some(n => n > 255)) return
    if (alpha < 255) bytes.push(alpha)
    return '#' + bytes.map(n => n.toString(16).padStart(2, '0')).join('')
  }
  function duration(value) {
    const times = value.split(',', 8).map(s => /^\s*(\d+(?:\.\d+)?)s$/.exec(s))
    return Math.max(...times.map(match => match ? Number(match[1]) * 1000 : 0))
  }
  const roleKinds = new Map([
    ['button', 'button'], ['link', 'link'], ['tab', 'tab'], ['heading', 'heading'],
    ['switch', 'toggle'], ['checkbox', 'toggle'], ['radio', 'toggle'],
    ['textbox', 'field'], ['combobox', 'field'],
  ])
  const namedFonts = new WeakMap()
  function describe(element, box) {
    const matches = rule => Element.prototype.matches.call(element, rule)
    const css = getComputedStyle(element)
    const style = {}
    function number(key, value) {
      if (value <= 100000 && round(value) > 0) style[key] = round(value)
    }
    function px(key) {
      if (/^\d+(?:\.\d+)?px$/.test(css[key])) number(key, parseFloat(css[key]))
    }
    function paint(key) {
      const hex = color(css[key])
      if (hex) style[key] = hex
    }
    const role = Element.prototype.getAttribute.call(element, 'role')?.trim().split(/\s+/, 1)[0].toLowerCase()
    let kind = roleKinds.get(role)
    if (!kind) {
      if ((role === 'img' || matches('svg,img')) && Math.max(box.width, box.height) <= 96) kind = 'icon'
      else if (matches('button,input:is([type=submit],[type=button],[type=reset])')) kind = 'button'
      else if (matches('a[href]')) kind = 'link'
      else if (matches('input:is([type=radio],[type=checkbox])')) kind = 'toggle'
      else if (matches('input,textarea,select')) kind = 'field'
      else if (matches('h1,h2,h3,h4,h5,h6')) kind = 'heading'
    }
    if (!kind) {
      if (matches('svg,svg *,option,script,style,noscript,template')) return
      kind = 'surface'
      // Only count inherited typography on elements that paint their own text.
      const first = Object.getOwnPropertyDescriptor(Node.prototype, 'firstChild').get.call(element)
      for (let node = first; node; node = node.nextSibling) {
        if (node.nodeType === Node.TEXT_NODE && /\S/.test(node.nodeValue)) {
          kind = 'text'
          break
        }
      }
    }
    const state = matches(':disabled,[aria-disabled=true]') ? 'disabled'
      : matches(':checked,[aria-checked=true],[aria-selected=true],[aria-pressed=true]') ? 'selected'
      : matches(':focus-visible') ? 'focus' : matches(':active') ? 'active'
      : matches(':hover') && !['surface', 'text', 'heading'].includes(kind) ? 'hover' : 'default'
    if (kind === 'icon') {
      number('iconWidth', box.width)
      number('iconHeight', box.height)
      if (matches('svg')) {
        paint('fill')
        paint('stroke')
      }
    } else if (kind !== 'surface' && (kind !== 'toggle' || !matches('input'))) {
      paint('color')
      px('fontSize')
      px('lineHeight')
      number('fontWeight', Number(css.fontWeight))
      const family = css.fontFamily.split(',', 1)[0].trim()
      if (['sans-serif', 'serif', 'monospace', 'system-ui', 'cursive', 'fantasy'].includes(family))
        style.fontFamily = family
      else if (family && family.length <= 128 && globalThis.crypto?.subtle && !/["\\]/.test(family.replace(/^"([^"]+)"$/, '$1')))
        namedFonts.set(style, family.replace(/^"([^"]+)"$/, '$1').toLowerCase())
    }
    paint('backgroundColor')
    if (parseFloat(css.borderTopWidth) > 0) paint('borderTopColor')
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) px('padding' + side)
    for (const corner of ['TopLeft', 'TopRight', 'BottomLeft', 'BottomRight']) px('border' + corner + 'Radius')
    if (/flex|grid/.test(css.display)) {
      px('rowGap')
      px('columnGap')
    }
    if (css.transitionProperty !== 'none') number('transitionMs', duration(css.transitionDuration))
    if (css.animationName !== 'none') number('animationMs', duration(css.animationDuration))
    if (Object.keys(style).length) return { kind, state, style }
  }
  const groups = new Map()
  for (const target of elements) {
    const { intersectionRect: visible, boundingClientRect: box } = entries.get(target)
    // Fixed-position children may leave the root box empty. Its background still paints the canvas.
    if (target === document.documentElement && box.height === 0) {
      const backgroundColor = color(getComputedStyle(target).backgroundColor)
      if (backgroundColor) groups.set('surface/default', [{
        kind: 'surface', state: 'default', style: { backgroundColor }, x: 0, y: 0, width: innerWidth, height: innerHeight,
      }])
      continue
    }
    if (visible.width < 1 || visible.height < 1 ||
        !Element.prototype.checkVisibility.call(target, { opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }))
      continue
    const info = describe(target, box)
    if (!info) continue
    const key = info.kind + '/' + info.state
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push({ ...info, x: round(visible.x), y: round(visible.y), width: round(box.width), height: round(box.height) })
  }
  // Reserve room for sparse roles even on long lists. Spread retained rows across each group.
  const rows = []
  const ordered = [...groups.values()].sort((a, b) => a.length - b.length)
  let omitted = false
  ordered.forEach((group, index) => {
    const count = Math.min(group.length, Math.floor((256 - rows.length) / (ordered.length - index)))
    if (count < group.length) omitted = true
    for (let i = 0; i < count; i++) rows.push(group[Math.floor(i * group.length / count)])
  })
  // Preserve the distinction between two named typefaces without writing the CSS family name.
  const fonts = new Map()
  await Promise.all(rows.map(async ({ style }) => {
    const name = namedFonts.get(style)
    if (!name) return
    if (!fonts.has(name)) fonts.set(name, crypto.subtle.digest('SHA-256', new TextEncoder().encode(name)))
    const digest = await fonts.get(name)
    style.fontKey = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
  }))
  const tokens = { scanned: elements.length, truncated: truncated || omitted, rows }
  // Only Studio requests a JSHandle. DOM nodes and font names never leave the page.
  if (options?.share === true) return { tokens, fonts, boxes: entries }
  return tokens
}

const kinds = ['surface', 'button', 'link', 'tab', 'toggle', 'field', 'heading', 'icon', 'text']
const states = ['default', 'disabled', 'selected', 'focus', 'active', 'hover']
const colors = ['color', 'backgroundColor', 'borderTopColor', 'fill', 'stroke']
const properties = [
  ...colors, 'fontFamily', 'fontKey', 'fontSize', 'fontWeight', 'lineHeight', 'iconWidth', 'iconHeight',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'rowGap', 'columnGap',
  'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomLeftRadius', 'borderBottomRightRadius',
  'transitionMs', 'animationMs',
]

// Validate on the host as well. Never copy arbitrary keys or echo rejected values.
function requireValid(condition) {
  if (!condition) throw Error('Invalid design token sample')
}

function normalize(input) {
  requireValid(input && typeof input === 'object' && !Array.isArray(input))
  const style = {}
  for (const key of properties) {
    if (!Object.hasOwn(input, key)) continue
    const v = input[key]
    if (colors.includes(key)) requireValid(typeof v === 'string' && /^#[a-f0-9]{6}([a-f0-9]{2})?$/.test(v))
    else if (key === 'fontKey') requireValid(typeof v === 'string' && /^[0-9a-f]{64}$/.test(v))
    else if (key === 'fontFamily') requireValid(['sans-serif', 'serif', 'monospace', 'system-ui', 'cursive', 'fantasy'].includes(v))
    else requireValid(Number.isFinite(v) && v > 0 && v <= 100000)
    style[key] = v
  }
  requireValid(Object.keys(style).length && Object.keys(style).length === Object.keys(input).length)
  return style
}

function record(map, key, value, location) {
  if (!map.has(key)) map.set(key, { ...value, count: 0, screens: [], evidence: [] })
  const entry = map.get(key)
  entry.count++
  if (entry.screens.at(-1) !== location.screen) {
    entry.screens.push(location.screen)
    if (entry.evidence.length < 3) entry.evidence.push(location)
  }
}

function ranked(map) {
  return [...map.values()].sort((a, b) => b.screens.length - a.screens.length || b.count - a.count)
}

const differences = (a, b) => properties.filter(key => a[key] !== b[key])
const scope = item => item.screens.length > 1 ? 'shared' : item.count > 1 ? 'local' : 'once'

export function summarizeTokens(samples) {
  requireValid(Array.isArray(samples) && samples.length > 0 && samples.length <= 64)
  const byToken = new Map(), byGroup = new Map(), sets = [], screens = []
  for (const [index, sample] of samples.entries()) {
    const screen = index + 1
    requireValid(sample && Array.isArray(sample.rows) && sample.rows.length <= 256 &&
      Number.isInteger(sample.scanned) && sample.scanned >= sample.rows.length && sample.scanned <= 4096 &&
      typeof sample.truncated === 'boolean')
    screens.push({ screen, rows: sample.rows.length, scanned: sample.scanned, truncated: sample.truncated })
    const seen = new Set()
    sets.push(seen)
    for (const [i, row] of sample.rows.entries()) {
      requireValid(row && kinds.includes(row.kind) && states.includes(row.state))
      const { kind, state, x, y, width, height } = row
      requireValid([x, y, width, height].every(n => Number.isFinite(n) && Math.abs(n) <= 1e9) && width > 0 && height > 0)
      const location = { screen, row: i + 1, kind, state, x, y, width, height }
      const style = normalize(row.style)
      const group = kind + '/' + state
      if (!byGroup.has(group)) byGroup.set(group, new Map())
      record(byGroup.get(group), JSON.stringify(style), { style }, location)
      const counted = new Set()
      for (const [key, value] of Object.entries(style)) {
        const category = colors.includes(key) ? 'color' : key.startsWith('padding') ? 'padding'
          : key.endsWith('Radius') ? 'radius' : key.endsWith('Gap') ? 'gap' : key
        const id = JSON.stringify([category, value])
        if (counted.has(id)) continue
        counted.add(id)
        seen.add(id)
        if (!byToken.has(category)) byToken.set(category, new Map())
        record(byToken.get(category), id, { category, value }, location)
      }
    }
  }
  const tokens = []
  let omittedTokens = 0
  for (const map of byToken.values()) {
    const list = ranked(map)
    for (const item of list.slice(0, 16)) tokens.push({ ...item, scope: scope(item) })
    omittedTokens += Math.max(0, list.length - 16)
  }
  const components = []
  const groups = new Map(Array.from(byGroup, ([key, map]) => [key, ranked(map)]))
  for (const [key, list] of groups) {
    const [kind, state] = key.split('/')
    const [first] = list
    const normal = groups.get(kind + '/default')
    components.push({
      kind, state,
      representative: { ...first, scope: scope(first) },
      tied: list[1]?.screens.length === first.screens.length && list[1].count === first.count,
      changesFromDefault: state !== 'default' && normal ? differences(normal[0].style, first.style) : null,
      variants: list.slice(1, 6).map(item => ({
        ...item, scope: scope(item), differences: differences(first.style, item.style),
      })),
      omittedVariants: Math.max(0, list.length - 6),
    })
  }
  const comparisons = sets.slice(1).map((next, i) => {
    const prev = sets[i]
    const only = (a, b) => {
      const ids = [...a].filter(id => !b.has(id))
      return { count: ids.length, examples: ids.slice(0, 8).map(id => {
        const [category, value] = JSON.parse(id)
        return { category, value }
      }) }
    }
    const beforeOnly = only(prev, next)
    return { from: i + 1, to: i + 2, shared: prev.size - beforeOnly.count, beforeOnly, afterOnly: only(next, prev) }
  })
  const limits = { omittedTokens, viewportOnly: true, occlusionChecked: false, approvalRequired: true }
  return { status: 'review', screens, tokens, components, comparisons, limits }
}
