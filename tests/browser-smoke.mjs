import { readFile, mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { launch } from '../integrations/playwright/index.mjs'
import { capture, plan } from '../scripts/capture.mjs'

const recipe = await launch(process.env.DESIGN_MASTER_HOME || join(homedir(), '.design-master'))
const out = process.argv[2] ? resolve(process.argv[2]) : await mkdtemp(join(tmpdir(), 'dm-browser-'))
await mkdir(out, { recursive: true })
// Test the capture client with minimal in-memory documents.
const html = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
  '<style>button[aria-pressed=true]{background:navy;color:white}</style>' +
  '<button id="control" aria-pressed="false" onclick="this.ariaPressed=\'true\';this.textContent=\'Active\'">Start</button>'
const piiTokens = [
  'PII_ID_TOKEN',
  'PII_NAME_TOKEN',
  'PII_CLASS_TOKEN',
  'PII_VALUE_TOKEN',
  'PII_PLACEHOLDER_TOKEN',
  'PII_LABEL_TOKEN',
  'PII_TITLE_TOKEN',
  'PII_DATA_TOKEN',
  'PII_TEXT_TOKEN',
]
const fillerButtons = Array.from(
  { length: 75 },
  (_, i) =>
    `<button type="button" style="width:24px;height:24px;padding:0"${i === 70 ? ' aria-pressed="true"' : ''}>${i}</button>`,
).join('')
const focusHtml =
  '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
  '<style>' +
  'body{margin:0;font:14px/20px sans-serif}' +
  '#bar{position:fixed;left:8px;top:8px;display:flex;gap:4px;z-index:30}' +
  '#status{position:fixed;left:8px;top:46px;height:20px;z-index:30}' +
  '#occluded-btn{position:fixed;left:20px;top:90px;width:160px;height:40px;padding:0;border:1px solid #333}' +
  '#overlay{position:fixed;left:10px;top:80px;width:180px;height:60px;background:rgba(200,0,0,.6);z-index:20;display:none}' +
  '#vzone{position:fixed;left:220px;top:90px}' +
  '#vclip-btn{display:block;width:120px;height:18px;padding:0;border:0;overflow:hidden}' +
  '#clip-box{margin-top:12px;width:140px;height:24px;overflow:hidden;border:1px solid #999}' +
  '#scroll-box{position:fixed;left:400px;top:90px;width:180px;height:64px;overflow-y:auto;border:1px solid #333}' +
  '#PII_ID_TOKEN{position:fixed;left:620px;top:90px;width:160px;height:28px}' +
  '#partial-btn{position:fixed;right:-40px;top:100px;width:100px;height:32px}' +
  '#scale-box{position:fixed;left:20px;top:200px;width:110px;height:60px;overflow:auto;transform-origin:0 0;transform:scale(2)}' +
  '#scale-btn{display:block;width:100px;height:40px;padding:0;border:0;transform:translateY(15px)}' +
  '#scale-clip-box{position:fixed;left:280px;top:200px;width:100px;height:50px;border:5px solid #333;overflow:hidden;transform-origin:0 0;transform:scale(2,1.5)}' +
  '#scale-clip-btn{display:block;width:120px;height:40px;padding:0;border:0}' +
  '#opacity-self-btn{position:fixed;left:560px;top:200px;width:100px;height:32px;opacity:0}' +
  '#opacity-anc-wrap{opacity:0}' +
  '#opacity-anc-btn{position:fixed;left:680px;top:200px;width:100px;height:32px}' +
  '#filler{padding-top:360px;display:flex;flex-wrap:wrap;gap:2px;max-width:900px}' +
  '#outside-btn{position:absolute;left:20px;top:1100px;width:120px;height:32px}' +
  '</style>' +
  '<div id="bar">' +
  '<button id="act-occlude" type="button" onclick="runOcc()">Occ</button>' +
  '<button id="act-recover" type="button" onclick="runRec()">Rec</button>' +
  '<button id="act-vclip" type="button" onclick="runVClip()">VClip</button>' +
  '<button id="act-scroll-out" type="button" onclick="runSOut()">SOut</button>' +
  '<button id="act-scroll-in" type="button" onclick="runSIn()">SIn</button>' +
  '<button id="act-input" type="button" onclick="runInp()">Inp</button>' +
  '<button id="act-partial" type="button" onclick="runPart()">Part</button>' +
  '<button id="act-outside" type="button" onclick="runOut()">Out</button>' +
  '<button id="act-scale-ok" type="button" onclick="runScaleOk()">ScOk</button>' +
  '<button id="act-scale-clip" type="button" onclick="runScaleClip()">ScCl</button>' +
  '<button id="act-opacity-self" type="button" onclick="runOpSelf()">OpS</button>' +
  '<button id="act-opacity-anc" type="button" onclick="runOpAnc()">OpA</button>' +
  '</div>' +
  '<div id="status">S_READY</div>' +
  '<button id="occluded-btn" type="button"><span style="display:block;width:100%;height:100%;line-height:38px;font-size:11px;white-space:nowrap">PII_TEXT_TOKEN</span></button>' +
  '<div id="overlay"></div>' +
  '<div id="vzone">' +
  '<button id="vclip-btn" type="button"><span style="display:block;height:48px">V</span></button>' +
  '<div id="clip-box"><div style="height:40px"></div><button id="anc-clip-btn" type="button" style="display:block;height:28px">Clip</button></div>' +
  '</div>' +
  '<div id="scroll-box"><div style="height:180px"></div>' +
  '<button id="scroll-btn" type="button" style="display:block;width:120px;height:30px;padding:0;border:0"><span style="display:block;width:100%;height:100%;line-height:30px">Scroll</span></button>' +
  '<div style="height:80px"></div></div>' +
  '<input id="PII_ID_TOKEN" name="PII_NAME_TOKEN" class="PII_CLASS_TOKEN" type="password" value="PII_VALUE_TOKEN" placeholder="PII_PLACEHOLDER_TOKEN" aria-label="PII_LABEL_TOKEN" title="PII_TITLE_TOKEN" data-secret="PII_DATA_TOKEN">' +
  '<button id="partial-btn" type="button">Edge</button>' +
  '<div id="scale-box"><button id="scale-btn" type="button">Scaled</button></div>' +
  '<div id="scale-clip-box"><button id="scale-clip-btn" type="button">ScaledClip</button></div>' +
  '<button id="opacity-self-btn" type="button">GhostSelf</button>' +
  '<div id="opacity-anc-wrap"><button id="opacity-anc-btn" type="button">GhostAnc</button></div>' +
  '<div id="filler">' + fillerButtons + '</div>' +
  '<button id="outside-btn" type="button">Far</button>' +
  '<script>' +
  'const $ = (id) => document.getElementById(id);' +
  'const setState = (s) => { $("status").textContent = s; };' +
  'function runOcc(){ $("overlay").style.display="block"; $("occluded-btn").focus({preventScroll:true}); setState("S_OCCLUDE"); }' +
  'function runRec(){ $("overlay").style.display="none"; $("occluded-btn").focus({preventScroll:true}); setState("S_RECOVER"); }' +
  'function runVClip(){ $("anc-clip-btn").focus({preventScroll:true}); setState("S_VCLIP"); }' +
  'function runSOut(){ $("scroll-box").scrollTop=0; $("scroll-btn").focus({preventScroll:true}); setState("S_SCROLL_OUT"); }' +
  'function runSIn(){ $("scroll-box").scrollTop=165; $("scroll-btn").focus({preventScroll:true}); setState("S_SCROLL_IN"); }' +
  'function runInp(){ $("PII_ID_TOKEN").focus({preventScroll:true}); setState("S_INPUT"); }' +
  'function runPart(){ $("partial-btn").focus({preventScroll:true}); setState("S_PARTIAL"); }' +
  'function runOut(){ $("outside-btn").focus({preventScroll:true}); setState("S_OUTSIDE"); }' +
  'function runScaleOk(){ $("scale-btn").focus({preventScroll:true}); setState("S_SCALE_OK"); }' +
  'function runScaleClip(){ $("scale-clip-btn").focus({preventScroll:true}); setState("S_SCALE_CLIP"); }' +
  'function runOpSelf(){ $("opacity-self-btn").focus({preventScroll:true}); setState("S_OPACITY_SELF"); }' +
  'function runOpAnc(){ $("opacity-anc-btn").focus({preventScroll:true}); setState("S_OPACITY_ANC"); }' +
  '</script></html>'
const steps = [{ expect: 'Start' }, { shot: 'before' }, { select: '#control' }, { expect: 'Active' }]
const focusSteps = [
  { expect: 'S_READY' },
  { shot: 'initial' },
  { select: '#act-occlude' },
  { expect: 'S_OCCLUDE' },
  { shot: 'occluded' },
  { select: '#act-recover' },
  { expect: 'S_RECOVER' },
  { shot: 'recovered' },
  { select: '#act-vclip' },
  { expect: 'S_VCLIP' },
  { shot: 'vclip' },
  { select: '#act-scroll-out' },
  { expect: 'S_SCROLL_OUT' },
  { shot: 'scroll_out' },
  { select: '#act-scroll-in' },
  { expect: 'S_SCROLL_IN' },
  { shot: 'scroll_in' },
  { select: '#act-input' },
  { expect: 'S_INPUT' },
  { shot: 'input_focus' },
  { select: '#act-partial' },
  { expect: 'S_PARTIAL' },
  { shot: 'partial_view' },
  { select: '#act-scale-ok' },
  { expect: 'S_SCALE_OK' },
  { shot: 'scaled_ok' },
  { select: '#act-scale-clip' },
  { expect: 'S_SCALE_CLIP' },
  { shot: 'scaled_clip' },
  { select: '#act-opacity-self' },
  { expect: 'S_OPACITY_SELF' },
  { shot: 'opacity_self' },
  { select: '#act-opacity-anc' },
  { expect: 'S_OPACITY_ANC' },
  { shot: 'opacity_anc' },
  { select: '#act-outside' },
  { expect: 'S_OUTSIDE' },
]
const server = createServer((req, res) => {
  if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html)
  if (req.url === '/focus-cases') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(focusHtml)
  res.writeHead(204).end()
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const baseUrl = 'http://127.0.0.1:' + server.address().port
  for (const size of ['1366x768', '1920x1080', '390x844']) {
    const job = plan(baseUrl + '/', size, steps)
    const report = await capture(recipe, job, join(out, size))
    assert.equal(report.images.length, 2)
    assert.match(report.errors, /Errors: 0\b/)
    assert.equal(report.images[0].metrics.pressed.length, 0)
    assert.equal(report.images[1].metrics.pressed.length, 1)
    assert.notDeepEqual(report.images[0].metrics.pressed, report.images[1].metrics.pressed)
    assert.equal(report.images[0].metrics.focus, null)
    for (const { metrics } of report.images) {
      assert.deepEqual(Object.keys(metrics).slice(0, 7), [
        'documentWidth',
        'viewport',
        'lang',
        'canvases',
        'buttons',
        'pressed',
        'controls',
      ])
      assert.deepEqual(Object.keys(metrics.controls[0]).slice(0, 5), [
        'box',
        'type',
        'fontSize',
        'overflow',
        'disabled',
      ])
      assert.ok(metrics.documentWidth <= job.width)
      assert.ok(metrics.documentHeight >= 0)
      assert.ok(metrics.dpr >= 1)
      assert.equal(metrics.buttons, 1)
      assert.deepEqual(metrics.controlSample, { limit: 80, sampled: 1, total: 1 })
      assert.equal(metrics.controls[0].verticalOverflow, false)
    }
    assert.notDeepEqual(
      await readFile(join(out, size, 'before.png')),
      await readFile(join(out, size, 'final.png')),
    )
    console.log(size, report.errors.slice(0, 160), report.images[1].metrics.viewport)
  }

  const focusJob = plan(baseUrl + '/focus-cases', '1366x768', focusSteps)
  const focusReport = await capture(recipe, focusJob, join(out, 'focus-cases'))
  assert.match(focusReport.errors, /Errors: 0\b/)
  const byShot = Object.fromEntries(focusReport.images.map((img) => [img.filename.replace(/\.png$/, ''), img.metrics]))

  // Sample limit, actual count, pressed beyond 80, vertical overflow, documentHeight and DPR.
  assert.equal(byShot.initial.buttons, 97)
  assert.equal(byShot.initial.controls.length, 80)
  assert.deepEqual(byShot.initial.controlSample, { limit: 80, sampled: 80, total: 97 })
  assert.deepEqual(byShot.initial.pressed, [91])
  assert.equal(byShot.initial.controls[12].verticalOverflow, false)
  assert.equal(byShot.initial.controls[13].verticalOverflow, true)
  assert.ok(byShot.initial.documentHeight > focusJob.height)
  assert.ok(byShot.initial.dpr >= 1)
  assert.equal(byShot.initial.focus, null)

  // Occlusion on focused button.
  assert.equal(byShot.occluded.focus.type, 'BUTTON')
  assert.equal(byShot.occluded.focus.inSample, true)
  assert.equal(byShot.occluded.focus.viewport, 'inside')
  assert.equal(byShot.occluded.focus.clippedByAncestor, false)
  assert.equal(byShot.occluded.focus.scrollableAncestor, false)
  assert.ok(byShot.occluded.focus.visibleBox && byShot.occluded.focus.visibleBox.width > 0)
  assert.equal(byShot.occluded.focus.pointerHit, 'occluded')

  // Recovery from occlusion (descendant <span> hit counts as normal hit).
  assert.equal(byShot.recovered.focus.type, 'BUTTON')
  assert.equal(byShot.recovered.focus.viewport, 'inside')
  assert.equal(byShot.recovered.focus.clippedByAncestor, false)
  assert.equal(byShot.recovered.focus.pointerHit, 'hit')

  // Unscrollable vertical ancestor clip with no visible area.
  assert.equal(byShot.vclip.focus.type, 'BUTTON')
  assert.equal(byShot.vclip.focus.clippedByAncestor, true)
  assert.equal(byShot.vclip.focus.scrollableAncestor, false)
  assert.equal(byShot.vclip.focus.visibleBox, null)
  assert.equal(byShot.vclip.focus.pointerHit, 'unmeasured')

  // Scrollable ancestor clip, then recovery after scrolling into view.
  assert.equal(byShot.scroll_out.focus.type, 'BUTTON')
  assert.equal(byShot.scroll_out.focus.clippedByAncestor, true)
  assert.equal(byShot.scroll_out.focus.scrollableAncestor, true)
  assert.equal(byShot.scroll_out.focus.visibleBox, null)
  assert.equal(byShot.scroll_out.focus.pointerHit, 'unmeasured')

  assert.equal(byShot.scroll_in.focus.type, 'BUTTON')
  assert.equal(byShot.scroll_in.focus.viewport, 'inside')
  assert.equal(byShot.scroll_in.focus.clippedByAncestor, false)
  assert.equal(byShot.scroll_in.focus.scrollableAncestor, true)
  assert.ok(byShot.scroll_in.focus.visibleBox && byShot.scroll_in.focus.visibleBox.height > 0)
  assert.equal(byShot.scroll_in.focus.pointerHit, 'hit')

  // Out-of-sample input focus.
  assert.equal(byShot.input_focus.focus.type, 'INPUT')
  assert.equal(byShot.input_focus.focus.inputType, 'password')
  assert.equal(byShot.input_focus.focus.role, null)
  assert.equal(byShot.input_focus.focus.inSample, false)
  assert.equal(byShot.input_focus.focus.viewport, 'inside')
  assert.equal(byShot.input_focus.focus.clippedByAncestor, false)
  assert.equal(byShot.input_focus.focus.scrollableAncestor, false)
  assert.equal(byShot.input_focus.focus.pointerHit, 'hit')

  // Partial viewport, scaled ancestor clip/fit, opacity:0 self/ancestor, and outside viewport.
  assert.equal(byShot.partial_view.focus.viewport, 'partial')
  assert.ok(byShot.partial_view.focus.visibleBox.width < byShot.partial_view.focus.box.width)
  assert.equal(byShot.partial_view.focus.pointerHit, 'hit')

  assert.equal(byShot.scaled_ok.focus.type, 'BUTTON')
  assert.equal(byShot.scaled_ok.focus.viewport, 'inside')
  assert.equal(byShot.scaled_ok.focus.clippedByAncestor, false)
  assert.ok(Math.abs(byShot.scaled_ok.focus.visibleBox.width - 200) <= 1)
  assert.ok(Math.abs(byShot.scaled_ok.focus.visibleBox.height - 80) <= 1)
  assert.equal(byShot.scaled_ok.focus.pointerHit, 'hit')

  assert.equal(byShot.scaled_clip.focus.type, 'BUTTON')
  assert.equal(byShot.scaled_clip.focus.clippedByAncestor, true)
  assert.equal(byShot.scaled_clip.focus.scrollableAncestor, false)
  assert.ok(Math.abs(byShot.scaled_clip.focus.visibleBox.width - 200) <= 1)
  assert.ok(Math.abs(byShot.scaled_clip.focus.visibleBox.height - 60) <= 1)
  assert.equal(byShot.scaled_clip.focus.pointerHit, 'hit')

  assert.equal(byShot.opacity_self.focus.type, 'BUTTON')
  assert.equal(byShot.opacity_self.focus.viewport, 'inside')
  assert.equal(byShot.opacity_self.focus.visibleBox, null)
  assert.equal(byShot.opacity_self.focus.pointerHit, 'unmeasured')

  assert.equal(byShot.opacity_anc.focus.type, 'BUTTON')
  assert.equal(byShot.opacity_anc.focus.viewport, 'inside')
  assert.equal(byShot.opacity_anc.focus.visibleBox, null)
  assert.equal(byShot.opacity_anc.focus.pointerHit, 'unmeasured')

  assert.equal(byShot.final.focus.type, 'BUTTON')
  assert.equal(byShot.final.focus.inSample, false)
  assert.equal(byShot.final.focus.viewport, 'outside')
  assert.equal(byShot.final.focus.visibleBox, null)
  assert.equal(byShot.final.focus.pointerHit, 'unmeasured')

  // Privacy: no text, values, or identifiers leaked into capture.json.
  const rawCapture = await readFile(join(out, 'focus-cases', 'capture.json'), 'utf8')
  for (const token of piiTokens) assert.equal(rawCapture.includes(token), false, 'Leaked token: ' + token)
  console.log('focus-cases', focusReport.images.length, 'shots ok')
  console.log(out)
} finally {
  server.close()
}
