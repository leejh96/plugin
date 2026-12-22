import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkBatch } from '../scripts/analysis/batch.mjs'
import { encodePng } from '../scripts/analysis/png.mjs'

const cli = fileURLToPath(new URL('../scripts/analysis/batch.mjs', import.meta.url))
const eye = { name: '눈', x: 1, y: 0, width: 1, height: 1 }
const tip = { name: 'tip', x: 3, y: 0, width: 1, height: 1 }

function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), 'dm batch '))
  const files = new Set()
  function write(name, bytes) {
    const path = join(base, name)
    writeFileSync(path, bytes)
    files.add(path)
    return path
  }
  function png(name, alpha) {
    const data = Buffer.alloc(alpha.length * 4)
    alpha.forEach((a, i) => data[i * 4 + 3] = a)
    write(name, encodePng({ width: alpha.length, height: 1, data }))
  }
  t.after(() => {
    for (const path of files) unlinkSync(path)
    rmdirSync(base)
  })
  const plan = {
    requests: [{ id: '눈', cases: ['front', 'side'] }, { id: 'tip', cases: ['front'] }],
    controls: ['back'],
    cases: [
      { id: 'front', before: '전.png', after: '후.png', target: '목표.png', regions: [eye, tip] },
      { id: 'side', before: 's0.png', after: 's1.png', target: 's2.png', regions: [eye] },
      { id: 'back', before: 'b0.png', after: 'b1.png' },
    ],
  }
  png('전.png', [0, 0, 0, 0])
  png('후.png', [0, 10, 0, 50])
  png('목표.png', [128, 10, 0, 50])
  png('s0.png', [0, 0])
  png('s1.png', [0, 100])
  png('s2.png', [0, 100])
  png('b0.png', [255])
  png('b1.png', [255])
  return { base, plan, png, write }
}

test('two requested changes across asymmetric views and a protected control', (t) => {
  const { plan, base } = fixture(t)
  plan.cases[0].regions = [{ ...eye, name: eye.name.normalize('NFD') }, tip]
  plan.cases.reverse()
  const report = checkBatch(plan, base)
  assert.equal(report.status, 'matched')
  assert.deepEqual(report.failed, [])
  assert.deepEqual(report.withoutTarget, [])
  assert.deepEqual(report.cases[0].control, { changedPixels: 0, firstChange: null })
  assert.deepEqual(report.cases[2].targets.map((region) => region.name), ['눈', 'tip'])
})

test('missing, wrong, collateral and control changes are reported together even without a side target', (t) => {
  const { plan, base, png } = fixture(t)
  png('후.png', [1, 0, 0, 49])
  png('b1.png', [254])
  delete plan.cases[1].target
  const report = checkBatch(plan, base)
  assert.equal(report.status, 'failed')
  assert.deepEqual(report.failed, ['front', 'back'])
  assert.deepEqual(report.withoutTarget, ['side'])
  assert.deepEqual(report.cases[0].missing, ['눈'])
  assert.deepEqual(report.cases[0].mismatched, ['눈', 'tip'])
  assert.deepEqual(report.cases[0].outside.firstChange, { x: 0, y: 0 })
  assert.equal(report.cases[1].status, 'unverified')
  assert.deepEqual(report.cases[2].control.firstChange, { x: 0, y: 0 })
  plan.threshold = 1
  assert.deepEqual(checkBatch(plan, base).failed, ['front'])
  png('후.png', [1, 10, 0, 49])
  assert.equal(checkBatch(plan, base).status, 'unverified')
  png('s1.png', [0, 0])
  const failure = checkBatch(plan, base)
  assert.deepEqual(failure.failed, ['side'])
  assert.deepEqual(failure.withoutTarget, ['side'])
})

test('a missed request, condition or control and a duplicate or unknown ID cannot pass', (t) => {
  const { plan, base } = fixture(t)
  const { requests, cases } = plan
  for (const invalid of [
    null, { requests: [] }, { cases: [] }, { cases: cases.slice(1) }, { cases: cases.slice(0, -1) },
    { controls: ['front'] }, { controls: ['back', 'back'] }, { controls: null }, { controls: [] },
    { requests: [...requests, { id: '눈'.normalize('NFD'), cases: ['front'] }] },
    { requests: [{ id: '눈', cases: ['front', 'front'] }] },
    { requests: [{ id: '눈', cases: [] }] }, { requests: [{ id: 'a b', cases: ['front'] }] },
    { cases: [...cases, cases[0]] }, { cases: [...cases, { id: 'unknown' }] },
    { cases: [...cases.slice(0, -1), { ...cases[2], regions: [] }] },
    { cases: [...cases.slice(0, -1), { ...cases[2], target: 's2.png' }] },
    { threshold: -1 }, { threshold: null }, { threshhold: 0 },
  ]) assert.throws(() => checkBatch(invalid && { ...plan, ...invalid }, base))
  for (const invalid of [
    { regions: [tip] }, { regions: [tip, tip] }, { regions: [eye, { ...tip, x: 1 }] },
    { regions: [eye, { ...tip, x: 4 }] }, { regions: [{ ...eye, extra: true }, tip] },
    { regions: undefined }, { target: null }, { target: '후.png' }, { target: './전.png' },
    { target: 's2.png' }, { after: 's1.png' }, { before: 'b1.png' }, { before: './후.png' },
    { after: '' }, { before: 'missing.png' }, { reference: '목표.png' },
  ]) {
    const rows = [{ ...cases[0], ...invalid }, ...cases.slice(1)]
    assert.throws(() => checkBatch({ ...plan, cases: rows }, base))
  }
})

test('CLI reads UTF-8 plans relative to the manifest and separates failed, unknown and malformed evidence', (t) => {
  const { base, plan, png, write } = fixture(t)
  function run(code, bytes = JSON.stringify(plan)) {
    const path = write('test plan.json', '\uFEFF' + bytes)
    const result = spawnSync(process.execPath, [cli, path], { encoding: 'utf8' })
    assert.equal(result.status, code, result.stdout + result.stderr)
    return JSON.parse(result.stdout)
  }
  assert.equal(run(0).status, 'matched')
  const source = JSON.stringify(plan)
  assert.match(run(2, source.replace('"controls":', '"controls":[],"controls":')).error, /Duplicate/)
  assert.match(run(2, source.replace('"id":', '"\\u0069d":"other","id":')).error, /Duplicate/)
  delete plan.cases[0].target
  assert.equal(run(3).status, 'unverified')
  png('b1.png', [250])
  assert.deepEqual(run(1).failed, ['back'])
  plan.cases.pop()
  assert.match(run(2).error, /Missing cases: back/)
  assert.ok(run(2, '{').error)
  assert.equal(readdirSync(base).length, 9)
})
