import { createHash } from 'node:crypto'

const geometry = ['x', 'y', 'width', 'height']
const colors = ['color', 'backgroundColor']
const lengths = ['fontSize', 'lineHeight', 'letterSpacing', 'radius']
const fields = [...geometry, ...colors, ...lengths, 'fontWeight', 'fontFamily', 'fontStyle', 'opacity']
const errors = ['missing', 'multiple', 'invalid', 'hidden', 'unsupported']
const defaults = { position: 1, size: 1, color: 0, style: 0 }
const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const only = (v, keys) => record(v) && Object.keys(v).every((key) => keys.includes(key))
const number = (v, min = -1e6, max = 1e6) => Number.isFinite(v) && v >= min && v <= max
const idOK = (v) => typeof v === 'string' && /^[\p{L}\p{N}_.-]{1,64}$/u.test(v) && v === v.normalize('NFC')
const nodeIdOK = (v) => typeof v === 'string' && /^[A-Za-z0-9:;_-]{1,128}$/.test(v)

function rows(items, key) {
  if (!Array.isArray(items) || !items.length || items.length > 128) throw Error('Expected 1..128 parity elements')
  const ids = new Set(), keys = new Set()
  for (const item of items) {
    if (!record(item) || !idOK(item.id) || ids.has(item.id) || (key && keys.has(item[key])))
      throw Error('Invalid or duplicate parity target')
    ids.add(item.id)
    if (key) keys.add(item[key])
  }
}

export function validateTargets(targets) {
  rows(targets, 'selector')
  for (const item of targets) {
    if (!only(item, ['id', 'selector']) || typeof item.selector !== 'string' ||
      !item.selector.trim() || item.selector.length > 200) throw Error('Invalid parity selector')
  }
  return targets
}

function valid(field, v) {
  if (v === null) return true // explicitly unknown, never a match
  if (colors.includes(field)) return Array.isArray(v) && v.length === 4 &&
    [...v].every((c) => Number.isInteger(c) && number(c, 0, 255))
  if (field === 'fontFamily') return typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
  if (field === 'fontStyle') return ['normal', 'italic'].includes(v)
  if (field === 'fontWeight') return number(v, 1, 1000)
  if (field === 'opacity') return number(v, 0, 1)
  if (field === 'lineHeight' && v === 'normal') return true
  return number(v, ['x', 'y', 'letterSpacing'].includes(field) ? -1e6 : 0)
}

export function validateFrame(frame) {
  if (!only(frame, ['width', 'height', 'elements']) || !number(frame.width, 1, 16384) ||
    !number(frame.height, 1, 16384)) throw Error('Invalid parity frame')
  rows(frame.elements)
  for (const item of frame.elements) {
    if (only(item, ['id', 'error']) && errors.includes(item.error)) continue
    if (!only(item, ['id', ...fields]) || !geometry.every((f) => Object.hasOwn(item, f)) ||
      !Object.entries(item).every(([f, v]) => f === 'id' || valid(f, v))) throw Error('Invalid parity observation')
  }
  return frame
}

export function validateParityOptions(options = {}) {
  if (!only(options, ['tolerance', 'exceptions'])) throw Error('Invalid parity options')
  const { tolerance = {}, exceptions = [] } = options
  if (!only(tolerance, Object.keys(defaults)) ||
    Object.entries(tolerance).some(([k, v]) => !number(v, 0, k === 'color' ? 254 : 4096)))
    throw Error('Invalid parity tolerance')
  if (!Array.isArray(exceptions) || exceptions.length > 256) throw Error('Invalid parity exceptions')
  const seen = new Set()
  for (const rule of exceptions) {
    if (!only(rule, ['id', 'field', 'reason', 'approved']) || !idOK(rule.id) || !idOK(rule.reason) ||
      ![...fields, 'missing', 'extra'].includes(rule.field) || seen.has(rule.id + ':' + rule.field) ||
      (rule.field === 'missing' ? rule.approved !== false : rule.field === 'extra' ? rule.approved !== true :
        rule.approved == null || !valid(rule.field, rule.approved)))
      throw Error('Invalid parity exception')
    seen.add(rule.id + ':' + rule.field)
  }
  return options
}

