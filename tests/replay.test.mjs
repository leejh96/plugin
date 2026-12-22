import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prepare, replay } from '../scripts/analysis/replay.mjs'
import { CaptureMismatch } from '../scripts/capture.mjs'

const url = 'http://localhost:5678/'
const measure = { measure: { selector: '#private', expect: { paddingRight: '12px' } } }
const small = { id: 'small', size: '390x844', steps: [measure] }
const large = { id: 'large', size: '1280x800', steps: [measure] }
const spec = (...cases) => ({ version: 1, cases })
const tmp = t => {
  const dir = mkdtempSync(join(tmpdir(), 'dm replay '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'out')
}
const saved = dir => JSON.parse(readFileSync(join(dir, 'summary.json')))
const ok = { measurements: [{ step: 1, status: 'passed' }] }
const failed = () => { throw new CaptureMismatch('not aligned', { measurements: [{ step: 1, status: 'failed' }] }) }

test('replay requires local, unique, executable checks and explicit authorization for inputs', () => {
  for (const invalid of [
    spec(), spec(small, small), { ...spec(small), version: 2 }, { ...spec(small), url },
    ...[{ id: '../out' }, { id: 'aux' }, { size: undefined }, { size: '13x7' }, { typo: 7 },
      { steps: [{ shot: 'pretty' }] }, { steps: [{ measure: { selector: '#a' } }] }].map(v => spec(small, { ...large, ...v })),
  ]) assert.throws(() => prepare(url, invalid))
  assert.throws(() => prepare('https://example.org', spec(small)))
  for (const action of [{ key: 'Tab' }, { click: [2, 2] }, { select: 'button' }]) {
    const input = spec(small, { ...large, steps: [measure, action] })
    assert.throws(() => prepare(url, input), /allow-input/)
    assert.equal(prepare(url, input, true).jobs.length, 2)
  }
})

test('same plan has a stable ID across builds, edited checks change it and evidence is never overwritten', async t => {
  const out = tmp(t)
  const plan = prepare(url, spec(small, large))
  assert.equal(plan.planId, prepare(url + 'new', spec(small, large)).planId)
  assert.notEqual(plan.planId, prepare(url, spec(small)).planId)
  const result = await replay({}, plan, out, async () => ok)
  assert.equal(result.status, 'matched')
  assert.deepEqual(saved(out), result)
  assert.doesNotMatch(JSON.stringify(result), /private|localhost/)
  await assert.rejects(replay({}, plan, out, failed), { code: 'EEXIST' })
  assert.deepEqual(saved(out), result)
})

test('replay reports failed previews and flags trailing input without a postcondition', async t => {
  const steps = [measure, { copy: { name: 'label', selector: 'p' } }, { key: 'Tab' }]
  const plan = prepare(url, spec({ ...small, steps }), true)
  const result = await replay({}, plan, tmp(t), async () => ok)
  assert.equal(result.cases[0].uncheckedInput, 3)
  const bad = await replay({}, plan, tmp(t), async () => {
    throw new CaptureMismatch('copy', { ...ok, copyPreviews: [{ step: 2, changed: false, stable: true }] })
  })
  assert.deepEqual(bad.cases[0].failed, [2])
})

test('isolated read-only checks continue, and missing evidence cannot pass', async t => {
  const result = await replay({}, prepare(url, spec(small, large)), tmp(t), async (_, job) => {
    if (job.width === 390) failed()
    return {}
  })
  assert.equal(result.status, 'failed')
  assert.deepEqual(result.cases[0].failed, [1])
  assert.deepEqual(result.cases[1].missing, [1])
})

test('a failed precondition stops later input and runtime errors leave an incomplete record', async t => {
  const plan = prepare(url, spec(small, { ...large, steps: [{ key: 'Enter' }, measure] }), true)
  const out = tmp(t)
  const result = await replay({}, plan, out, failed)
  assert.deepEqual(result.cases.map(row => row.status), ['failed', 'pending'])
  const interrupted = tmp(t)
  await assert.rejects(replay({}, plan, interrupted, async () => { throw Error('offline') }), /interrupted/)
  assert.deepEqual(saved(interrupted).cases[0].interruptedAt, { action: 'start' })
  assert.equal(saved(interrupted).status, 'incomplete')
  assert.deepEqual(saved(interrupted).cases.map(row => row.status), ['error', 'pending'])
})
