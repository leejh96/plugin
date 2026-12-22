import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { inspect } from '../integrations/playwright/index.mjs'
import { writeDirections } from '../scripts/analysis/directions.mjs'
import { make } from '../scripts/analysis/feedback.mjs'
import { encodePng } from '../scripts/analysis/png.mjs'

const env = await inspect(process.env.DESIGN_MASTER_HOME || join(homedir(), '.design-master'))
if (!env.ready) throw Error(env.action)
const { chromium } = createRequire(import.meta.url)(join(env.root, 'node_modules/playwright'))
const browser = await chromium.launch({ executablePath: env.browser, headless: true })
const folder = mkdtempSync(join(tmpdir(), 'dm-feedback-'))
const cli = fileURLToPath(new URL('../scripts/analysis/feedback.mjs', import.meta.url))
try {
  const task = '반납일 연장 <script>throw Error()</script>'
  const cases = {}
  for (const [name, width, height] of [['desktop', 980, 560], ['phone', 390, 844]]) {
    cases[name] = [20, 50].map(r => {
      const file = name + r + '.png'
      const data = Buffer.alloc(width * height * 4, Buffer.from([r, 80, 80, 255]))
      writeFileSync(join(folder, file), encodePng({ width, height, data }))
      return file
    })
  }
  const manifest = join(folder, 'cases.json')
  writeFileSync(manifest, JSON.stringify({ cases }))
  const { public: dir } = writeDirections(manifest, join(folder, 'blind'))
  const review = make(dir, task, join(folder, 'form'))
  const errors = []
  const responses = []
  for (const width of [320, 390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 700 }, offline: true })
    page.setDefaultTimeout(5000)
    page.on('pageerror', err => errors.push(err.message))
    page.on('request', req => { if (!req.url().startsWith('file:')) errors.push(req.url().slice(0, 100)) })
    await page.goto(pathToFileURL(review.page).href)
    assert.equal(await page.locator('h1').innerText(), task)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
    const preview = page.getByRole('button', { name: '시안 A desktop 원본 크기' })
    assert.equal(await page.getByRole('combobox', { name: '과제를 보고 느낀 점' }).count(), 4)
    assert.ok(await preview.evaluate(el => el.getBoundingClientRect().right <= innerWidth))
    await preview.press('Enter')
    assert.ok(await page.getByRole('dialog').isVisible())
    assert.equal(await page.locator('dialog img').evaluate(el => el.width), 980)
    const picture = page.getByRole('figure', { name: '원본 크기 보기' })
    assert.ok(await picture.evaluate(el => el === document.activeElement))
    await page.keyboard.press('End')
    await page.waitForFunction(() => document.querySelector('figure').scrollTop > 0)
    await picture.evaluate(el => el.scrollLeft = el.scrollWidth)
    if (width < 980) assert.ok(await picture.evaluate(el => el.scrollLeft > 0))
    await page.keyboard.press('Escape')
    assert.ok(await preview.evaluate(el => el === document.activeElement))
    await page.getByRole('button', { name: '시안 B desktop 원본 크기' }).click()
    assert.deepEqual(await picture.evaluate(el => [el.scrollLeft, el.scrollTop, el === document.activeElement]), [0, 0, true])
    await page.getByRole('button', { name: '닫기' }).click()
    const field = name => page.locator('[name="' + name + '"]')
    const save = page.getByRole('button', { name: '응답 파일 저장' })
    for (const label of ['A-desktop', 'A-phone', 'B-desktop', 'B-phone']) {
      await field(label + '-first').fill('반납일')
      await field(label + '-action').fill('버튼 선택')
      await field(label + '-status').selectOption(label === 'B-phone' ? 'blocked' : 'clear')
    }
    await field('choice').selectOption('A')
    await field('role').selectOption('synthetic')
    await field('reason').fill('연장 여부 확인')
    assert.ok(await field('B-desktop-issue').isHidden())
    await field('B-phone-issue').fill('  ')
    await save.click()
    assert.ok(await field('B-phone-issue').evaluate(el => el.matches(':invalid') && document.activeElement === el))
    await field('B-phone-issue').fill('연장 뒤의 날짜가 모호함')
    const download = page.waitForEvent('download')
    await save.click()
    const target = join(folder, 'answer-' + width + '.json')
    await (await download).saveAs(target)
    responses.push(target)
    await page.close()
  }
  const output = execFileSync(process.execPath, [cli, 'collect', review.manifest, ...responses])
  const { groups } = JSON.parse(output)
  assert.equal(groups.synthetic.counts.A, 3)
  assert.equal(groups.synthetic.responses[0].observations.B.phone.issue, '연장 뒤의 날짜가 모호함')
  assert.equal(groups.synthetic.responses[0].observations.B.desktop.status, 'clear')
  assert.equal(groups.expert.responses.length + groups.user.responses.length, 0)
  assert.deepEqual(errors, [])
  console.log('Offline feedback, zoom, focus, validation, export and collection passed at 320, 390 and 1280px')
} finally {
  await browser.close()
  rmSync(folder, { recursive: true, force: true })
}
