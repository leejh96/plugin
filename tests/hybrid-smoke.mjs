// Exercise a generated, offline preview with the existing Playwright installation.
import { mkdtempSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { makeAtlas, writeAtlas } from './hybrid-data.mjs'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { inspect } from '../integrations/playwright/index.mjs'
import { decodePng } from '../scripts/analysis/png.mjs'

const env = await inspect(process.env.DESIGN_MASTER_HOME || join(homedir(), '.design-master'))
if (!env.ready) throw Error(env.action)
const { chromium } = createRequire(import.meta.url)(join(env.root, 'node_modules/playwright'))
const browser = await chromium.launch({ executablePath: env.browser, headless: true })
const folder = mkdtempSync(join(tmpdir(), 'dm-hybrid-'))
function generate(dir, rows) {
  const { json, png } = writeAtlas(dir, makeAtlas(rows))
  const target = join(dir, 'output')
  const cli = fileURLToPath(new URL('../scripts/hybrid/pack.mjs', import.meta.url))
  execFileSync(process.execPath, [cli, json, png, '--preview', target])
  return pathToFileURL(join(target, 'index.html')).href
}
const errors = []
try {
  const url = generate(folder, 2)
  const p = await browser.newPage({
    viewport: { width: 1366, height: 768 },
    offline: true,
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('requestfailed', (req) => errors.push(req.url().slice(0, 200)))
  const el = (id) => p.locator('#' + id)
  const set = (id, value) =>
    el(id).evaluate((e, v) => {
      e.value = v
      e.dispatchEvent(new Event('input'))
    }, value)
  const snapshot = async () =>
    decodePng(Buffer.from((await el('world').evaluate((c) => c.toDataURL())).split(',')[1], 'base64')).data
  function diff(a, b) {
    let n = 0
    for (let i = 0; i < a.length; i += 4)
      if (Math.max(...[0, 1, 2].map((c) => Math.abs(a[i + c] - b[i + c]))) > 12) n++
    return n
  }
  await p.goto(url)
  assert.equal(await el('status').isVisible(), false, await el('status').textContent())
  const initial = await snapshot()
  const checkHelp = async () => {
    const summary = p.locator('details > summary')
    const paragraphs = p.locator('details p')
    assert.ok(await summary.isVisible())
    assert.equal(await p.locator('details p:visible').count(), 0)
    await summary.press('Enter')
    assert.ok(await paragraphs.first().isVisible())
    await summary.press('Space')
    assert.ok(await paragraphs.first().isHidden())
    assert.ok(await summary.evaluate((e) => document.activeElement === e))
  }
  await set('yaw', 0)
  const front = await snapshot()
  assert.ok(await el('state').isHidden())
  await el('depth').uncheck()
  assert.ok(await el('state').isVisible())
  assert.equal(diff(front, await snapshot()), 0, 'front silhouette was clipped')
  await el('back').click()
  const back = await snapshot()
  await el('depth').check()
  assert.ok(await el('state').isHidden())
  const covered = diff(back, await snapshot())
  assert.ok(covered > 2000, 'behind box, the lower body should be occluded')
  await set('yaw', 180)
  const reversed = await snapshot()
  await el('depth').uncheck()
  assert.equal(diff(reversed, await snapshot()), 0, 'reverse camera must reveal the same actor')
  await el('depth').check()
  await el('front').click()
  await set('yaw', 0)
  assert.equal(diff(front, await snapshot()), 0, 'return trip')
  await el('shadow').uncheck()
  const contact = diff(front, await snapshot())
  assert.ok(contact > 100 && contact < 20000)
  await el('shadow').check()
  await el('night').click()
  assert.ok(diff(front, await snapshot()) > 50000)
  await el('day').click()
  await el('guide').check()
  const marked = await snapshot()
  assert.ok(diff(front, marked) > 25)
  await el('guide').uncheck()
  for (const [angle, frame] of [
    [0, 0],
    [22, 0],
    [23, 7],
    [45, 7],
    [90, 6],
    [135, 5],
    [180, 4],
    [225, 3],
    [270, 2],
    [315, 1],
    [359, 0],
    [360, 0],
  ]) {
    await set('yaw', angle)
    assert.equal(await el('world').getAttribute('data-frame'), String(frame))
  }
  assert.equal(diff(front, await snapshot()), 0, '360 degree seam')
  const distinct = new Set()
  for (let i = 0; i < 8; i++) {
    const direction = p.getByRole('button', { name: '표시 방향 ' + i * 45 + '도', exact: true })
    await direction.click()
    assert.equal(await direction.getAttribute('aria-pressed'), 'true')
    assert.equal(await p.locator('#frames [aria-pressed="true"]').count(), 1)
    assert.equal(await el('world').getAttribute('data-frame'), String(i))
    distinct.add(
      createHash('sha256')
        .update(await snapshot())
        .digest('hex'),
    )
  }
  assert.equal(distinct.size, 8)
  await el('reset').click()
  assert.equal(diff(initial, await snapshot()), 0, 'reset')
  console.log('PASS hybrid, RGB delta >12. Front 0, behind', covered, 'shadow', contact, 'pixels')
  const fits = async () =>
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  for (const width of [1366, 1920, 390, 320]) {
    await p.setViewportSize({ width, height: width === 1920 ? 1080 : 844 })
    await p.goto(url)
    await fits()
    assert.equal(await p.locator('main > p:visible').count(), 0)
    await checkHelp()
    await p.getByRole('button', { name: '뒤쪽' }).click()
    assert.equal(await el('back').getAttribute('aria-pressed'), 'true')
  }
  const four = generate(mkdtempSync(join(folder, 'four-')), 1)
  await p.goto(four)
  assert.equal(await p.locator('#frames button').count(), 4)
  await set('yaw', 90)
  assert.equal(await el('world').getAttribute('data-frame'), '3')
  await p.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null
  })
  await p.goto(url)
  assert.ok(await el('status').isVisible())
  assert.match(await el('status').innerText(), /WebGL 2/)
  assert.ok(await el('depth').isDisabled())
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  rmSync(folder, { recursive: true, force: true })
}
