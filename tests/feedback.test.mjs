import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { writeDirections } from '../scripts/analysis/directions.mjs'
import { make, collect } from '../scripts/analysis/feedback.mjs'
import { encodePng } from '../scripts/analysis/png.mjs'

const cli = fileURLToPath(new URL('../scripts/analysis/feedback.mjs', import.meta.url))
const read = file => readFileSync(file, 'utf8')
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' })

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'dm feedback-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cases = {}
  for (const [name, width] of [['dark-gray', 9], ['phone', 4]]) {
    cases[name] = [10, 30, 50].map(value => {
      const file = 'original-secret-' + name + value + '.png'
      const data = Buffer.alloc(width * 12, Buffer.from([value, 1, 2, 255]))
      writeFileSync(join(root, file), encodePng({ width, height: 3, data }))
      return file
    })
  }
  const plan = join(root, 'plan.json')
  writeFileSync(plan, JSON.stringify({ cases }))
  const folder = writeDirections(plan, join(root, 'blind')).public
  const task = '과제 </script><img src=x> & 새 장비 선택'
  const out = join(root, '결과')
  const result = make(folder, task, out)
  const set = JSON.parse(read(result.manifest))
  const answer = {
    setId: result.setId, responseId: '1'.repeat(32), role: 'synthetic', choice: 'tie', reason: '같음',
    observations: Object.fromEntries(['A', 'B', 'C'].map(key => [key,
      { 'dark-gray': { first: '인물', action: '장비', status: 'clear', issue: '' },
        phone: { first: '인물', action: '장비', status: 'blocked', issue: 'phone 하단' } }])),
  }
  return { root, out, folder, task, set, result, answer }
}

test('feedback uses public labels, escapes task, and binds image and task revisions', t => {
  const { root, out, folder, task, result, set, answer } = fixture(t)
  const html = read(result.page)
  assert.match(html, /&lt;\/script&gt;&lt;img src=x&gt; &amp;/)
  assert.doesNotMatch(html + read(result.manifest), /original-secret|mapping.json|inputIndex|dm feedback-/)
  const images = [...html.matchAll(/src="data:image\/png;base64,([^"]+)"/g)]
  assert.equal(images.length, 6)
  for (const [index, match] of images.entries()) {
    const filename = ['dark-gray', 'phone'][index % 2] + '-' + 'ABC'[Math.floor(index / 2)] + '.png'
    assert.deepEqual(Buffer.from(match[1], 'base64'), readFileSync(join(folder, filename)))
  }
  assert.throws(() => make(folder, task, out), { code: 'EEXIST' })
  assert.throws(() => make(folder, ' ', out))
  assert.throws(() => make(folder, 'x'.repeat(501), out))
  const next = run('make', folder, '--task', task + ' 변경', '--out', join(root, 'next'))
  assert.equal(next.status, 0, next.stderr)
  assert.notEqual(JSON.parse(next.stdout).setId, result.setId)
  const repeat = make(folder, task, join(root, 'repeat'))
  assert.throws(() => collect(JSON.parse(read(repeat.manifest)), [answer]), /another task/)
  assert.throws(() => collect({ ...set, task: 'changed' }, [answer]), /another task/)
  set.cases[0].images.reverse()
  assert.throws(() => collect(set, [answer]), /another task/)
})

test('reject incomplete direction inputs before writing', t => {
  const { folder, task, out } = fixture(t)
  renameSync(join(folder, 'phone-B.png'), join(folder, 'phone-D.png'))
  assert.throws(() => make(folder, task, out + '2'), /Missing/)
})

test('role-specific evidence stays separate and duplicate or malformed responses fail closed', t => {
  const { set, answer } = fixture(t)
  const expert = { ...answer, role: 'expert', choice: 'none', responseId: 'a'.repeat(32) }
  const user = { ...answer, role: 'user', choice: 'C', responseId: 'b'.repeat(32) }
  const { groups } = collect(set, [answer, expert, user])
  assert.equal(groups.expert.counts.none, 1)
  assert.equal(groups.synthetic.counts.tie, 1)
  assert.equal(groups.user.counts.C, 1)
  assert.equal(groups.user.counts.tie, 0)
  assert.deepEqual(groups.user.responses, [user])
  assert.throws(() => collect(set, [answer, { ...user, responseId: answer.responseId }]), /Duplicate/)
  const { A, B, C } = answer.observations
  for (const change of [
    { role: '__proto__' }, { role: ['user'] }, { responseId: '123' }, { setId: 'other' },
    { choice: 'D' }, { reason: '   ' }, { reason: 'x'.repeat(501) }, { extra: true },
    { observations: { A, B } }, { observations: { A, B, C, D: C } },
    { observations: { A: { phone: A.phone }, B, C } },
    { observations: { A: { ...A, phone: { ...A.phone, status: 'unknown' } }, B, C } },
    { observations: { A: { ...A, phone: { ...A.phone, issue: ' ' } }, B, C } },
  ]) assert.throws(() => collect(set, [{ ...answer, ...change }]))
  assert.throws(() => collect(set, []))
})

test('CLI refuses duplicate IDs and JSON keys without printing partial results', t => {
  const { root, result, answer } = fixture(t)
  const file = join(root, '응답.json')
  writeFileSync(file, JSON.stringify(answer))
  const good = run('collect', result.manifest, file)
  assert.equal(good.status, 0, good.stderr)
  assert.deepEqual(JSON.parse(good.stdout).groups.synthetic.responses, [answer])
  const repeated = run('collect', result.manifest, file, file)
  assert.equal(repeated.status, 1)
  assert.equal(repeated.stdout, '')
  writeFileSync(file, JSON.stringify(answer).replace('"role":', '"role":"expert","role":'))
  const duplicate = run('collect', result.manifest, file)
  assert.equal(duplicate.status, 1)
  assert.equal(duplicate.stdout, '')
  writeFileSync(file, '{"private":"PII_LEAK",incomplete}')
  const broken = run('collect', result.manifest, file)
  assert.equal(broken.status, 1)
  assert.doesNotMatch(broken.stdout + broken.stderr, /PII_LEAK/)
})
