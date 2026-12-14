// Exercise the offline examples with the existing locked Playwright package. No network or installer.
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { homedir } from 'node:os'
import assert from 'node:assert/strict'
import { inspect } from '../integrations/playwright/index.mjs'
import { decodePng } from '../scripts/analysis/png.mjs'

const env = await inspect(process.env.DESIGN_MASTER_HOME || join(homedir(), '.design-master'))
if (!env.ready) throw Error(env.action)
const { chromium } = createRequire(import.meta.url)(join(env.root, 'node_modules/playwright'))
const browser = await chromium.launch({ executablePath: env.browser, headless: true })
const url = new URL('../examples/hybrid/index.html', import.meta.url).href
const errors = []
try {
  const p = await browser.newPage({
    viewport: { width: 1366, height: 768 },
    offline: true,
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('requestfailed', (req) => errors.push(req.url().slice(0, 200)))
  const el = (id) => p.locator('#' + id)
  const text = (id) => el(id).innerText()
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
  assert.ok(covered > 2000, 'behind relay, the lower body should be occluded')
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
    // In this scene the controls explain themselves. Keep both lessons opt-in.
    assert.equal(await p.locator('main > p:visible').count(), 0)
    await checkHelp()
    await p.getByRole('button', { name: '뒤쪽' }).click()
    assert.equal(await el('back').getAttribute('aria-pressed'), 'true')
    await p.locator('a[href$="#iso"]').click()
    await fits()
    assert.match(await text('roundtrip'), /1, 1.*2, 2/)
    await checkHelp()
    const labels = p.locator('#view text')
    const coordinates = p.getByRole('checkbox', { name: '좌표 표시' })
    const selected = await text('tile')
    assert.equal(await labels.count(), 0)
    assert.ok(await el('tile').isVisible())
    await coordinates.check()
    assert.ok((await labels.allTextContents()).includes('2,2'))
    assert.equal(await text('tile'), selected)
    await el('reset').click()
    assert.equal(await coordinates.isChecked(), false)
    assert.equal(await labels.count(), 0)
    await el('flip').check()
    await p.locator('[data-cell="3,4"]').click()
    await set('height', 3)
    assert.match(await text('tile'), /3, 4/)
    await el('scene').focus()
    await p.keyboard.press('ArrowLeft')
    assert.match(await text('tile'), /2, 4/)
    await el('side').click()
    await fits()
    await checkHelp()
    assert.ok(await el('landing').isVisible())
    assert.ok(await el('interpret').isHidden())
    for (const [gap, result] of [
      [3, '도달'],
      [4, '경계'],
      [5, '미달'],
    ]) {
      await set('gap', gap)
      assert.ok((await text('landing')).includes(result))
      await el('jump').click()
      if (gap === 4)
        assert.equal(await p.locator('use[href="#scout"]').getAttribute('transform'), 'translate(360 336)')
      if (gap === 5) {
        assert.ok(await el('status').isVisible())
        assert.match(await text('status'), /틈.*4 m/)
      }
    }
    await set('gap', 3)
    assert.equal(await text('status'), '')
    assert.ok(await el('status').isHidden())
    for (const [v, camera] of [
      [0, '0.0 m'],
      [100, '12.0 m'],
    ]) {
      await set('travel', v)
      assert.equal(await text('camera'), camera)
    }
    console.log('PASS grid, selection, side view, jump, camera', width)
  }
  await p.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null
  })
  await p.goto(url)
  assert.ok(await el('status').isVisible())
  assert.match(await text('status'), /WebGL 2/)
  assert.ok(await el('depth').isDisabled())
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