export function compareFrames(reference, actual, options = {}) {
  validateFrame(reference)
  validateFrame(actual)
  validateParityOptions(options)
  const limits = { ...defaults, ...options.tolerance }
  const differences = [], exceptions = [], unverified = []
  let checked = 0
  function difference(row) {
    const rule = options.exceptions?.find((e) => e.id === row.id && e.field === row.field)
    if (rule && JSON.stringify(rule.approved) === JSON.stringify(row.actual)) exceptions.push({ ...row, reason: rule.reason })
    else differences.push(row)
  }
  function check(id, field, expected, observed) {
    if (expected == null || observed == null) {
      unverified.push({ id, field, reason: expected == null ? 'reference-unknown' : 'actual-unknown' })
      return
    }
    checked++
    if (expected === observed) return
    if (colors.includes(field)) {
      const delta = Math.max(...expected.map((v, i) => Math.abs(observed[i] - v)))
      if (delta > limits.color) difference({ id, field, expected, actual: observed, delta })
    } else if (typeof expected === 'number' && typeof observed === 'number') {
      const limit = ['x', 'y'].includes(field) ? limits.position : geometry.includes(field) ? limits.size :
        lengths.includes(field) ? limits.style : 0
      const delta = observed - expected
      if (Math.abs(delta) > limit) difference({ id, field, expected, actual: observed, delta })
    } else difference({ id, field, expected, actual: observed })
  }
  for (const field of ['width', 'height']) check('$frame', field, reference[field], actual[field])
  const remaining = new Map(actual.elements.map((e) => [e.id, e]))
  for (const item of reference.elements) {
    const { id } = item
    const found = remaining.get(id)
    remaining.delete(id)
    if (item.error) unverified.push({ id, field: 'element', reason: 'reference-' + item.error })
    else if (!found || found.error === 'missing') difference({ id, field: 'missing', expected: true, actual: false })
    else if (found.error) unverified.push({ id, field: 'element', reason: 'actual-' + found.error })
    else for (const field of fields) if (Object.hasOwn(item, field)) check(id, field, item[field], found[field])
  }
  for (const { id, error } of remaining.values()) {
    if (!error) difference({ id, field: 'extra', expected: false, actual: true })
    else unverified.push({ id, field: 'element', reason: 'actual-' + error })
  }
  return { status: differences.length ? 'failed' : unverified.length ? 'unverified' : 'passed',
    checked, differences, exceptions, unverified }
}

