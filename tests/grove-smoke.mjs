// Offline WebGL test with the existing Playwright runtime. No downloads or persistent profile.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { inspect } from '../integrations/playwright/index.mjs'
import { auditGrove } from '../scripts/analysis/grove.mjs'
import { decodePng } from '../scripts/analysis/png.mjs'

const env = await inspect(process.env.DESIGN_MASTER_HOME || join(homedir(), '.design-master'))
if (!env.ready) throw Error(env.action)
const { chromium } = createRequire(import.meta.url)(join(env.root, 'node_modules/playwright'))
const browser = await chromium.launch({
  executablePath: env.browser, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const url = new URL('../examples/grove.html', import.meta.url).href

// Specific to the pink tree in this scene. A changed screenshot alone can hide a blocked camera.
function flowerCoverage(png) {
  const { width, height, data } = decodePng(png)
  let n = 0
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]]
    if (r > 120 && r > 1.4 * g && b > 0.68 * g) n++
  }
  return n / (width * height)
}

try {
  const p = await browser.newPage({
    viewport: { width: 1366, height: 768 }, offline: true, reducedMotion: 'reduce',
  })
  const errors = []
  p.on('pageerror', e => errors.push(e.message))
  p.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  const snapshot = () => p.evaluate(() => window.groveSnapshot())
  await p.goto(url + '?fault=1')
  const bad = auditGrove(await snapshot())
  assert.equal(bad.routes.static, 1)
  assert.equal(bad.routes.examples[0].plant, 'pine-1')
  assert.equal(bad.zones.samples[0].flag, 'sparse')
  assert.equal(bad.blocked, true)

  await p.goto(url)
  assert.equal(await p.getAttribute('#wind', 'aria-pressed'), 'false')
  const normal = await snapshot()
  assert.equal(normal.plants.length, 16)
  const clear = auditGrove(normal)
  assert.equal(clear.routes.status, 'clear')
  assert.equal(clear.performance.status, 'clear')
  assert.equal(clear.zones.status, 'within-range')
  assert.equal(clear.zones.samples[0].count, 4)
  const initial = await p.screenshot()
  assert.ok(flowerCoverage(initial) > 0.05)
  assert.ok(initial.equals(await p.screenshot()))
  const age = p.locator('#age')
  await age.press('Home')
  await age.press('PageUp')
  assert.equal(await p.textContent('output'), '10%')
  assert.ok(flowerCoverage(await p.screenshot()) < 0.03)
  await age.press('End')
  await p.mouse.move(35, 270)
  await p.mouse.down()
  await p.mouse.move(663, 247, { steps: 5 })
  await p.mouse.up()
  await p.mouse.wheel(0, -91)
  const back = await p.screenshot()
  assert.ok(!back.equals(initial))
  assert.ok(flowerCoverage(back) > 0.05, 'Rear inspection view lost the tree')
  assert.deepEqual((await snapshot()).plants, normal.plants)
  await p.click('#home')
  await p.mouse.move(5, 30)
  assert.ok(initial.equals(await p.screenshot()))
  await p.click('#wind')
  const moving = await p.screenshot()
  await p.waitForTimeout(350)
  assert.ok(!moving.equals(await p.screenshot()))
  await p.setViewportSize({ width: 1920, height: 1080 })
  assert.ok(flowerCoverage(await p.screenshot()) > 0.05)
  assert.equal(auditGrove(await snapshot()).blocked, false)
  assert.deepEqual(errors, [])
  console.log('Grove smoke passed', normal.views[0], 'rear coverage', flowerCoverage(back))
} finally {
  await browser.close()
}
