import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkOutcomes } from '../scripts/analysis/outcomes.mjs'

function scenario(domain, expected, observed) {
  const check = (change = {}, plan = {}) => checkOutcomes({ cases: [
    { domain, expected: { ...expected, ...plan }, observed: { ...observed, ...change } },
  ] })
  assert.deepEqual(check(), { ok: true, cases: [{ domain, failures: [] }] })
  return {
    fails(change, ...failures) {
      assert.deepEqual(check(change), { ok: false, cases: [{ domain, failures }] })
    },
    invalid(change, plan) {
      assert.throws(() => check(change, plan), /Case 1/)
    },
  }
}

test('commerce computes the amount independently and guards intermediate arithmetic', () => {
  const order = scenario('commerce', {
    items: [{ unitPrice: 400, quantity: 3 }, { unitPrice: 100, quantity: 1 }], discount: 100, shipping: 50,
  }, { displayed: 1250, charged: 1250 })
  order.fails({ displayed: 1200 }, 'displayed')
  order.fails({ charged: 1350 }, 'charged')
  order.fails({ charged: 500, displayed: 500 }, 'displayed', 'charged')
  for (const items of [[], [{ unitPrice: 0, quantity: 0 }], [{ unitPrice: 1.5, quantity: 1 }],
    [{ unitPrice: Number.MAX_SAFE_INTEGER, quantity: 2 }]]) order.invalid({}, { items })
  order.invalid({}, { discount: 1301 })
  order.invalid({ displayed: '1250' })
  order.invalid({ charged: Infinity })
})

test('dashboard compares identities across partial, all-success and all-failure retries', () => {
  const selected = ['a', 'b']
  const partial = scenario('dashboard', { selected, failed: ['a'] },
    { selected: ['b', 'a'], succeeded: ['b'], failed: ['a'], retried: ['a'] })
  partial.fails({ selected: ['b', 'c'], retried: ['b'] }, 'selected', 'retried')
  partial.fails({ succeeded: ['a'], failed: ['b'] }, 'succeeded', 'failed')
  partial.invalid({ retried: ['a', 'a'] })
  partial.invalid({}, { selected: [], failed: [] })
  partial.invalid({}, { failed: ['c'] })
  scenario('dashboard', { selected, failed: [] }, { selected, succeeded: selected, failed: [], retried: [] })
    .fails({ retried: ['a'] }, 'retried')
  scenario('dashboard', { selected, failed: selected }, { selected, succeeded: [], failed: selected, retried: selected })
    .fails({ retried: [] }, 'retried')
})

test('chart uses independent linear bounds, checks tick spacing, units, gaps and inclusive tolerance', () => {
  const plot = scenario('chart', {
    ticks: [-5, 0, 15], pixels: [210, 10], unit: '%', values: [1, null, 10], tolerance: 1,
  }, { ticks: [-5, 0, 15], tickPixels: [210, 159, 10], unit: '%', points: [151, null, 59] })
  plot.fails({ unit: '원', ticks: [-5, 1, 15], tickPixels: [210, 110, 10] }, 'unit', 'ticks', 'tickPixels')
  for (const points of [[151.01, null, 60], [150, 0, 60], [null, null, 60], [150, 60]]) plot.fails({ points }, 'points')
  for (const plan of [{ ticks: [-5, 15, 0] }, { values: [null] }, { values: [16] }, { pixels: [2, 2] },
    { tolerance: 3 }, { pixels: [5, 0] }, { tolerance: -1 }]) plot.invalid({}, plan)
  plot.invalid({ points: [] })
  plot.invalid({ tickPixels: [Infinity] })
})

test('chart permits only pixel-scale roundoff at inclusive point and tick boundaries', () => {
  for (const tolerance of [0, 1]) {
    const ticks = [0, 100]
    const plot = scenario('chart', { ticks, pixels: ticks, unit: '%', values: [29], tolerance },
      { ticks, tickPixels: ticks, unit: '%', points: [29 + tolerance] })
    plot.fails({ points: [29 + tolerance + 1e-10] }, 'points')
    for (const axis of [[10.1, 10.2, 10.3], [-10.3, -10.2, -10.1], [1e-310, 2e-310, 3e-310]]) {
      const decimal = scenario('chart', { ticks: axis, pixels: [0, 200], unit: '%', values: [axis[1]], tolerance },
        { ticks: axis, tickPixels: [0, 100 + tolerance, 200], unit: '%', points: [100 + tolerance] })
      decimal.fails({ points: [100 + tolerance + 1e-10] }, 'points')
    }
    const middle = [0, 29, 100]
    const reversed = scenario('chart', { ticks: middle, pixels: [30, -70], unit: '%', values: [29], tolerance },
      { ticks: middle, tickPixels: [30, 1 - tolerance, -70], unit: '%', points: [1 - tolerance] })
    reversed.fails({ tickPixels: [30, 1 - tolerance - 1e-10, -70] }, 'tickPixels')
    plot.invalid({}, { ticks: [0, 29, 31, 100], tolerance: 1 })
  }
})

