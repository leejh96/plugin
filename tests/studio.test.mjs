import assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { prepareStudio, runStudio } from '../scripts/analysis/studio.mjs'

const url = 'http://127.0.0.1:5000/app'
const row = { id: 'phone', browser: 'edge', size: '390x844', targets: [{ id: 'main', selector: '#private' }] }
const spec = (...cases) => ({ version: 1, cases })
const job = (overrides = {}) => prepareStudio(url, spec({ ...row, ...overrides }))[0]

test('studio validates all cases and restricts origin, profile, selectors and output names', () => {
  for (const id of ['nul','../out','summary','patterns','system','frames']) assert.throws(() => job({ id }))
  for (const invalid of [
    { path: '//example.org' }, { path: '/\\bad' }, { path: '//127.0.0.1:5001/path' },
    { path: '//name@127.0.0.1:5000/' }, { browser: 'safari' }, { scale: NaN }, { size: undefined },
    { ready: '' }, { targets: [] }, { targets: [row.targets[0], row.targets[0]] }, { scheme: 'any' },
    { size: '4000x2000', scale: 3 }, { locale: 'XX_YY' }, { locale: '123' }, { touch: 1 },
    { compare: { tolerance: { color: -1 } } }, { targets: undefined, compare: {} }, { unknown: 1 },
  ]) assert.throws(() => job(invalid))
  for (const invalid of [spec(), spec(row,row), { ...spec(row), version: 2 }, spec(row, null)])
    assert.throws(() => prepareStudio(url, invalid))
  assert.throws(() => prepareStudio('https://example.org', spec(row)))
})

test('targets mode requires explicit targets and keeps full reference identities', () => {
  const use = (...rows) => prepareStudio(url, { ...spec(...rows), mode: 'targets' })
  assert.equal(use(row)[0].key, job().key)
  assert.equal(job().mode, 'full')
  assert.throws(() => use(row, { ...row, id: 'other', targets: undefined }))
  for (const mode of ['none', null, true]) assert.throws(() => prepareStudio(url, { ...spec(row), mode }))
})

test('reference binds path, target and environment but can move between local ports', () => {
  const frame = { width: 390, height: 844, elements: [{ id: 'main', x: 0, y: 0, width: 120, height: 48 }] }
  const reference = { version: 1, frames: [{ id: row.id, key: job().key, frame }] }
  const use = (base, change) => prepareStudio(base, spec({ ...row, ...change }), reference)
  assert.deepEqual(use('http://localhost:5555/app')[0].reference, frame)
  for (const base of [url + '?other', url + '#other', url + '/other']) assert.throws(() => use(base))
  for (const change of [{ touch: true }, { motion: 'reduce' }, { browser: 'chrome' }, { size: '360x740' },
    { locale: 'en-US' }, { targets: [{ id: 'main', selector: 'p' }] }]) assert.throws(() => use(url, change))
  assert.deepEqual(use(url, { targets: [{ selector: '#private', id: 'main' }] })[0].reference, frame)
  frame.elements[0].color = null
  assert.throws(() => use(url))
})

test('unavailable installed browser is explicit, cannot become a reference or overwrite prior evidence', async t => {
  const temp = mkdtempSync(join(tmpdir(), 'dm-studio-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const folder = join(temp, 'out')
  const pw = { chromium: { async launch() { throw Error('private') } } }
  const result = await runStudio(pw, [job()], folder)
  assert.equal(result.status, 'unverified')
  assert.equal(result.cases[0].stage, 'launch')
  assert.doesNotMatch(readFileSync(join(folder, 'summary.json'), 'utf8'), /private|127\.0/)
  assert.ok(!existsSync(join(folder, 'frames.json')))
  await assert.rejects(runStudio(pw, [job()], folder), { code: 'EEXIST' })
})
