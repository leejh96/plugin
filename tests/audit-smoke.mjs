import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { launch } from '../integrations/playwright/index.mjs'
import { prepare, replay } from '../scripts/analysis/replay.mjs'

const recipe = await launch(process.env.DESIGN_MASTER_HOME || join(homedir(), '.design-master'))
const output = await mkdtemp(join(tmpdir(), 'dm-audit-'))
let sent = 0
const server = createServer((req, res) => {
  if (req.url === '/submit') sent++
  res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<!doctype html><style>
  body {background:white} section {display:flex;gap:12px}
  button{background:white;color:black;font:16px Arial;height:44px;width:90px;border:1px solid;border-radius:6px}
  ${req.url === '/bad' ? 'section button+button {color:#bbb;height:32px;margin-left:2px;font:12px serif;border-radius:4px}' : ''}
  p {background:linear-gradient(red,white)}
  </style><section><button aria-pressed="false" onclick="fetch('/submit')">a</button>
  <button aria-pressed="false">b</button></section>
  <button id="reference">c</button><input type=checkbox checked><p>text</p>
  <div style="display:contents;background:black;color:white"><span id="ink">text</span></div>
  <div id="tiny" style="font-size:0;height:20px">text</div>
  <div id="stroke" style="-webkit-text-stroke:10px white">text</div>
  <div id="hidden" style="content-visibility:hidden;height:20px">text</div>
  <label><input style="opacity:0" type=radio checked>choice</label>
  <div style="width:80px;overflow:hidden"><div id="cut" style="width:300px;text-align:right">text</div></div>
  <div style="clip-path:inset(50%)"><span id="clip">text</span></div>
  <div id="mask" style="mask-image:linear-gradient(transparent,transparent)">text</div>
  <svg height="30"><text y="20" fill="white">text</text></svg>
  <div style="display:flex;flex-direction:row-reverse"><b>x</b><b>y</b></div>`)
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const url = 'http://127.0.0.1:' + server.address().port
  const group = { selector: 'section button', count: 2, reference: '#reference',
    match: ['fontFamily','borderTopLeftRadius','height'], state: { pressed: false }, minFont: 16,
    minHeight: 44, minWidth: 80, axis: 'row', gap: 12, align: 'center', hit: true, inside: true, fit: true, minContrast: 4.5 }
  const first = { id: 'first', size: '360x480', steps: [{ audit: group },
    { audit: { selector: 'input[type=checkbox]', count: 1, state: { checked: true } } }, { key: 'Tab' }, { key: 'Enter' },
    { audit: { selector: 'section button:first-child', count: 1, state: { focused: true } } }] }
  const unknown = { id: 'unknown', size: '360x480', steps: [
    { audit: { selector: 'p', count: 1, minContrast: 3 } }, { audit: { selector: 'input[type=checkbox]', count: 1, state: { expanded: false } } },
    { audit: { ...group, reference: 'section button:first-child' } },
    { audit: { ...group, count: 3 } },
  ] }
  const run = (app, ...cases) => replay(recipe, prepare(url + '/' + app, { version: 1, cases }, true), join(output, app))
  const report = async (app, id) => JSON.parse(await readFile(join(output, app, id, 'capture.json'))).measurements
  const bad = await run('bad', first, unknown)
  assert.deepEqual(bad.cases.map(c => c.status), ['failed', 'pending'])
  assert.deepEqual(bad.cases[0].missing, [5])
  assert.equal(sent, 0)
  const [fault] = await report('bad', 'first')
  assert.deepEqual(fault.failures.map(f => f.rule).sort(), [
    'align','borderTopLeftRadius','fontFamily','gap','height','minContrast','minFont','minHeight',
  ])
  assert.doesNotMatch(JSON.stringify(fault), /reference|section|Arial|serif/)
  assert.equal((await run('ok', first)).status, 'matched')
  assert.equal(sent, 1)
  assert.deepEqual((await run('edge', unknown)).cases[0].failed, [1,2,3,4])
  const edges = await report('edge', 'unknown')
  assert.deepEqual(edges.map(m => m.error ?? m.failures[0].rule), ['contrastUnknown','expanded','reference','count'])
  const paint = { ...unknown, steps: [
    ...['#ink', '#tiny', '#stroke', '#hidden', 'svg text', '#cut', '#clip', '#mask'].map(selector => ({ audit: { selector, count: 1, minContrast: 4.5 } })),
    { audit: { selector: 'b', count: 2, axis: 'row', align: 'center' } },
    { audit: { selector: 'label', count: 1, state: { checked: true } } },
    { audit: { selector: 'label', count: 1, state: { checked: false } } },
  ] }
  assert.deepEqual((await run('paint', paint)).cases[0].failed, [1,2,3,4,5,6,7,8,9,11])
  const ink = await report('paint', 'unknown')
  assert.equal(ink[0].failures[0].rule, 'minContrast')
  assert.equal(ink[8].failures[0].rule, 'order')
  console.log('Component checks, reference drift, missing evidence and interaction guard passed', output)
} finally {
  server.close()
}