test('AI detects switching back, output after stop and wrong termination', () => {
  const target = 'a'
  const trace = (...types) => types.map(type => ({ type, target }))
  for (const end of ['stop', 'complete', 'error']) {
    const events = ['start', 'chunk', end]
    const run = scenario('ai', { target, events }, { target, events: trace(...events) })
    run.fails({ target: 'b' }, 'target')
    run.fails({ events: trace(...events).map((e, i) => i === 1 ? { ...e, target: 'b' } : e) }, 'target')
    run.fails({ events: trace(...events, 'chunk') }, 'events')
    run.fails({ events: trace('start', end, 'chunk') }, 'events')
    run.invalid({}, { events: [...events, 'chunk'] })
    run.invalid({ events: [] })
    run.invalid({ events })
  }
})

test('education compares commits and restored location, developer compares stdout exactly including EOL', () => {
  const checkpoint = { submissions: 1, resume: 'q2' }
  const lesson = scenario('education', checkpoint, checkpoint)
  lesson.fails({ submissions: 2, resume: 'q1' }, 'submissions', 'resume')
  lesson.invalid({ submissions: false })
  lesson.invalid({ resume: '  ' })
  const output = { stdout: 'ok\n', exitCode: 0 }
  const command = scenario('developer', output, output)
  command.fails({ stdout: 'ok\r\n', exitCode: 1 }, 'stdout', 'exitCode')
  command.invalid({ stdout: null })
  command.invalid({ exitCode: '0' })
  command.invalid({ exitCode: -1 })
})

test('reject missing, extra, unknown, oversized and empty evidence', () => {
  const data = { stdout: 'ok', exitCode: 0 }
  const row = { domain: 'developer', expected: data, observed: data }
  for (const cases of [[], Array(1), Array(129).fill(row), [null], [{ ...row, extra: true }], [{ ...row, domain: 'constructor' }],
    [{ ...row, domain: ['developer'] }], [row, { ...row, observed: {} }], [{ ...row, expected: null }]])
    assert.throws(() => checkOutcomes({ cases }))
})

test('CLI runs the guide, suppresses original text and paths, and distinguishes mismatch from bad input', t => {
  const cli = fileURLToPath(new URL('../scripts/analysis/outcomes.mjs', import.meta.url))
  const root = mkdtempSync(join(tmpdir(), 'dm outcomes-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'PRIVATE.json')
  const run = (source, code) => {
    if (source) writeFileSync(file, source)
    const { status, stdout, stderr } = spawnSync(process.execPath, [cli, file], { encoding: 'utf8' })
    assert.doesNotMatch(stdout + stderr, /PRIVATE/)
    assert.equal(status, code, stderr)
    if (code === 2) assert.equal(stdout, '')
    else assert.equal(JSON.parse(stdout).ok, code === 0)
  }
  run(null, 2)
  const spec = JSON.parse(readFileSync(new URL('../docs/OUTCOMES.md', import.meta.url), 'utf8')
    .split('```json')[1].split('```')[0])
  assert.equal(spec.cases.length, 6)
  run(JSON.stringify(spec), 0)
  run(JSON.stringify(spec).replace('"charged":2350', '"charged":2450'), 1)
  spec.cases.find(row => row.domain === 'developer').observed.stdout = 'PRIVATE'
  run(JSON.stringify(spec), 1)
  run(JSON.stringify(spec).replace('"cases":', '"cases":"PRIVATE","cases":'), 2)
  run('{"cases":["PRIVATE",]}', 2)
  run(JSON.stringify(spec).replace('"exitCode":0', '"exitCode":1e999'), 2)
  run(' '.repeat(512 * 1024) + JSON.stringify(spec), 2)
})