// Standalone for page.evaluate. Call validateTargets on the host before crossing the page boundary.
export async function sampleFrame(input) {
  const targets = Array.isArray(input) ? input : input.targets
  const fonts = input.survey?.fonts ?? new Map()
  function rgba(value) {
    const match = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(value)
    if (!match) return null
    return [...match.slice(1, 4).map(Number), Math.round(255 * Number(match[4] ?? 1))]
  }
  const px = (v) => /^-?[\d.]+px$/.test(v) ? parseFloat(v) : null
  async function family(value) {
    const first = value.split(',')[0].trim().replace(/^"([^"]+)"$/, '$1').toLowerCase()
    if (!first || first.length > 128 || /["\\]/.test(first) || !globalThis.crypto?.subtle) return null
    if (!fonts.has(first)) fonts.set(first, crypto.subtle.digest('SHA-256', new TextEncoder().encode(first)))
    const digest = await fonts.get(first)
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  }
  const width = innerWidth, height = innerHeight
  const matched = new Map(), ambiguous = new Set()
  const elements = await Promise.all(targets.map(async ({ id, selector }) => {
    let nodes
    try { nodes = document.querySelectorAll(selector) }
    catch { return { id, error: 'invalid' } }
    if (nodes.length !== 1) return { id, error: nodes.length ? 'multiple' : 'missing' }
    const node = nodes[0]
    if (matched.has(node)) {
      ambiguous.add(matched.get(node))
      return { id, error: 'multiple' }
    }
    matched.set(node, id)
    const box = Element.prototype.getBoundingClientRect.call(node)
    const style = getComputedStyle(node)
    if (!box.width || !box.height || style.visibility !== 'visible' ||
      Element.prototype.checkVisibility?.call(node, { checkOpacity: true }) === false) return { id, error: 'hidden' }
    const corners = [style.borderTopLeftRadius, style.borderTopRightRadius,
      style.borderBottomLeftRadius, style.borderBottomRightRadius]
    return {
      id, x: box.x, y: box.y, width: box.width, height: box.height,
      color: rgba(style.color), backgroundColor: style.backgroundImage === 'none' ? rgba(style.backgroundColor) : null,
      radius: new Set(corners).size === 1 ? px(corners[0]) : null, opacity: Number(style.opacity),
      fontSize: px(style.fontSize), fontWeight: Number(style.fontWeight),
      fontStyle: ['normal', 'italic'].includes(style.fontStyle) ? style.fontStyle : null,
      lineHeight: style.lineHeight === 'normal' ? 'normal' : px(style.lineHeight),
      letterSpacing: style.letterSpacing === 'normal' ? 0 : px(style.letterSpacing),
      fontFamily: await family(style.fontFamily),
    }
  }))
  return { width, height, elements: elements.map((e) => ambiguous.has(e.id) ? { id: e.id, error: 'multiple' } : e) }
}

function solid(fills) {
  if (!Array.isArray(fills) || fills.length > 64 ||
    fills.some((paint) => !record(paint) || ![true, false, undefined].includes(paint.visible))) return null
  const visible = fills.filter((paint) => paint.visible !== false)
  if (!visible.length) return [0, 0, 0, 0]
  const [{ type, color, opacity = 1, blendMode = 'NORMAL' }] = visible
  if (visible.length !== 1 || type !== 'SOLID' || blendMode !== 'NORMAL' || !record(color)) return null
  const { r, g, b, a } = color
  if (![r, g, b, a, opacity].every((v) => number(v, 0, 1))) return null
  return [r, g, b, a * opacity].map((v) => Math.round(255 * v))
}

function textStyle(node) {
  const { characterStyleOverrides: overrides = [], style } = node
  const uniform = Array.isArray(overrides) && overrides.length <= 65536 && overrides.every((v) => v === 0)
  const s = uniform && record(style) ? style : {}
  const family = s.fontFamily
  return {
    color: uniform ? solid(node.fills) : null,
    fontFamily: typeof family === 'string' && family.length <= 128 && family.trim() && !/[,"\\]/.test(family)
      ? createHash('sha256').update(family.trim().toLowerCase()).digest('hex') : null,
    fontWeight: number(s.fontWeight, 1, 1000) ? s.fontWeight : null,
    fontStyle: s.italic === true ? 'italic' : [false, undefined].includes(s.italic) && uniform && record(style) ? 'normal' : null,
    fontSize: number(s.fontSize, 0) ? s.fontSize : null,
    lineHeight: number(s.lineHeightPx, 0) ? s.lineHeightPx : null,
    letterSpacing: number(s.letterSpacing) ? s.letterSpacing : null,
  }
}

function backgroundStyle(node) {
  const { rectangleCornerRadii: radii, cornerRadius = 0 } = node
  const radius = radii === undefined ? cornerRadius :
    Array.isArray(radii) && radii.length === 4 && new Set(radii).size === 1 ? radii[0] : null
  return { backgroundColor: solid(node.fills), radius: number(radius, 0) ? radius : null }
}

// Accept the selected REST document node only. Never copy names, characters, links or external identifiers.
export function figmaFrame(frame, mapping) {
  rows(mapping, 'nodeId')
  for (const item of mapping) {
    if (!only(item, ['id', 'nodeId']) || !nodeIdOK(item.nodeId)) throw Error('Invalid Figma mapping')
  }
  const origin = frame?.absoluteBoundingBox
  if (frame?.type !== 'FRAME' || !record(origin) || !number(origin.x, -1e8, 1e8) || !number(origin.y, -1e8, 1e8))
    throw Error('Expected a selected Figma FRAME with an absolute origin')
  const nodes = new Map()
  function visit(node, depth, inherited) {
    if (!record(node) || !nodeIdOK(node.id) || nodes.has(node.id) || depth > 64 || nodes.size >= 10000)
      throw Error('Invalid, duplicate or excessive Figma nodes')
    const { visible = true, opacity = 1, rotation = 0, children = [] } = node
    if (!Array.isArray(children) || children.length > 10000) throw Error('Invalid Figma children')
    const error = inherited || (visible === false || opacity === 0 ? 'hidden' :
      visible !== true || !number(opacity, 0, 1) || rotation !== 0 ? 'unsupported' : null)
    nodes.set(node.id, { node, error })
    for (const child of children) visit(child, depth + 1, error)
  }
  visit(frame, 0, null)
  const elements = mapping.map(({ id, nodeId }) => {
    const entry = nodes.get(nodeId)
    if (!entry || entry.error) return { id, error: entry?.error ?? 'missing' }
    const { node } = entry
    if (!['FRAME', 'RECTANGLE', 'TEXT', 'INSTANCE', 'COMPONENT'].includes(node.type))
      return { id, error: 'unsupported' }
    const box = node.absoluteBoundingBox
    const relative = (key) => number(box?.[key], -1e8, 1e8) && number(box[key] - origin[key]) ? box[key] - origin[key] : null
    return {
      id, x: relative('x'), y: relative('y'),
      width: number(box?.width, 0) ? box.width : null, height: number(box?.height, 0) ? box.height : null,
      opacity: node.opacity ?? 1, ...(node.type === 'TEXT' ? textStyle(node) : backgroundStyle(node)),
    }
  })
  return validateFrame({ width: origin.width, height: origin.height, elements })
}
