// Exercise generated offline blind critique HTML with the existing Playwright installation.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { inspect } from '../integrations/playwright/index.mjs'
import { encodePng } from '../scripts/analysis/png.mjs'

function makeFrame(width, height, bg, accent) {
  const data = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = 4 * (y * width + x)
      const border = x < 8 || y < 8 || x >= width - 8 || y >= height - 8
      const cross = Math.abs(x - width / 2) < 6 || Math.abs(y - height / 2) < 6
      const c = border || cross ? accent : bg
      data[i] = c[0]
      data[i + 1] = c[1]
      data[i + 2] = c[2]
      data[i + 3] = c[3]
    }
  }
  return encodePng({ width, height, data })
}

const env = await inspect(process.env.DESIGN_MASTER_HOME || join(homedir(), '.design-master'))
if (!env.ready) throw Error(env.action)
const { chromium } = createRequire(import.meta.url)(join(env.root, 'node_modules/playwright'))
const browser = await chromium.launch({ executablePath: env.browser, headless: true })
const folder = mkdtempSync(join(tmpdir(), 'dm-critique-smoke-'))
const cli = fileURLToPath(new URL('../scripts/analysis/critique.mjs', import.meta.url))
const errors = []

function buildPage(name, width, height, withRef) {
  const work = mkdtempSync(join(folder, name + '-'))
  const a = join(work, 'cand-1.png')
  const b = join(work, 'cand-2.png')
  const out = join(work, 'out')
  writeFileSync(a, makeFrame(width, height, [34, 52, 74, 255], [240, 175, 90, 255]))
  writeFileSync(b, makeFrame(width, height, [58, 40, 68, 255], [120, 230, 195, 255]))
  const args = [cli, a, b, '--out', out]
  if (withRef) {
    const ref = join(work, 'ref.png')
    writeFileSync(ref, makeFrame(width, height, [38, 60, 52, 255], [220, 220, 235, 255]))
    args.push('--reference', ref)
  }
  execFileSync(process.execPath, args)
  return pathToFileURL(join(out, 'critique.html')).href
}

async function settle(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 40))),
      ),
  )
}

async function assertContainedAndProportional(page, panelId, naturalW, naturalH) {
  const box = await page.locator('#' + panelId).evaluate((panel) => {
    const vp = panel.querySelector('.viewport').getBoundingClientRect()
    const st = panel.querySelector('.stage').getBoundingClientRect()
    const img = panel.querySelector('img').getBoundingClientRect()
    return { vp, st, img }
  })
  assert.ok(box.img.width > 10 && box.img.height > 10, panelId + ' image must be visible')
  assert.ok(box.img.left >= box.vp.left - 1, panelId + ' left clipped')
  assert.ok(box.img.right <= box.vp.right + 1, panelId + ' right clipped')
  assert.ok(box.img.top >= box.vp.top - 1, panelId + ' top clipped')
  assert.ok(box.img.bottom <= box.vp.bottom + 1, panelId + ' bottom clipped')
  assert.ok(Math.abs(box.img.width / box.img.height - naturalW / naturalH) < 0.03, panelId + ' aspect ratio drift')
  assert.ok(
    Math.abs(box.st.width - box.img.width) <= 2 && Math.abs(box.st.height - box.img.height) <= 2,
    panelId + ' excess checkerboard outside image',
  )
  return box.img
}

async function readCenter(page, panelId) {
  return page.locator('#' + panelId + ' .viewport').evaluate((vp) => {
    const st = vp.querySelector('.stage').getBoundingClientRect()
    return {
      left: vp.scrollLeft,
      top: vp.scrollTop,
      cx: (vp.scrollLeft + vp.clientWidth / 2) / st.width,
      cy: (vp.scrollTop + vp.clientHeight / 2) / st.height,
    }
  })
}

