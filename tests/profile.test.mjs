import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { inspect as describe } from 'node:util'
import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { profileSummary, resolveProfile } from '../scripts/project/profile.mjs'
import { inspect } from '../scripts/project/inspect.mjs'

const cli = fileURLToPath(new URL('../scripts/project/profile.mjs', import.meta.url))
const options = { project: 'atlas', scope: 'checkout', revision: 3 }
const base = {
  id: 'a', revision: 1, scope: '*', kind: 'preference', key: 'copy',
  status: 'approved', source: '디자인 회의 1', value: '설명을 절제한다',
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'dm profile 프로젝트 '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'design-master.json')
  const save = (entries, header = {}) => writeFileSync(path, JSON.stringify({
    version: 1, project: 'atlas', revision: 3, entries, ...header,
  }))
  const run = (...args) => spawnSync(process.execPath, [cli, root, ...args], { encoding: 'utf8' })
  return { root, path, save, run }
}

test('documented profile resolves the intended screens while project discovery remains private', (t) => {
  const { root, path } = fixture(t)
  const doc = readFileSync(new URL('../docs/PROFILE.md', import.meta.url), 'utf8')
  writeFileSync(path, doc.split('```json')[1].split('```')[0])
  const report = inspect(root)
  assert.deepEqual(report.designProfile, { status: 'valid', revision: 3, entries: 5 })
  assert.doesNotMatch(JSON.stringify(report), /action\.primary|atlas|copy-2|결제 화면 사용자 확인/)
  for (const scope of ['checkout', 'checkout.done', '*']) {
    const { selected } = resolveProfile(root, { ...options, scope })
    assert.deepEqual(selected.map(row => row.id), ['tone-2', scope === 'checkout' ? 'copy-2' : 'copy-1'])
  }
})

test('scope overrides are local, explicit and read-only across sessions', (t) => {
  const { root, path, save, run } = fixture(t)
  assert.deepEqual(profileSummary(root), { status: 'missing' })
  const screen = { ...base, id: 'b', scope: 'checkout', value: '결제에 필요한 정보 유지' }
  const grid = { ...base, id: 'c', kind: 'baseline', key: 'grid', value: '2열' }
  save([screen, grid, base, { ...screen, id: 'd', status: 'proposed', value: 'private' },
    { ...grid, id: 'e', status: 'retired', value: 'private' },
    { ...base, id: 'f', scope: 'checkout.done', value: 'private' }])
  const before = readFileSync(path)
  assert.deepEqual(profileSummary(root), { status: 'valid', revision: 3, entries: 6 })
  const expected = resolveProfile(root, options)
  assert.deepEqual(expected.selected, [screen, grid])
  for (const scope of ['*', 'cart']) {
    assert.deepEqual(resolveProfile(root, { ...options, scope }).selected, [base, grid])
  }
  const child = join(root, 'child')
  mkdirSync(child)
  assert.deepEqual(profileSummary(child), { status: 'missing' })
  const result = run('--scope', 'checkout', '--project', 'atlas', '--revision', '3')
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), expected)
  assert.doesNotMatch(result.stdout, /private/)
  assert.deepEqual(readFileSync(path), before)
  assert.equal(readdirSync(root).length, 2)
})

test('conflicting approvals require explicit replacement, never last-write-wins', (t) => {
  const { root, save, run } = fixture(t)
  const one = { ...base, id: 'one', scope: 'checkout' }
  const two = { ...one, id: 'two', revision: 2, value: '새 설명' }
  const other = { ...base, id: 'grid', key: 'grid', kind: 'baseline' }
  const args = ['--scope', 'checkout', '--project', 'atlas']
  save([base, two, other, one])
  const conflict = run(...args)
  assert.equal(conflict.status, 1)
  assert.deepEqual(JSON.parse(conflict.stdout), {
    ...options, selected: [other], conflicts: [{ key: 'copy', ids: ['one', 'two'] }],
  })
  save([one, { ...base, kind: 'baseline' }])
  assert.deepEqual(resolveProfile(root, options).conflicts, [{ key: 'copy', ids: ['a', 'one'] }])
  const latest = { ...one, id: 'merged', revision: 3, value: '합의안', supersedes: ['one', 'two'] }
  save([latest, two, base, one])
  assert.deepEqual(resolveProfile(root, options).selected, [latest])
  save([one, base, two, { ...latest, status: 'retired' }])
  assert.deepEqual(resolveProfile(root, options).selected, [base])
})

test('invalid plans cannot bypass approval, target unrelated keys or leak through discovery', (t) => {
  const { root, save, path } = fixture(t)
  for (const override of [{ version: 2 }, { revision: 0 }, { project: 'a/b' }, { debug: true }, { entries: {} }]) {
    save([base], override)
    assert.deepEqual(profileSummary(root), { status: 'invalid' })
  }
  const next = { ...base, id: 'b', revision: 2, supersedes: ['a'] }
  for (const override of [
    { id: 'a' }, { revision: 4 }, { revision: 1 }, { scope: 'cart' }, { key: 'grid' }, { kind: 'baseline' },
    { id: 'a b' }, { source: '' }, { value: '\n' }, { unknown: 'private' }, { status: 'proposed' },
    { supersedes: [] }, { supersedes: ['b'] }, { supersedes: ['a', 'a'] }, { supersedes: 'a' },
  ]) {
    save([base, { ...next, ...override }])
    assert.deepEqual(profileSummary(root), { status: 'invalid' })
    assert.throws(() => resolveProfile(root, options))
  }
  for (const contents of ['{"project":"private", "project":"atlas"}', Buffer.alloc(131073), Buffer.from([255])]) {
    writeFileSync(path, contents)
    assert.deepEqual(profileSummary(root), { status: 'invalid' })
  }
})

test('CLI and imported API reject stale or ambiguous identity and redact parse excerpts', (t) => {
  const { root, save, run, path } = fixture(t)
  save([{ ...base, value: 'private' }])
  const args = ['--scope', 'checkout', '--project', 'atlas']
  for (const invalid of [
    ['--scope', 'checkout'], ['--project', 'atlas'], ['--scope', '*', '--project', 'other'],
    [...args, '--revision', '2'], [...args, '--scope', '*'], [...args, '--project', 'other'],
  ]) {
    const result = run(...invalid)
    assert.equal(result.status, 2)
    assert.equal(result.stdout, '')
    assert.doesNotMatch(result.stderr, /private/)
  }
  writeFileSync(path, '{"private":bad}')
  assert.throws(() => resolveProfile(root, options), e => !describe(e).includes('private'))
  const malformed = run(...args)
  assert.equal(malformed.status, 2)
  assert.doesNotMatch(malformed.stderr, /private/)
})

test('linked profile cannot import another project’s records', (t) => {
  const source = fixture(t)
  source.save([base])
  const { root, path } = fixture(t)
  try {
    linkSync(source.path, path)
  } catch (error) {
    if (['EACCES', 'EPERM', 'ENOTSUP'].includes(error.code)) return t.skip(error.code)
    throw error
  }
  assert.deepEqual(profileSummary(root), { status: 'invalid' })
  assert.throws(() => resolveProfile(root, options), /unlinked/)
})
