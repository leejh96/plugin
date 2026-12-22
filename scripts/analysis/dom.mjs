// Selectors are local test inputs. Never serialize them into observations or assertion errors.
const lengths = ['x', 'y', 'width', 'height', 'right', 'bottom']
const relative = ['gapX', 'gapY', 'centerX', 'centerY', 'leftDelta', 'rightDelta', 'topDelta', 'bottomDelta']
const flags = ['visible', 'clippedByAncestor', 'overflowX', 'overflowY', 'focused', 'disabled']
const enums = {
  viewport: ['inside', 'partial', 'outside'],
  pointerHit: ['hit', 'occluded', 'unmeasured'],
}
// Only include computed properties with bounded, non-content values. No CSS variables, URLs or font names.
export const styleKeys = [
  'color', 'backgroundColor', 'opacity', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing',
  'textAlign', 'display', 'rowGap', 'columnGap', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomLeftRadius', 'borderBottomRightRadius',
]
const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const shortText = (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 200
export function validateMeasure(spec) {
  if (
    !record(spec) ||
    Object.keys(spec).some((k) => !['selector', 'relativeTo', 'tolerance', 'expect'].includes(k)) ||
    !shortText(spec.selector) ||
    (spec.relativeTo !== undefined && (!shortText(spec.relativeTo) || spec.relativeTo === spec.selector))
  )
    throw Error('Invalid measure selector or options')
  const { expect, tolerance = 0.5 } = spec
  if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > 4096) throw Error('Invalid measure tolerance')
  if (expect === undefined) return
  if (!record(expect) || !Object.keys(expect).length) throw Error('Expected at least one measure assertion')
  for (const [key, value] of Object.entries(expect)) {
    if (lengths.includes(key) || (spec.relativeTo && relative.includes(key))) {
      if (Number.isFinite(value) && (value >= 0 || !['width', 'height'].includes(key))) continue
    } else if (flags.includes(key) && typeof value === 'boolean') continue
    else if (Object.hasOwn(enums, key) && enums[key].includes(value)) continue
    else if (styleKeys.includes(key) && shortText(value)) continue
    throw Error('Invalid measure assertion or missing relativeTo')
  }
}

export function assessMeasure(step, { expect, tolerance = 0.5 }, result) {
  const invalid = { step, status: 'failed', error: 'invalid-observation' }
  if (!record(result)) return invalid
  const { actual, error } = result
  if (error) {
    if (typeof error !== 'string' || !/^(selector|relativeTo):(missing|multiple|invalid|same|no-box)$/.test(error))
      return invalid
    return { step, status: 'failed', error }
  }
  if (!record(actual) || !Object.keys(actual).length) return invalid
  for (const [key, value] of Object.entries(actual)) {
    if ((lengths.includes(key) || relative.includes(key)) && (value === null || Number.isFinite(value))) continue
    if (flags.includes(key) && typeof value === 'boolean') continue
    if (Object.hasOwn(enums, key) && enums[key].includes(value)) continue
    if (styleKeys.includes(key) && typeof value === 'string') continue
    return invalid
  }
  if (!expect) return { step, status: 'measured', actual }
  const failures = Object.keys(expect).filter((key) => {
    const value = actual[key]
    return typeof expect[key] === 'number'
      ? !Number.isFinite(value) || Math.abs(value - expect[key]) > tolerance
      : value !== expect[key]
  })
  return { step, status: failures.length ? 'failed' : 'passed', actual, expect, tolerance, failures }
}
