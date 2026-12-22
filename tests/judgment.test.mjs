import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { judge } from '../scripts/analysis/judgment.mjs'

const set = {
  version: 1, round: randomUUID(), task: '관람 날짜를 선택하세요.',
  cases: ['wide', 'phone'].map(name => ({ name, images: ['a'.repeat(64), 'b'.repeat(64)] })),
}
const setId = createHash('sha256').update(JSON.stringify(set)).digest('hex')
const trial = {
  slot: 'A', case: 'wide', lens: 'weight', seen: '주황색 띠가 날짜보다 먼저 보임',
  change: '주황색 띠 가림', result: '날짜와 가격이 나란히 보임', decision: 'remove',
}
function answer(id = '1') {
  const view = () => ({ first: '날짜', action: '12일 선택', status: 'clear', issue: '' })
  return {
    setId, responseId: id.repeat(32), role: 'synthetic', choice: 'A', reason: '가격과 날짜가 가까움',
    observations: { A: { wide: view(), phone: view() }, B: { wide: view(), phone: view() } },
    trials: [{ ...trial }],
  }
}

test('a popular choice still exposes task blockers, disputed first impressions and opposing edits', () => {
  const a = answer(), b = answer('2')
  b.role = 'expert' // Fixture for a self-reported role only.
  b.observations.A.phone = { first: '로고', action: '스크롤', status: 'blocked', issue: '날짜 잘림' }
  b.observations.B.wide.first = '  날짜 '.normalize('NFD')
  b.trials[0] = { ...trial, decision: 'keep', result: '가격 할인 표시가 사라짐' }
  const report = judge(set, [a, b])
  assert.deepEqual(report.limits, [])
  assert.equal(report.selfReported, true)
  assert.deepEqual(report.reviews.map(r => r.role), ['synthetic', 'expert'])
  assert.deepEqual(report.reviews[1].trials, b.trials)
  assert.deepEqual(report.retest, [
    { why: 'decision-differs', slot: 'A', case: 'wide', lens: 'weight', change: trial.change },
    { why: 'task-blocked', slot: 'A', case: 'phone', responseId: b.responseId, issue: '날짜 잘림' },
    { why: 'first-differs', slot: 'A', case: 'phone' },
    { why: 'action-differs', slot: 'A', case: 'phone' },
  ])
  assert.deepEqual(Object.keys(report), ['setId', 'task', 'selfReported', 'limits', 'reviews', 'retest'])
})

test('equal first impressions and clear status do not hide conflicting expected actions', () => {
  const a = answer(), b = answer('2')
  const left = a.observations.B.phone, right = b.observations.B.phone
  left.first = right.first = 'CTA'
  left.action = 'Save'
  right.action = 'Delete'
  const target = [{ why: 'action-differs', slot: 'B', case: 'phone' }]
  assert.deepEqual(judge(set, [a, b]).retest, target)
  right.action = '저장하기'
  const report = judge(set, [a, b])
  assert.deepEqual(report.retest, target)
  assert.deepEqual(report.reviews.map(r => r.observations.B.phone.action), ['Save', '저장하기'])
  right.action = '  SAVE '
  assert.deepEqual(judge(set, [a, b]).retest, [])
})

test('unmodified feedback, untested alternatives, pending trials and inconclusive choices remain distinct', () => {
  const a = answer()
  delete a.trials
  const one = judge(set, [a])
  assert.deepEqual(one.limits, ['single-response', 'synthetic-only'])
  assert.deepEqual(one.retest, [{ why: 'no-trial', responseId: a.responseId, slot: 'A' }])
  a.trials = [{ ...trial, slot: 'B' }]
  assert.deepEqual(judge(set, [a]).retest, one.retest)
  const b = answer('2'), c = answer('3')
  a.choice = 'none'
  b.choice = 'unsure'
  b.trials[0].decision = 'hold'
  delete b.trials[0].result
  c.choice = 'tie'
  c.trials[0].decision = 'hold'
  c.observations.B.phone.status = 'unsure'
  c.observations.B.phone.issue = '가격 단위 확인 필요'
  assert.deepEqual(judge(set, [a, b, c]).retest.map(r => r.why),
    ['none', 'unsure', 'missing-result', 'tie', 'hold', 'choice-differs', 'task-unsure'])
})

test('reject unknown conditions, invalid evidence, duplicate responses and stale rounds', () => {
  const a = answer()
  assert.throws(() => judge(set, [a, a]), /Duplicate/)
  assert.throws(() => judge({ ...set, round: randomUUID() }, [a]), /another task/)
  const pending = { ...trial }
  delete pending.result
  for (const trials of [null, [null], [pending], Array(65).fill(trial),
    ...[{ case: 'unknown' }, { slot: 'C' }, { lens: 'score' }, { seen: ' ' }, { change: [] },
      { result: '' }, { decision: 'approve' }, { score: 99 }].map(x => [{ ...trial, ...x }])])
    assert.throws(() => judge(set, [{ ...a, trials }]), /trial/)
})

test('CLI accepts feedback JSON and refuses duplicate keys without publishing inputs', t => {
  const root = mkdtempSync(join(tmpdir(), 'dm-judgment-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const manifest = join(root, 'set.json'), file = join(root, 'private-응답.json')
  const cli = fileURLToPath(new URL('../scripts/analysis/judgment.mjs', import.meta.url))
  const run = () => spawnSync(process.execPath, [cli, manifest, file], { encoding: 'utf8' })
  writeFileSync(manifest, JSON.stringify(set))
  writeFileSync(file, JSON.stringify(answer()))
  const good = run()
  assert.equal(good.status, 0, good.stderr)
  assert.deepEqual(JSON.parse(good.stdout), judge(set, [answer()]))
  writeFileSync(file, JSON.stringify(answer()).replace('"trials":', '"trials":"private","trials":'))
  const bad = run()
  assert.equal(bad.status, 1)
  assert.equal(bad.stdout, '')
  assert.doesNotMatch(bad.stderr, /private/)
})
