import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { readManifest } from './manifest.mjs'

const usage = 'node scripts/analysis/outcomes.mjs FILE.json'
const text = value => typeof value === 'string' && value.length <= 256 && value.trim().length > 0
const count = value => Number.isSafeInteger(value) && value >= 0
function list(values, valid) {
  if (!Array.isArray(values) || values.length > 4096) return false
  for (const value of values) if (!valid(value)) return false
  return true
}
const sequence = (a, b) => a.length === b.length && a.every((value, i) => value === b[i])

function requireData(valid, message) {
  if (!valid) throw Error(message)
}

function fields(value, keys) {
  requireData(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)),
    'Expected fields ' + keys.join(', '))
}

function commerce(expected, observed) {
  fields(expected, ['items', 'discount', 'shipping'])
  fields(observed, ['displayed', 'charged'])
  requireData(Array.isArray(expected.items) && expected.items.length && expected.items.length <= 4096 &&
    [expected.discount, expected.shipping, observed.displayed, observed.charged].every(count),
    'Expected order lines and nonnegative integer amounts')
  let subtotal = 0
  for (const item of expected.items) {
    fields(item, ['unitPrice', 'quantity'])
    requireData(count(item.unitPrice) && count(item.quantity) && item.quantity > 0, 'Invalid order line')
    subtotal += item.unitPrice * item.quantity
  }
  const total = subtotal - expected.discount + expected.shipping
  requireData(count(subtotal) && expected.discount <= subtotal && count(total), 'Invalid discount or order total')
  return { displayed: observed.displayed === total, charged: observed.charged === total }
}

function idSet(ids) {
  requireData(list(ids, text), 'Expected a list of IDs')
  const result = new Set(ids)
  requireData(result.size === ids.length, 'Duplicate ID in one list')
  return result
}

function dashboard(expected, observed) {
  fields(expected, ['selected', 'failed'])
  fields(observed, ['selected', 'succeeded', 'failed', 'retried'])
  const selected = idSet(expected.selected)
  const failed = idSet(expected.failed)
  requireData(selected.size && expected.failed.every(id => selected.has(id)), 'Invalid expected selection or failures')
  const succeeded = new Set(expected.selected.filter(id => !failed.has(id)))
  const matches = (ids, target) => idSet(ids).size === target.size && ids.every(id => target.has(id))
  return {
    selected: matches(observed.selected, selected),
    succeeded: matches(observed.succeeded, succeeded),
    failed: matches(observed.failed, failed),
    retried: matches(observed.retried, failed),
  }
}

// Subtract decimal data values at a common scale before converting the ratio to pixels.
// This keeps the midpoint of e.g. 10.1..10.3 centered even with a large axis offset.
function decimalParts(value) {
  const [mantissa, exponent = '0'] = String(value).split('e')
  const [whole, fraction = ''] = mantissa.split('.')
  return { digits: BigInt(whole + fraction), power: Number(exponent) - fraction.length }
}

function chart(expected, observed) {
  fields(expected, ['unit', 'ticks', 'pixels', 'values', 'tolerance'])
  fields(observed, ['unit', 'ticks', 'tickPixels', 'points'])
  const { ticks, pixels, values, tolerance } = expected
  const number = value => Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER
  const pixel = value => Number.isFinite(value) && Math.abs(value) <= 1e6
  const nullable = value => value === null || number(value)
  requireData(text(expected.unit) && text(observed.unit) && list(ticks, number) && ticks.length >= 2 &&
    ticks.every((tick, i) => !i || tick > ticks[i - 1]) && list(pixels, pixel) && pixels.length === 2 &&
    number(tolerance) && tolerance >= 0 && tolerance <= 2, 'Invalid linear axis or tolerance')
  const min = ticks[0], max = ticks.at(-1), span = pixels[1] - pixels[0]
  requireData(number(max - min) && number(span) && Math.abs(span) > 2 * tolerance &&
    list(values, nullable) && values.some(number) &&
    values.every(value => value === null || (value >= min && value <= max)), 'Invalid axis range or values')
  requireData(list(observed.ticks, number) && observed.ticks.length && list(observed.tickPixels, pixel) &&
    observed.tickPixels.length && list(observed.points, v => v === null || pixel(v)) && observed.points.length,
    'Invalid observed ticks or points')
  const low = decimalParts(min), high = decimalParts(max)
  function project(value) {
    if (value === min) return pixels[0]
    if (value === max) return pixels[1]
    const point = decimalParts(value)
    const scale = Math.min(low.power, high.power, point.power)
    const units = part => part.digits * 10n ** BigInt(part.power - scale)
    const start = units(low)
    const numerator = units(point) - start
    const denominator = units(high) - start
    // Round a nonnegative fraction in [0, 1] before conversion, without overflowing Number.
    const ratio = Number((numerator * 10n ** 18n + denominator / 2n) / denominator) / 1e18
    return pixels[0] + ratio * span
  }
  // Bound interpolation roundoff in pixel space, including cancellation on reversed axes.
  const roundoff = 4 * Number.EPSILON * Math.max(Math.abs(span), Math.abs(pixels[0]), Math.abs(pixels[1]))
  const limit = tolerance + roundoff
  requireData(ticks.every((v, i) => !i || Math.abs(project(v) - project(ticks[i - 1])) > 2 * limit),
    'Overlapping tick tolerances')
  const aligned = (data, actual) => actual.length === data.length && data.every((value, i) =>
    value === null || actual[i] === null ? value === actual[i] : Math.abs(project(value) - actual[i]) <= limit)
  return {
    unit: expected.unit === observed.unit,
    ticks: sequence(ticks, observed.ticks),
    tickPixels: aligned(ticks, observed.tickPixels),
    points: aligned(values, observed.points),
  }
}

