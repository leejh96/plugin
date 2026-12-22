import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkPlatforms } from '../scripts/analysis/platforms.mjs'

const context = { environment: 'device', os: 'Android 15', window: [400, 800], scale: 1.25, input: 'touch' }
const expected = { ...context, visible: 'edit', keyboard: true }
const observed = {
  ...context, target: { id: 'edit', rect: [100, 300, 200, 50] }, safeArea: [32, 0, 20, 0],
  keyboard: [[0, 300, 100, 200], [300, 300, 100, 200]], bars: [[0, 250, 400, 50]],
}
const spec = (...cases) => ({ version: 1, cases })
const row = { id: 'edit', expected, observed }
const check = change => checkPlatforms(spec({ ...row, observed: { ...observed, ...change } })).cases[0]

test('moving and split keyboards, fixed bars and safe edges use the full target area', () => {
  assert.equal(check({}).status, 'passed')
  const clipped = { target: { id: 'edit', rect: [32.1, 10, 50, 26] }, safeArea: [0,0,0,0] }
  assert.equal(check({ ...clipped, keyboard: [[-300.2, 0, 332.3, 40]] }).status, 'passed')
  assert.deepEqual(check({ ...clipped, keyboard: [[-300.2, 0, 332.30001, 40]] }).failed, ['keyboardOverlap'])
  assert.deepEqual(check({ keyboard: [[299.5, 349, 100, 200]] }).failed, ['keyboardOverlap'])
  assert.deepEqual(check({ bars: [[0, 250, 400, 51]] }).failed, ['barOverlap'])
  assert.deepEqual(check({ safeArea: [300, 100, 450, 100] }).failed, [])
  for (const safeArea of [[301, 0, 0, 0], [0, 101, 0, 0], [0, 0, 451, 0], [0, 0, 0, 101]])
    assert.deepEqual(check({ safeArea }).failed, ['safeArea'])
  assert.deepEqual(check({ target: { id: 'edit', rect: [-1, 40, 2, 10] } }).failed, ['safeArea'])
  assert.deepEqual(check({ keyboard: [], target: null }).failed, ['keyboard', 'target'])
  assert.deepEqual(check({ target: { ...observed.target, id: 'other' } }).failed, ['target'])
})

test('fractional coordinates may touch but actual subpixel overlap fails', () => {
  const plan = { ...expected, window: [820, 1180] }
  const actual = {
    ...observed, window: plan.window, target: { id: 'edit', rect: [32.1, 720, 400.1, 48] },
    keyboard: [[432.2, 700, 320, 240]], bars: [[0, 768, 820, 20]], safeArea: [0, 387.8, 412, 0],
  }
  const result = change => checkPlatforms(spec({ ...row, expected: plan, observed: { ...actual, ...change } }))
  assert.equal(result({}).ok, true)
  assert.deepEqual(result({ target: { id: 'edit', rect: [32.1, 720, 400.10000001, 48.00000001] } })
    .cases[0].failed, ['safeArea', 'keyboardOverlap', 'barOverlap'])
  assert.equal(check({ target: { id: 'edit', rect: [32.1, 32.1, 10, 200.1] },
    bars: [[0, 232.2, 400, 10]] }).status, 'passed')
})

test('JS callers cannot pass sparse case, geometry or selection arrays', () => {
  for (const cases of [new Array(1), [row, , { ...row, id: 'second' }], [, row]])
    assert.throws(() => checkPlatforms({ version: 1, cases }))
  for (const change of [{ window: [, 800] }, { safeArea: [0, , 0, 0] }, { keyboard: new Array(1) },
    { bars: new Array(1) }, { selection: new Array(1) }, { keyboard: [[0, , 1, 1]] },
    { target: { id: 'edit', rect: [, 100, 50, 30] } }]) assert.throws(() => check(change))
  for (const change of [{ window: [400, ,] }, { selection: new Array(1) }])
    assert.throws(() => checkPlatforms(spec({ ...row, expected: { ...expected, ...change } })))
})

