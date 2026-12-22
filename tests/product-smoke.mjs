// Cross-check actual captured pixels, CSS geometry, keyboard flow and server-side outcomes.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { launch } from '../integrations/playwright/index.mjs'
import { prepare, replay } from '../scripts/analysis/replay.mjs'
import { capture, plan } from '../scripts/capture.mjs'
import { readPng } from '../scripts/analysis/compare.mjs'
import { checkRegions } from '../scripts/analysis/regions.mjs'

const recipe = await launch(process.env.DESIGN_MASTER_HOME || join(homedir(), '.design-master'))
const output = await mkdtemp(join(process.argv[2] || tmpdir(), 'dm-product-'))
console.log(output)

// No application or business policy is shipped. A synthetic record exercises one failed save and one retry.
function documentFor(fixed, concise = false) {
  return `<!doctype html><html lang="ko"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <style>
      *{box-sizing:border-box}body{margin:0;background:#f2f5fa;color:#172841;font:16px/24px sans-serif}
      main{margin:24px auto;padding:20px;width:min(100%,480px);background:white}
      h1{font-size:20px;margin:0}p{margin:16px 0}output{display:block;min-height:48px}
      footer:not([hidden]){display:flex;gap:12px;align-items:center}
      button{font:inherit;width:100px;height:44px;border:0;border-radius:6px;background:#e8eef5;color:inherit}
      #save{background:#174789;color:white;transform:translate(${fixed ? 0 : -2}px,${fixed ? 0 : 2}px)}
      #save:disabled{background:#34465a}button:focus-visible{outline:2px solid #ac4000;outline-offset:2px}
      @media(max-width:359px){footer{flex-direction:column;align-items:stretch}button{width:100%}
        #save{transform:translateY(${fixed ? 0 : -2}px)}}
    </style>
    <main><h1>과제 제출</h1><p>기상 관측 일지 · 2회차</p>
    ${concise ? '' : '<form id="tip">아래 <b>제출</b> 버튼을 눌러 제출하세요.<input type="hidden" name="closest"></form>'}
    <output id="state" aria-live="polite">제출 전</output>
    <footer><button id="cancel">취소</button><button id="save">제출</button></footer></main>
    <script>
      const submit = document.querySelector('#save')
      const state = document.querySelector('#state')
      const cancel = document.querySelector('#cancel')
      function finish(message) {
        state.textContent=message
        document.querySelector('footer').hidden=true
        state.tabIndex=-1
        state.focus()
      }
      cancel.onclick = () => finish('제출 취소')
      submit.onclick = async () => {
        submit.disabled = cancel.disabled = true
        state.textContent='전송 중'
        let response
        try {
          response = await fetch('/submit',{method:'POST'})
        } catch {
          finish('접수 여부 미확인')
          return
        }
        if (response.ok) {
          finish('접수 완료')
        } else {
          state.textContent='전송 실패'
          cancel.disabled=false
          submit.textContent='재시도'
          submit.disabled=false
          submit.focus()
        }
      }
    </script></html>`
}