try {
  // 1. Portrait 320x568 candidates in a 320x568 viewport (offline).
  const portraitUrl = buildPage('portrait', 320, 568, false)
  const p = await browser.newPage({
    viewport: { width: 320, height: 568 },
    offline: true,
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('requestfailed', (req) => errors.push(req.url().slice(0, 200)))

  await p.goto(portraitUrl)
  await settle(p)
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '320px horizontal overflow')
  assert.equal(await p.locator('#flip-bar').isVisible(), false, 'flip-bar must stay hidden in side mode')
  assert.equal(await p.locator('details p:visible').count(), 0, 'help must start collapsed')
  assert.equal(await p.locator('#btn-swap').getAttribute('aria-label'), '후보 순서 교환')
  assert.equal(await p.locator('#vp-left').getAttribute('aria-label'), '후보 A 화면')
  assert.equal(await p.locator('#vp-right').getAttribute('aria-label'), '후보 B 화면')
  assert.equal(await p.locator('#img-left').getAttribute('alt'), '후보 A 이미지')
  assert.equal(await p.locator('#img-right').getAttribute('alt'), '후보 B 이미지')
  assert.equal(
    await p.evaluate(() => /왼쪽|오른쪽|좌우/.test(document.body.innerText)),
    false,
    'portrait side mode must not use left/right labels',
  )

  const fitPortrait = await assertContainedAndProportional(p, 'panel-left', 320, 568)
  await assertContainedAndProportional(p, 'panel-right', 320, 568)

  await p.locator('#zoom-out').click()
  await settle(p)
  const shrunkPortrait = await p.locator('#img-left').evaluate((el) => el.getBoundingClientRect())
  assert.ok(
    shrunkPortrait.width <= fitPortrait.width && shrunkPortrait.height <= fitPortrait.height,
    'zoom-out from fit must not enlarge portrait image',
  )

  await p.keyboard.press('0')
  await p.keyboard.press('2')
  await settle(p)
  assert.equal(await p.locator('#flip-bar').isVisible(), true, 'flip-bar must appear in flip mode')
  await assertContainedAndProportional(p, 'panel-left', 320, 568)

  const summary = p.locator('details > summary')
  await summary.focus()
  await summary.press('Enter')
  assert.ok(await p.locator('details p').first().isVisible())
  assert.equal(
    await p.evaluate(() => /왼쪽|오른쪽|좌우/.test(document.body.innerText)),
    false,
    'flip mode and help must not use left/right labels',
  )
  await summary.press('Space')
  assert.ok(await p.locator('details p').first().isHidden())

  // 2. Desktop 1280x810 with three 860x612 images (--reference): zoom sync, S/200%/arrows/2, B->ref->B, Ctrl shortcuts.
  const desktopUrl = buildPage('desktop', 860, 612, true)
  await p.setViewportSize({ width: 1280, height: 810 })
  await p.goto(desktopUrl)
  await settle(p)
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '1280px horizontal overflow')
  assert.equal(await p.locator('#flip-bar').isVisible(), false, 'flip-bar must stay hidden in 3-col side mode')

  const fitDesktop = await assertContainedAndProportional(p, 'panel-left', 860, 612)
  await assertContainedAndProportional(p, 'panel-right', 860, 612)
  await assertContainedAndProportional(p, 'panel-ref', 860, 612)

  await p.locator('#zoom-out').click()
  await settle(p)
  const shrunkDesktop = await p.locator('#img-left').evaluate((el) => el.getBoundingClientRect())
  assert.ok(shrunkDesktop.width < fitDesktop.width, 'zoom-out from 3-col fit must shrink, not enlarge')
  await p.locator('#zoom-fit').click()
  await settle(p)

  await p.keyboard.press('s')
  assert.equal(await p.locator('#label-left').textContent(), '후보 B')
  assert.equal(await p.locator('#label-right').textContent(), '후보 A')
  assert.equal(await p.locator('#vp-left').getAttribute('aria-label'), '후보 B 화면')
  assert.equal(await p.locator('#vp-right').getAttribute('aria-label'), '후보 A 화면')
  assert.equal(await p.locator('#img-left').getAttribute('alt'), '후보 B 이미지')
  assert.equal(await p.locator('#img-right').getAttribute('alt'), '후보 A 이미지')

  await p.locator('#zoom-200').click()
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('ArrowRight')
  const cLeft = await readCenter(p, 'panel-left')
  const cRight = await readCenter(p, 'panel-right')
  const cRef = await readCenter(p, 'panel-ref')
  assert.ok(cLeft.cx > 0.51 && cLeft.cy > 0.51, 'pan should move right and down from center')
  assert.ok(Math.abs(cLeft.cx - cRight.cx) < 0.01 && Math.abs(cLeft.cy - cRight.cy) < 0.01, 'right panel must sync')
  assert.ok(Math.abs(cLeft.cx - cRef.cx) < 0.01 && Math.abs(cLeft.cy - cRef.cy) < 0.01, 'ref panel must sync')

  await p.keyboard.press('2')
  await settle(p)
  const cFlip = await readCenter(p, 'panel-left')
  assert.ok(cFlip.left > 0 && cFlip.top > 0, 'flip mode must not snap scroll back to origin')
  assert.ok(Math.abs(cFlip.cx - cLeft.cx) < 0.02 && Math.abs(cFlip.cy - cLeft.cy) < 0.02, 'flip mode must keep zoom center')

  // Return to 후보 B after viewing 참고 on both left (swapped) and right (default) sides.
  assert.equal(await p.locator('#panel-left').isVisible(), true)
  assert.equal(await p.locator('#label-left').textContent(), '후보 B')
  await p.keyboard.press('r')
  await settle(p)
  assert.equal(await p.locator('#panel-ref').isVisible(), true)
  assert.equal(await p.locator('#panel-left').isVisible(), false)
  await p.keyboard.press('r')
  await settle(p)
  assert.equal(await p.locator('#panel-left').isVisible(), true, 'exiting ref must return to swapped 후보 B')
  assert.equal(await p.locator('#label-left').textContent(), '후보 B')

  await p.keyboard.press('s') // now left=A, right=B
  await p.locator('#flip-right').click()
  await settle(p)
  assert.equal(await p.locator('#panel-right').isVisible(), true)
  assert.equal(await p.locator('#label-right').textContent(), '후보 B')
  await p.keyboard.press('r')
  await settle(p)
  assert.equal(await p.locator('#panel-ref').isVisible(), true)
  assert.equal(await p.locator('#panel-right').isVisible(), false)
  await p.keyboard.press('r')
  await settle(p)
  assert.equal(await p.locator('#panel-right').isVisible(), true, 'exiting ref must return to right-side 후보 B')
  assert.equal(await p.locator('#label-right').textContent(), '후보 B')
  const cAfterRef = await readCenter(p, 'panel-right')
  assert.ok(Math.abs(cAfterRef.cx - cLeft.cx) < 0.02 && Math.abs(cAfterRef.cy - cLeft.cy) < 0.02, 'ref toggle must keep zoom center')

  // Browser modifier shortcuts (Ctrl/Alt/Meta) must remain untouched.
  const modifierChecks = await p.evaluate(() => {
    const combos = [
      { key: 's', ctrlKey: true },
      { key: '1', ctrlKey: true },
      { key: '0', metaKey: true },
      { key: 'r', altKey: true },
    ]
    return combos.map((init) => {
      const ev = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true })
      document.dispatchEvent(ev)
      return ev.defaultPrevented
    })
  })
  assert.deepEqual(modifierChecks, [false, false, false, false], 'modifier shortcuts must not be prevented')
  assert.equal(await p.locator('#panel-right').isVisible(), true, 'modifier shortcuts must not alter view state')
  assert.equal(await p.locator('#mode-flip').getAttribute('aria-pressed'), 'true')
  assert.equal(await p.locator('#zoom-200').getAttribute('aria-pressed'), 'true')

  // Focus retention/restoration and avoiding redundant image src reassignment across renders.
  await p.evaluate(() => {
    window.__srcMutations = 0
    window.__srcObs = new MutationObserver((list) => {
      window.__srcMutations += list.length
    })
    for (const id of ['img-left', 'img-right']) {
      window.__srcObs.observe(document.getElementById(id), { attributes: true, attributeFilter: ['src'] })
    }
  })

  // Ensure activeFlip starts on left (후보 A) before entering side mode, then focus B and press 2.
  await p.locator('#flip-left').click()
  await settle(p)
  assert.equal(await p.locator('#panel-left').isVisible(), true)
  await p.keyboard.press('1')
  await settle(p)
  assert.equal(await p.locator('#panel-left').isVisible(), true)
  assert.equal(await p.locator('#panel-right').isVisible(), true)
  assert.equal(await p.locator('#label-right').textContent(), '후보 B')

  // Focusing candidate B viewport and pressing 2 must keep B visible and focused.
  await p.locator('#vp-right').focus()
  await p.keyboard.press('2')
  await settle(p)
  assert.equal(await p.locator('#panel-right').isVisible(), true, 'pressing 2 on B must keep B visible')
  assert.equal(await p.locator('#panel-left').isVisible(), false)
  assert.equal(await p.locator('#label-right').textContent(), '후보 B')
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'vp-right')

  // Pressing T/R while a viewport is focused restores focus to the newly visible viewport.
  await p.keyboard.press('t')
  await settle(p)
  assert.equal(await p.locator('#panel-left').isVisible(), true)
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'vp-left')
  await p.keyboard.press('r')
  await settle(p)
  assert.equal(await p.locator('#panel-ref').isVisible(), true)
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'vp-ref')
  await p.keyboard.press('r')
  await settle(p)
  assert.equal(await p.locator('#panel-left').isVisible(), true)
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'vp-left')

  // Toolbar and visible flip-bar button focus must not be stolen on T/R/zoom.
  await p.locator('#btn-ref').focus()
  await p.keyboard.press('r')
  await settle(p)
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'btn-ref')
  await p.keyboard.press('r')
  await settle(p)
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'btn-ref')
  await p.locator('#flip-right').focus()
  await p.keyboard.press('t')
  await settle(p)
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'flip-right')

  // Switching to side mode while a hidden flip-bar button is focused restores focus to a visible viewport.
  await p.keyboard.press('1')
  await settle(p)
  assert.equal(await p.evaluate(() => document.activeElement?.classList.contains('viewport')), true)

  // Hiding reference panel while focused on vp-ref in side mode restores focus to a visible candidate viewport.
  await p.locator('#vp-ref').focus()
  await p.keyboard.press('r')
  await settle(p)
  assert.equal(await p.locator('#panel-ref').isVisible(), false)
  assert.equal(await p.evaluate(() => document.activeElement?.classList.contains('viewport')), true)
  await p.keyboard.press('r')
  await settle(p)

  // Zooming and mode/flip/ref renders must not rewrite img src; only swap (S) may update src.
  await p.keyboard.press('0')
  await p.keyboard.press('o')
  await settle(p)
  assert.equal(await p.evaluate(() => window.__srcMutations), 0, 'non-swap renders must not reassign img src')
  const beforeSwap = await p.evaluate(() => [
    document.getElementById('img-left').getAttribute('src'),
    document.getElementById('img-right').getAttribute('src'),
  ])
  await p.keyboard.press('s')
  await settle(p)
  const afterSwap = await p.evaluate(() => [
    document.getElementById('img-left').getAttribute('src'),
    document.getElementById('img-right').getAttribute('src'),
  ])
  assert.equal(await p.evaluate(() => window.__srcMutations), 2, 'swap must update both candidate image srcs once')
  assert.equal(afterSwap[0], beforeSwap[1])
  assert.equal(afterSwap[1], beforeSwap[0])
  await p.keyboard.press('2')
  await p.keyboard.press('t')
  await settle(p)
  assert.equal(await p.evaluate(() => window.__srcMutations), 2, 'renders after swap must not rewrite img src again')

  assert.deepEqual(errors, [])
  console.log('PASS critique smoke (320x568 fit, 1280x810 sync/flip/ref/focus/src/zoom-out/modifiers, offline)')
} finally {
  await browser.close()
  rmSync(folder, { recursive: true, force: true })
}
