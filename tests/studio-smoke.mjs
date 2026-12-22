import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { inspect } from '../integrations/playwright/index.mjs'
import { prepareStudio, runStudio } from '../scripts/analysis/studio.mjs'
import { compareFrames, figmaFrame } from '../scripts/analysis/parity.mjs'

const env = await inspect(process.env.DESIGN_MASTER_HOME || join(homedir(), '.design-master'))
if (!env.installed) throw Error('Playwright installation required')
const pw = createRequire(import.meta.url)(join(env.root, 'node_modules/playwright'))
const root = mkdtempSync(join(tmpdir(), 'dm-studio-'))
const read = (dir, name) => JSON.parse(readFileSync(join(root, dir, name + '.json')))
let hits = 0, state = 'normal'
async function listen(handler) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server
}
const other = await listen((req, res) => { hits++; res.writeHead(204).end() })
const server = await listen((req, res) => {
  if (req.url === '/bad.png') return res.writeHead(200, { 'Content-Type': 'image/png' }).end('broken')
  if (req.url === '/other') return res.writeHead(200, { 'Content-Type': 'text/html' })
    .end('<script>history.replaceState(null,"","/")</script><button id="private">other</button>')
  if (state === 'restore') return res.writeHead(200, { 'Content-Type': 'text/html' })
    .end('<script>onload=()=>location.replace("/other")</script>')
  if (req.url === '/style') {
    if (state === 'redirect') return res.writeHead(302, { Location: 'http://127.0.0.1:' + other.address().port }).end()
    return res.writeHead(200, { 'Content-Type': 'text/css' }).end(
      'button{position:absolute;left:24px;top:96px;width:100px;height:48px;box-sizing:border-box;' +
      'border-radius:8px;background:white;font-family:private;color:' + (state === 'wrong' ? 'red' : 'black') + '}' +
      (state === 'gradient' ? 'button{background:linear-gradient(red,blue)}' : ''))
  }
  const content = state === 'missing' ? '' : '<button id="private">private</button>'
  const script = state === 'history' ? '<script>history.replaceState(null, "", "/other")</script>'
    : state === 'placeholder' ? '<img width="32" height="32"><img style="opacity:0" src="/bad.png" width="32" height="32">' +
      '<script>history.replaceState(null,"","/loading");history.replaceState(null,"","/")</script>'
    : state === 'broken' ? '<img src="/bad.png" width="64" height="64">'
    : state === 'scale' ? '<script>Object.defineProperty(window,"devicePixelRatio",{value:1.25})</script>'
    : state === 'locale' ? '<script>Object.defineProperty(navigator,"language",{value:"private"})</script>' : ''
  res.writeHead(200, { 'Content-Type': 'text/html' }).end(
    '<!doctype html><link rel=stylesheet href=/style><h1>private</h1>' + content + script)
})
try {
  const url = 'http://127.0.0.1:' + server.address().port
  const browser = process.argv[2] || 'chrome'
  const sample = { browser, size: '375x740', id: 'phone', touch: true, motion: 'reduce', scale: 1.2,
    targets: [{ id: 'cta', selector: '#private' }] }
  const run = async (label, reference, compare) => {
    state = label
    const ready = label === 'restore' ? '#private' : undefined
    const jobs = prepareStudio(url, { version: 1, cases: [{ ...sample, compare, ready }] }, reference)
    return runStudio(pw, jobs, join(root, label))
  }
  console.log(root)
  assert.equal((await run('normal')).status, 'captured')
  const ref = read('normal', 'frames')
  // A synthetic exported rectangle with an independent canvas origin.
  const selected = {
    id: '1:0', type: 'FRAME', absoluteBoundingBox: { x: 500, y: -100, width: 375, height: 740 },
    children: [{ id: '1:1', type: 'RECTANGLE', cornerRadius: 8,
      absoluteBoundingBox: { x: 524, y: -4, width: 100, height: 48 },
      fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 } }] }],
  }
  const checkDesign = () => compareFrames(figmaFrame(selected, [{ id: 'cta', nodeId: '1:1' }]), read('normal', 'phone').frame)
  assert.equal(checkDesign().status, 'passed')
  selected.children[0].cornerRadius = 16
  assert.deepEqual(checkDesign().differences.map(d => d.field), ['radius'])
  const system = read('normal', 'system')
  assert.ok(system.tokens.some(t => t.category === 'fontKey' && t.value === ref.frames[0].frame.elements[0].fontFamily))
  assert.equal(read('normal', 'patterns').screens, 1)
  assert.doesNotMatch(JSON.stringify(read('normal', 'phone')), /private/)
  assert.equal((await run('same', ref)).cases[0].parity.status, 'passed')
  assert.equal((await run('placeholder')).status, 'captured')
  const drift = await run('wrong', ref)
  assert.equal(drift.status, 'failed')
  assert.deepEqual(drift.cases[0].parity.differences.map(d => d.field), ['color'])
  const focused = async (dir, label, reference) => {
    state = label
    const jobs = prepareStudio(url, { version: 1, mode: 'targets', cases: [sample] }, reference)
    return runStudio(pw, jobs, join(root, dir))
  }
  assert.equal((await focused('baseline', 'normal')).status, 'captured')
  assert.deepEqual(read('baseline', 'frames'), ref)
  assert.deepEqual(Object.keys(read('baseline', 'phone')), ['frame'])
  for (const file of ['system.json', 'patterns.json']) assert.ok(!existsSync(join(root, 'baseline', file)))
  assert.doesNotMatch(readFileSync(join(root, 'baseline', 'index.html'), 'utf8'), /system\.json|patterns\.json/)
  assert.deepEqual((await focused('focused', 'wrong', ref)).cases[0].parity, drift.cases[0].parity)
  assert.equal((await focused('failed', 'broken', ref)).status, 'unverified')
  const hidden = await run('missing', ref, { exceptions: [
    { id: 'cta', field: 'missing', reason: 'retired', approved: false },
  ] })
  assert.equal(hidden.status, 'captured')
  assert.equal(hidden.cases[0].parity.exceptions.length, 1)
  for (const label of ['gradient','redirect','locale','history','scale','restore','broken']) {
    const output = await run(label)
    assert.equal(output.status, 'unverified', label)
    if (label === 'restore') assert.equal(output.cases[0].stage, 'location')
    if (label === 'broken') assert.equal(output.cases[0].incompleteImages, 1)
    if (label === 'scale') assert.deepEqual(output.cases[0].environmentMismatch, ['scale'])
    assert.doesNotMatch(JSON.stringify(output), /private/)
    assert.ok(!existsSync(join(root, label, 'frames.json')))
  }
  assert.equal(hits, 0)
  const html = readFileSync(join(root, 'wrong', 'index.html'), 'utf8')
  assert.match(html, /cta \/ color/)
  assert.doesNotMatch(html, /private|<script>/)
  console.log(browser, 'studio observations, parity and evidence safeguards OK')
} finally {
  server.close()
  other.close()
}