let requests = 0, accepted = 0
const server = createServer((req, res) => {
  if (req.url === '/submit' && req.method === 'POST') {
    if (++requests === 2) accepted++
    return res.writeHead(requests === 2 ? 201 : 409).end()
  }
  if (req.url === '/transparent')
    return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<p style="opacity:0">hidden</p>')
  if (req.url === '/gradient')
    return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<p style="background-clip:text">text</p>')
  if (req.url === '/selected')
    return res.writeHead(200, { 'Content-Type': 'text/html' }).end(
      '<p>selected</p><script>getSelection().selectAllChildren(document.querySelector("p"))</script>',
    )
  if (req.url === '/effect')
    return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<p>Tip <b style="text-shadow:2px 2px black">hint</b></p>')
  if (req.url === '/before' || req.url === '/after' || req.url === '/concise')
    return res.writeHead(200, { 'Content-Type': 'text/html;charset=utf-8' }).end(documentFor(req.url !== '/before', req.url === '/concise'))
  res.writeHead(204).end()
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const url = 'http://127.0.0.1:' + server.address().port
  for (const path of ['effect', 'gradient', 'selected']) {
    const job = plan(url + '/' + path, '360x480', [{ copy: { name: 'tip', selector: 'p' } }])
    await assert.rejects(capture(recipe, job, join(output, path)), path === 'selected' ? /selected-text/ : /text-effect/)
  }
  const interrupted = join(output, 'interrupted')
  const cases = ['first', 'next'].map(id => ({ id, size: '360x480', steps: [
    { measure: { selector: 'p', expect: { visible: true } } },
    { key: 'Tab' }, { copy: { name: 'masked', selector: 'p' } },
  ] }))
  const checks = prepare(url + '/effect', { version: 1, cases }, true)
  await assert.rejects(replay(recipe, checks, interrupted), /first, step 3 \(copy\)/)
  const summary = JSON.parse(await readFile(join(interrupted, 'summary.json'), 'utf8'))
  assert.deepEqual(summary.cases[0].interruptedAt, { step: 3, action: 'copy' })
  assert.equal(summary.cases[1].status, 'pending')
  const hidden = plan(url + '/transparent', '360x480', [
    { copy: { name: 'tip', selector: 'p' } },
    { measure: { selector: 'p', expect: { visible: true } } },
  ])
  await assert.rejects(capture(recipe, hidden, join(output, 'hidden')), /preview at steps 1 \/ DOM measurement failed at steps 2 /)
  const cancel = plan(url + '/concise', '360x480', [
    { key: 'Tab' }, { key: 'Enter' }, { expect: '제출 취소' },
    { measure: { selector: '#state', expect: { focused: true } } },
    { measure: { selector: '#save', expect: { visible: false } } },
  ])
  await capture(recipe, cancel, join(output, 'cancel'))
  assert.deepEqual([requests, accepted], [0, 0])
  for (const width of [359, 360, 1280]) {
    requests = accepted = 0
    const narrow = width < 360
    const size = width + 'x480'
    const before = join(output, size + '-before'), after = join(output, size + '-after')
    const position = narrow ? { gapY: 12, leftDelta: 0 } : { gapX: 12, centerY: 0 }
    const measure = (extra) => ({
      measure: {
        selector: '#save', relativeTo: '#cancel', tolerance: 0,
        expect: { ...position, visible: true, viewport: 'inside', overflowX: false, ...extra },
      },
    })
    const start = [{ expect: '제출 전' }, measure({ pointerHit: 'hit' }), { shot: 'ready' }]
    const steps = [
      ...start, { key: 'Tab' }, { key: 'Tab' }, measure({ focused: true }), { key: 'Enter' },
      { expect: '전송 실패' }, measure({ focused: true, disabled: false }), { shot: 'retry' },
      { key: 'Enter' }, { expect: '접수 완료' },
      { measure: { selector: '#save', expect: { visible: false, disabled: true } } },
      { measure: { selector: '#state', expect: { visible: true, focused: true } } },
    ]
    await assert.rejects(capture(recipe, plan(url + '/before', size, steps), before), /failed at steps 2/)
    const initial = JSON.parse(await readFile(join(before, 'capture.json'), 'utf8'))
    assert.deepEqual(initial.measurements[0].failures, narrow ? ['gapY'] : ['gapX', 'centerY'])
    assert.equal(requests, 0)
    const reviewed = await capture(recipe, plan(url + '/after', size, [
      ...start, { copy: { name: 'tip', selector: '#tip' } },
    ]), after)
    const [preview] = reviewed.copyPreviews
    assert.equal(preview.ranges, 3)
    assert.ok(preview.changed && preview.stable)
    const diff = checkRegions(readPng(join(after, 'tip-original.png')), readPng(join(after, 'tip-masked.png')),
      [{ name: 'tip', x: Math.max(0, (width - 480) / 2) + 20, y: 124, width: Math.min(480, width) - 40, height: 24 }])
    assert.ok(diff.matched, JSON.stringify(diff))
    const result = await capture(recipe, plan(url + '/concise', size, steps), join(output, size + '-concise'))
    assert.equal(result.measurements.length, 5)
    assert.equal(result.measurements[0].actual.y, reviewed.measurements[0].actual.y - 24)
    assert.ok(result.measurements.every((m) => m.status === 'passed'))
    assert.deepEqual([requests, accepted], [2, 1])
    assert.ok(result.images.every((image) => image.metrics.documentWidth === width))
    // Include both old and corrected button positions. A change anywhere else should fail.
    const { x, y, width: w, height: h } = reviewed.measurements[0].actual
    const region = { name: 'save', x: x - (narrow ? 0 : 2), y: y - (narrow ? 2 : 0), width: w + (narrow ? 0 : 2), height: h + 2 }
    const comparison = checkRegions(readPng(join(before, 'ready.png')), readPng(join(after, 'ready.png')), [region])
    assert.ok(comparison.matched, JSON.stringify(comparison))
    console.log(size, 'precise correction, no collateral pixels, keyboard retry and one receipt OK')
  }
} finally {
  server.close()
}
