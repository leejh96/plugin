import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, symlinkSync, truncateSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkBaseline, recordBaseline } from '../scripts/project/baseline.mjs'

const script = fileURLToPath(new URL('../scripts/project/baseline.mjs', import.meta.url))
const plan = { preserve: ['공통/tokens.css', 'approved.png'], review: ['screen.js'] }

function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), 'dm baseline '))
  const root = join(base, 'app')
  mkdirSync(root)
  mkdirSync(join(root, '공통'))
  const manifest = join(base, 'plan.json')
  const lock = join(base, 'v1.lock')
  const write = (name, data) => writeFileSync(join(root, name), data)
  const setPlan = value => writeFileSync(manifest, '\uFEFF' + JSON.stringify(value))
  const record = () => recordBaseline(root, manifest, lock)
  const check = () => checkBaseline(root, lock)
  t.after(() => {
    for (const path of [manifest, lock, ...[...plan.preserve, ...plan.review, 'extra'].map(name => join(root, name))])
      if (existsSync(path)) unlinkSync(path)
    rmdirSync(join(root, '공통'))
    rmdirSync(root)
    rmdirSync(base)
  })
  setPlan(plan)
  write('공통/tokens.css', 'PRIVATE_CONTENT')
  write('approved.png', Buffer.alloc(65537, 4))
  write('screen.js', '')
  return { root, manifest, lock, write, setPlan, record, check }
}

test('baseline compares exact bytes across chunks, ignores unlisted files and preserves the first lock', t => {
  const { root, lock, record, check, write } = fixture(t)
  assert.deepEqual(record(), { status: 'recorded', count: 3 })
  const bytes = readFileSync(lock, 'utf8')
  assert.ok(!bytes.includes('PRIVATE_CONTENT') && !bytes.includes(root))
  const { files } = JSON.parse(bytes)
  for (const row of files)
    assert.equal(row.sha256, createHash('sha256').update(readFileSync(join(root, row.path))).digest('hex'))
  write('extra', 'ignore')
  assert.deepEqual(check(), { status: 'unchanged', count: 3, changes: [] })
  write('screen.js', 'edited')
  assert.equal(check().status, 'review')
  unlinkSync(join(root, '공통/tokens.css'))
  const png = Buffer.alloc(65537, 4)
  png[65536]++
  write('approved.png', png)
  assert.deepEqual(check(), { status: 'blocked', count: 3, changes: [
    { policy: 'preserve', path: '공통/tokens.css', reason: 'missing' },
    { policy: 'preserve', path: 'approved.png', reason: 'changed' },
    { policy: 'review', path: 'screen.js', reason: 'changed' },
  ] })
  write('공통/tokens.css', 'new')
  assert.throws(record, { code: 'EEXIST' })
  assert.equal(readFileSync(lock, 'utf8'), bytes)
})

test('empty, duplicate, unsafe, missing and oversized inputs never create a lock', t => {
  const { root, lock, manifest, setPlan, record } = fixture(t)
  for (const value of [null, 1, [], {}, { review: [] }, { preserve: 'file' }, { preserve: [null] },
    { ...plan, unexpected: true }, { review: Array(65).fill('x') }, { ...plan, review: ['공통/tokens.css'] },
    { ...plan, review: ['공통'.normalize('NFD') + '/TOKENS.CSS'] }]) {
    setPlan(value)
    assert.throws(record)
  }
  for (const path of ['.', '..', './screen.js', '../plan.json', 'a/../screen.js', '/file', 'C:/x', 'a\\b',
    'a:b', 'NUL.txt', 'a//b', 'a/.', 'a/', 'x.', 'line\nbreak', 'x'.repeat(513), '']) {
    setPlan({ preserve: [path] })
    assert.throws(record, /project-relative/)
  }
  setPlan({ preserve: ['공통'] })
  assert.throws(record, /regular/)
  setPlan({ review: ['missing'] })
  assert.throws(record, /Missing/)
  writeFileSync(manifest, '{"review":[],"review":["screen.js"]}')
  assert.throws(record, /duplicate/)
  setPlan(plan)
  truncateSync(join(root, 'approved.png'), 64 * 1024 * 1024 + 1)
  assert.throws(record, /byte limit/)
  assert.equal(existsSync(lock), false)
})

test('baseline rejects linked directories and hard-linked files before reading', t => {
  const { root, manifest, lock, record, setPlan } = fixture(t)
  const dir = join(root, 'alias')
  const link = join(root, 'ref')
  try {
    symlinkSync(join(root, '공통'), dir, process.platform === 'win32' ? 'junction' : 'dir')
    linkSync(manifest, link)
  } catch (error) {
    if (existsSync(dir)) unlinkSync(dir)
    if (['EPERM', 'ENOSYS', 'ENOTSUP', 'EACCES'].includes(error.code)) return t.skip(error.code)
    throw error
  }
  try {
    assert.throws(record, /regular/)
    unlinkSync(link)
    setPlan({ preserve: ['alias/tokens.css'] })
    assert.throws(record, /Linked/)
    linkSync(join(root, 'screen.js'), link)
    setPlan({ review: ['ref'] })
    assert.throws(record, /unlinked/)
    assert.equal(existsSync(lock), false)
  } finally {
    if (existsSync(link)) unlinkSync(link)
    unlinkSync(dir)
  }
})

test('CLI separates review and blocked, rejects a shortened lock and hides input on parse errors', t => {
  const { root, manifest, lock, write } = fixture(t)
  function run(code, ...args) {
    const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
    assert.equal(result.status, code, result.stdout + result.stderr)
    assert.equal(result.stderr, '')
    assert.doesNotMatch(result.stdout, /PRIVATE_CONTENT/)
    return JSON.parse(result.stdout)
  }
  assert.equal(run(0, 'record', root, manifest, lock).status, 'recorded')
  assert.equal(run(0, 'check', root, lock).status, 'unchanged')
  unlinkSync(join(root, 'screen.js'))
  assert.equal(run(3, 'check', root, lock).changes[0].reason, 'missing')
  write('approved.png', '')
  assert.equal(run(1, 'check', root, lock).status, 'blocked')
  const data = JSON.parse(readFileSync(lock))
  data.files = data.files.slice(0, 1)
  writeFileSync(lock, JSON.stringify(data))
  assert.match(run(2, 'check', root, lock).error, /incomplete/)
  writeFileSync(lock, 'PRIVATE_CONTENT')
  assert.ok(run(2, 'check', root, lock).error)
  assert.ok(run(2, 'check', root, lock, 'extra').error)
})
