import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { readManifest } from './manifest.mjs'

const usage = 'node scripts/analysis/platforms.mjs FILE.json'
const context = ['environment', 'os', 'window', 'scale', 'input']
const states = ['focus', 'selection', 'resume']
const geometry = ['target', 'safeArea', 'keyboard', 'bars']
const token = value => typeof value === 'string' && value.length > 0 && value.trim() === value
const number = value => Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER
const positive = value => number(value) && value > 0
// JavaScript callers can pass sparse arrays that every() and map() silently skip.
function list(value, valid) {
  if (!Array.isArray(value)) return false
  for (let i = 0; i < value.length; i++) if (!Object.hasOwn(value, i) || !valid(value[i])) return false
  return true
}
const vector = (value, length, valid) => value?.length === length && list(value, valid)
const rect = value => vector(value, 4, number) && positive(value[2]) && positive(value[3])
// Absorb arithmetic noise at a shared edge without introducing a fixed pixel tolerance.
const before = (a, b, origin = 0, size = 0) => Number.isSafeInteger(a) && Number.isSafeInteger(b)
  ? a < b : b - a > Number.EPSILON * Math.max(Math.abs(a), Math.abs(b), Math.abs(origin), Math.abs(size))
const overlaps = ([x, y, w, h], [a, b, c, d]) =>
  before(x, a + c, a, c) && before(a, x + w, x, w) && before(y, b + d, b, d) && before(b, y + h, y, h)

function requireData(valid, message) {
  if (!valid) throw Error(message)
}

function fields(row, allowed) {
  requireData(row && typeof row === 'object' && !Array.isArray(row) &&
    Object.keys(row).every(key => allowed.includes(key)), 'Invalid object or unknown field')
}

function validate(row, planned, visible) {
  fields(row, [...context, ...states, ...(planned ? ['visible', 'keyboard'] : visible ? geometry : [])])
  const rules = {
    environment: value => ['device', 'simulator', 'browser'].includes(value),
    os: token, input: token, scale: positive, window: value => vector(value, 2, positive),
    focus: value => value === null || token(value),
    resume: value => (!planned && value === null) || token(value),
    selection: value => list(value, token) && new Set(value).size === value.length,
    visible: token,
    keyboard: value => planned ? typeof value === 'boolean' : list(value, rect),
    bars: value => list(value, rect),
    safeArea: value => vector(value, 4, n => number(n) && n >= 0),
    target: value => {
      if (value === null) return true
      fields(value, ['id', 'rect'])
      return token(value.id) && rect(value.rect)
    },
  }
  for (const key of Object.keys(row)) requireData(rules[key](row[key]), 'Invalid ' + key)
  if (planned) {
    requireData(context.every(key => Object.hasOwn(row, key)), 'Missing expected environment conditions')
    requireData(visible === Object.hasOwn(row, 'keyboard'), 'Specify visible and keyboard together')
    requireData(visible || states.some(key => Object.hasOwn(row, key)), 'Missing expected check')
  } else if (row.window) {
    const [w, h] = row.window
    if (row.safeArea) {
      const [top, right, bottom, left] = row.safeArea
      requireData(before(left + right, w) && before(top + bottom, h), 'Invalid safe area')
    }
    for (const key of ['keyboard', 'bars']) {
      requireData(!row[key] || row[key].every(box => overlaps(box, [0, 0, w, h])), 'Obstruction outside window')
    }
  }
}

function checkVisibility(expected, observed, failed) {
  const { target, window, safeArea, keyboard, bars } = observed
  if (keyboard && Boolean(keyboard.length) !== expected.keyboard) failed.push('keyboard')
  if (target === undefined) return
  if (target?.id !== expected.visible) return failed.push('target')
  const [x, y, w, h] = target.rect
  if (window) {
    const [top, right, bottom, left] = safeArea ?? [0, 0, 0, 0]
    if (before(x, left) || before(y, top) || before(window[0], x + w + right) || before(window[1], y + h + bottom))
      failed.push(safeArea ? 'safeArea' : 'windowBounds')
  }
  if (keyboard?.some(box => overlaps(target.rect, box))) failed.push('keyboardOverlap')
  if (bars?.some(box => overlaps(target.rect, box))) failed.push('barOverlap')
}

function compare(expected, observed = {}) {
  const visible = Object.hasOwn(expected, 'visible')
  validate(expected, true, visible)
  validate(observed, false, visible)
  const checks = states.filter(key => Object.hasOwn(expected, key))
  const required = [...context, ...checks, ...(visible ? geometry : [])]
  const missing = required.filter(key => !Object.hasOwn(observed, key))
  const mismatched = context.filter(key => !missing.includes(key) && (key === 'window'
    ? expected.window.some((n, i) => n !== observed.window[i])
    : expected[key] !== observed[key]))
  const failed = []
  // Evidence from another setup cannot prove success or failure on the planned platform.
  if (!mismatched.length && !context.some(key => missing.includes(key))) {
    for (const key of checks) {
      if (missing.includes(key)) continue
      if (key === 'selection') {
        const actual = new Set(observed.selection)
        if (actual.size !== expected.selection.length || expected.selection.some(id => !actual.has(id))) failed.push(key)
      } else if (expected[key] !== observed[key]) failed.push(key)
    }
    if (visible) checkVisibility(expected, observed, failed)
  }
  const status = failed.length ? 'failed' : missing.length || mismatched.length ? 'unverified' : 'passed'
  return { expected: expected.environment, observed: observed.environment ?? null, status, missing, mismatched, failed }
}

export function checkPlatforms(spec) {
  fields(spec, ['version', 'cases'])
  requireData(spec.version === 1 && Array.isArray(spec.cases) && spec.cases.length >= 1 &&
    spec.cases.length <= 128 && list(spec.cases, Boolean), 'Expected version 1 and 1..128 cases')
  const ids = new Set()
  const cases = spec.cases.map((row, index) => {
    try {
      fields(row, ['id', 'expected', 'observed'])
      requireData(token(row.id) && !ids.has(row.id), 'Missing or duplicate case ID')
      ids.add(row.id)
      return compare(row.expected, row.observed)
    } catch (error) {
      throw Error('Case ' + (index + 1) + ': ' + error.message)
    }
  })
  const ok = cases.every(row => row.status === 'passed')
  return { ok, status: ok ? 'passed' : cases.some(row => row.status === 'failed') ? 'failed' : 'unverified', cases }
}

function read(file) {
  try {
    const stat = lstatSync(file)
    if (stat.isFile() && stat.nlink === 1) return readManifest(file, 512 * 1024)
  } catch {
    // Do not print paths or fragments of private observations.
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
      const result = checkPlatforms(read(file))
      console.log(JSON.stringify(result, null, 2))
      if (!result.ok) process.exitCode = 1
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 2
  }
}