function ai(expected, observed) {
  for (const row of [expected, observed]) {
    fields(row, ['target', 'events'])
    requireData(text(row.target), 'Invalid AI target')
  }
  const { events } = expected
  requireData(list(events, text) && events[0] === 'start' && ['stop', 'complete', 'error'].includes(events.at(-1)) &&
    events.slice(1, -1).every(event => event === 'chunk'), 'Invalid expected AI sequence')
  requireData(list(observed.events, event => {
    fields(event, ['type', 'target'])
    return text(event.type) && text(event.target)
  }) && observed.events.length, 'Invalid observed AI events')
  return {
    target: expected.target === observed.target && observed.events.every(event => event.target === expected.target),
    events: sequence(events, observed.events.map(event => event.type)),
  }
}

function education(expected, observed) {
  for (const row of [expected, observed]) {
    fields(row, ['submissions', 'resume'])
    requireData(count(row.submissions) && text(row.resume), 'Invalid submission count or resume position')
  }
  return { submissions: expected.submissions === observed.submissions, resume: expected.resume === observed.resume }
}

function developer(expected, observed) {
  for (const row of [expected, observed]) {
    fields(row, ['stdout', 'exitCode'])
    requireData(typeof row.stdout === 'string' && row.stdout.length <= 65536 &&
      count(row.exitCode) && row.exitCode <= 0xffffffff, 'Invalid stdout or exit code')
  }
  return { stdout: expected.stdout === observed.stdout, exitCode: expected.exitCode === observed.exitCode }
}

const checks = { commerce, dashboard, chart, ai, education, developer }

export function checkOutcomes(spec) {
  fields(spec, ['cases'])
  requireData(Array.isArray(spec.cases) && spec.cases.length >= 1 && spec.cases.length <= 128, 'Expected 1..128 cases')
  const cases = Array.from(spec.cases, (row, index) => {
    try {
      fields(row, ['domain', 'expected', 'observed'])
      const { domain, expected, observed } = row
      requireData(text(domain) && Object.hasOwn(checks, domain), 'Unknown domain')
      const results = checks[domain](expected, observed)
      return { domain, failures: Object.keys(results).filter(key => !results[key]) }
    } catch (error) {
      throw Error('Case ' + (index + 1) + ': ' + error.message)
    }
  })
  return { ok: cases.every(row => !row.failures.length), cases }
}

function read(file) {
  try {
    const stat = lstatSync(file)
    if (stat.isFile() && stat.nlink === 1) return readManifest(file, 512 * 1024)
  } catch {
    // File errors can contain private paths or fragments of the supplied evidence.
  }
  throw Error('Expected an unlinked UTF-8 JSON file up to 512 KiB with unique keys')
}

const entry = process.argv[1]
if (entry && existsSync(entry) && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const [file, ...extra] = process.argv.slice(2)
    requireData(file && !extra.length, usage)
    if (file === '--help') console.log(usage)
    else {
      const result = checkOutcomes(read(file))
      console.log(JSON.stringify(result, null, 2))
      if (!result.ok) process.exitCode = 1
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 2
  }
}