test('unobserved conditions and other environments cannot certify the plan', () => {
  const pending = checkPlatforms(spec({ id: 'pending', expected }))
  assert.equal(pending.status, 'unverified')
  assert.equal(pending.ok, false)
  for (const change of [{ environment: 'browser' }, { environment: 'simulator' }, { os: 'Android 14' },
    { window: [410, 800] }, { scale: 1 }, { input: 'mouse' }]) {
    const result = check({ ...change, target: null })
    assert.equal(result.status, 'unverified')
    assert.deepEqual(result.mismatched, Object.keys(change))
    assert.deepEqual(result.failed, [])
  }
  for (const key of Object.keys(observed)) {
    const partial = { ...observed }
    delete partial[key]
    const result = checkPlatforms(spec({ ...row, observed: partial }))
    assert.equal(result.status, 'unverified')
    assert.deepEqual(result.cases[0].missing, [key])
  }
})

test('verified failures survive missing evidence, selection order is immaterial', () => {
  const plan = { ...context, environment: 'simulator', focus: 'edit', selection: ['x', 'y'], resume: 'home' }
  const item = { id: 'resume', expected: plan, observed: { ...plan, selection: ['y', 'x'] } }
  assert.equal(checkPlatforms(spec(item)).ok, true)
  const failed = { ...item, observed: { ...plan, focus: null, selection: ['x'], resume: null } }
  assert.deepEqual(checkPlatforms(spec(failed)).cases[0].failed, ['focus', 'selection', 'resume'])
  delete failed.observed.focus
  const result = checkPlatforms(spec({ id: 'pending', expected }, failed))
  assert.equal(result.status, 'failed')
  assert.deepEqual(result.cases[1].missing, ['focus'])
})

test('reject ambiguous cases, unknown fields and malformed observations', () => {
  for (const invalid of [spec(), spec(row, row), { ...spec(row), version: 2 },
    ...[context, { ...context, visible: 'a' }, { ...expected, scale: 0 }, { ...expected, input: '' },
      { ...expected, selection: ['x', 'x'] }].map(expected => spec({ ...row, expected })),
  ]) assert.throws(() => checkPlatforms(invalid))
  for (const change of [{ extra: true }, { window: [0, 100] }, { bars: [[0, 0, -1, 3]] }, { environment: 'native' },
    { keyboard: true }, { keyboard: [[500, 0, 20, 20]] }, { safeArea: [400, 0, 400, 0] },
    { target: { id: 'edit', rect: [0, 0, Infinity, 10] } }]) assert.throws(() => check(change))
})

test('CLI exercises the guide, rejects duplicate JSON keys and never echoes private fields or paths', t => {
  const dir = mkdtempSync(join(tmpdir(), 'dm-platforms-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'PRIVATE.json')
  const run = source => {
    writeFileSync(file, source)
    const cli = fileURLToPath(new URL('../scripts/analysis/platforms.mjs', import.meta.url))
    const result = spawnSync(process.execPath, [cli, file], { encoding: 'utf8' })
    assert.doesNotMatch(result.stdout + result.stderr, /PRIVATE/)
    return result
  }
  const guide = readFileSync(new URL('../docs/PLATFORMS.md', import.meta.url), 'utf8')
  const example = JSON.parse(guide.split('```json')[1].split('```')[0])
  example.cases[0].id = 'PRIVATE'
  const result = run(JSON.stringify(example))
  assert.equal(result.status, 1)
  assert.deepEqual(JSON.parse(result.stdout).cases.map(c => c.failed), [['keyboardOverlap'], []])
  example.cases[0].observed.keyboard[0][0] = 432
  assert.equal(run(JSON.stringify(example)).status, 0)
  for (const source of ['{"PRIVATE":', JSON.stringify(example).replace('"id":', '"id":"duplicate","id":')]) {
    const error = run(source)
    assert.equal(error.status, 2)
    assert.equal(error.stdout, '')
  }
})
