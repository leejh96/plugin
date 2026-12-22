import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { inspect } from '../integrations/playwright/index.mjs'
import { sampleTokens } from '../scripts/analysis/tokens.mjs'
import { comparePatterns, samplePatterns } from '../scripts/analysis/patterns.mjs'

const screen = (overrides = {}) => ({
  viewport: [800, 600], truncated: false,
  signals: { card: { count: 3 }, badge: { count: 3 } },
  layout: [
    { kind: 'heading', box: [10, 20, 400, 60] },
    { kind: 'panel', box: [10, 100, 400, 120] },
    { kind: 'action', box: [30, 160, 120, 40] },
  ],
  ...overrides,
})

test('same body structure permits small label variation, distinguishes changed work areas', () => {
  const b = screen({ signals: { card: { count: 5 } } })
  b.layout[2].box[2] += 8
  const c = screen({ signals: {} })
  c.layout[1].box[0] += 160
  const result = comparePatterns([screen(), b, c])
  assert.deepEqual(result.shared, [{ signal: 'card', screens: [1, 2] }])
  assert.deepEqual(result.pairs[0], { screens: [1, 2], layout: 'similar', common: ['card'], differences: ['badge'] })
  assert.deepEqual(result.pairs.map(p => p.layout), ['similar', 'different', 'different'])
  c.layout = screen().layout
  c.layout[1].kind = 'form'
  assert.equal(comparePatterns([c, screen()]).pairs[0].layout, 'different')
})

test('empty, partial, inconsistent or malformed observations cannot establish layout reuse', () => {
  assert.equal(comparePatterns([]).screens, 0)
  assert.deepEqual(comparePatterns([screen()]).pairs, [])
  for (const sample of [null, {}, screen({ layout: [] }), screen({ truncated: true, signals: {} }),
    screen({ layout: Array(3).fill(screen().layout[0]) }), screen({ layout: new Array(3) })]) {
    const pair = comparePatterns([screen(), sample]).pairs[0]
    assert.equal(pair.layout, 'insufficient')
    assert.deepEqual(pair.differences, [])
  }
  const resized = screen({ viewport: [390, 844] })
  assert.equal(comparePatterns([screen(), resized]).pairs[0].layout, 'viewport-mismatch')
  assert.throws(() => comparePatterns(Array(33)), /32/)
  const poison = screen({ signals: { PRIVATE: { count: 10 }, badge: { count: 'PRIVATE' } } })
  assert.doesNotMatch(JSON.stringify(comparePatterns([poison, poison])), /PRIVATE|score/i)
})

test('browser sampler isolates content, semantic exceptions, clipping and bounds', {
  skip: process.env.DM_PATTERN_BROWSER !== '1',
}, async t => {
  const status = await inspect(process.env.DESIGN_MASTER_HOME || join(homedir(), '.design-master'))
  assert.ok(status.ready)
  const { chromium } = createRequire(join(status.root, 'package.json'))('playwright')
  const browser = await chromium.launch({ executablePath: status.browser, headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const cards = '<article><span>PRIVATE</span></article>'.repeat(5)
  const style = '<style>article,span{background:linear-gradient(red,blue);border-radius:12px}' +
    'article{width:180px;height:70px} span{display:inline-block;padding:2px}</style>'
  const html = style + '<nav>PRIVATE</nav><main id="PRIVATE"><h1>PRIVATE</h1>' + cards +
    '<p>' + 'PRIVATE '.repeat(20) + '</p><input value="PRIVATE"><div contenteditable>' + cards + '</div>' +
    '<div style="overflow:hidden;height:0">' + cards + '</div></main>'
  await page.setContent(html)
  const first = await page.evaluate(samplePatterns)
  assert.equal(first.signals.card.count, 5)
  const survey = await page.evaluateHandle(sampleTokens, { share: true })
  try {
    assert.deepEqual(await page.evaluate(samplePatterns, survey), first)
    await page.evaluate(() => { document.querySelector('article').style.transform = 'translateX(200vw)' })
    assert.deepEqual(await page.evaluate(samplePatterns, survey), await page.evaluate(samplePatterns))
  } finally {
    await survey.dispose()
    await page.setContent(html)
  }
  assert.equal(first.signals.rounded.count, 5)
  assert.equal(first.signals.gradient.count, 10)
  assert.equal(first.signals.badge.count, 5)
  assert.equal(first.signals.longCopy.count, 1)
  assert.equal(first.signals.card.examples.length, 4)
  assert.equal(first.context.shell, 1)
  assert.doesNotMatch(JSON.stringify(first), /PRIVATE|score/i)
  await page.setContent(html.replaceAll('PRIVATE', 'CHANGED'))
  const second = await page.evaluate(samplePatterns)
  assert.equal(comparePatterns([first, second]).pairs[0].layout, 'similar')
  for (const [region, markup] of [
    ['list', '<ul><li>' + cards + '</li></ul>'],
    ['list', '<table><tr><td>' + cards + '</td></tr></table>'],
    ['selection', '<div aria-selected="false">' + cards + '</div>'],
    ['meaning', '<div role="status">' + cards + '</div>'],
    ['shell', '<div><header>' + cards + '</header></div>'],
  ]) {
    await page.setContent(style + markup)
    const sample = await page.evaluate(samplePatterns)
    assert.ok(sample.context[region] > 0)
    assert.deepEqual(sample.signals, {})
    assert.deepEqual(sample.layout, [])
  }
  await page.setContent(style + '<button><span>action</span></button>'.repeat(3))
  assert.deepEqual((await page.evaluate(samplePatterns)).signals, {})
  const panels = 'div{width:200px;height:80px;border-radius:12px;'
  const observed = []
  for (const css of [
    'background:rgba(255,255,255,0)',
    'background:color(srgb 1 0 0 / 0)',
    'border:1px solid transparent;box-shadow:0 1px 3px #fff0',
    'background:linear-gradient(transparent,rgba(255,255,255,0))',
    'background:rgba(0,0,0,0.1)',
    'background:color(srgb 1 0 0 / 0.3)',
    'background:transparent;border:1px solid black',
    'background:transparent;box-shadow:0 1px 3px black',
  ]) {
    await page.setContent('<style>' + panels + css + '}</style>' + '<div></div>'.repeat(3))
    const { signals } = await page.evaluate(samplePatterns)
    observed.push([signals.card?.count, signals.rounded?.count].filter(Boolean))
  }
  const badges = []
  for (const link of [
    '<a href="#"><span>Go to</span></a>',
    '<div role="link"><b><span>Go to</span></b></div>',
    '<a href="#">Go to <span>New</span></a>',
    '<a href="#"><b>Go to</b><span>New</span></a>',
  ]) {
    await page.setContent('<style>span{background:black;color:white;border-radius:8px}</style>' + link.repeat(3))
    badges.push((await page.evaluate(samplePatterns)).signals.badge?.count ?? 0)
  }
  assert.deepEqual({ observed, badges }, {
    observed: [[], [], [], [], [3, 3], [3, 3], [3, 3], [3, 3]], badges: [0, 0, 3, 3],
  })
  await page.setContent('<b hidden></b>'.repeat(2501))
  const limited = await page.evaluate(samplePatterns)
  assert.equal(limited.scanned, 2500)
  assert.equal(limited.truncated, true)
})
