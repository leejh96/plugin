import { test } from 'node:test'
import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { inspect } from '../integrations/playwright/index.mjs'
import { sampleTokens, summarizeTokens } from '../scripts/analysis/tokens.mjs'

const row = (style, state = 'default', kind = 'button') =>
  ({ kind, state, style, x: 0, y: 12, width: 32, height: 20 })
const sample = (...rows) => ({ rows, scanned: rows.length, truncated: false })

test('screen coverage outranks repeated siblings, with separate state and style evidence', () => {
  const common = row({ color: '#dddddd', paddingLeft: 12, paddingRight: 12 })
  const repeated = row({ paddingLeft: 12, color: '#111111', paddingRight: 12 })
  const result = summarizeTokens([
    sample(repeated, repeated, repeated, common, row({ color: '#abcdef' }, 'disabled')),
    sample(row({ paddingLeft: 12, paddingRight: 12, color: '#dddddd' }), row({ iconWidth: 12 }, 'default', 'icon')),
  ])
  assert.equal(result.status, 'review')
  assert.equal(result.limits.approvalRequired, true)
  const [button, disabled, icon] = result.components
  assert.equal(button.representative.count, 2)
  assert.equal(button.representative.scope, 'shared')
  assert.deepEqual(button.representative.evidence.map(p => [p.screen, p.row]), [[1, 4], [2, 1]])
  assert.deepEqual(button.variants[0].differences, ['color'])
  assert.equal(button.variants[0].scope, 'local')
  assert.deepEqual(disabled.changesFromDefault, ['color', 'paddingRight', 'paddingLeft'])
  assert.equal(icon.representative.scope, 'once')
  assert.equal(result.tokens.find(t => t.category === 'padding').count, 5)
  assert.equal(result.comparisons[0].shared, 2)
  assert.deepEqual(result.comparisons[0].afterOnly.examples, [{ category: 'iconWidth', value: 12 }])
  assert.equal(result.comparisons[0].beforeOnly.count, 2)
})

test('bounded lists expose omissions, ties and empty observations', () => {
  const rows = Array.from({ length: 23 }, (_, n) => row({ fontSize: 1 + n }))
  const result = summarizeTokens([sample(), sample(...rows)])
  assert.equal(result.screens[0].rows, 0)
  assert.equal(result.components[0].omittedVariants, 17)
  assert.equal(result.components[0].tied, true)
  assert.equal(result.tokens.length, 16)
  assert.equal(result.limits.omittedTokens, 7)
  assert.equal(result.comparisons[0].afterOnly.count, 23)
  assert.equal(result.comparisons[0].afterOnly.examples.length, 8)
})

test('rejects untrusted style strings, unknown keys, invalid counts and coordinates without quoting input', () => {
  const valid = row({ fontSize: 16 })
  for (const bad of [
    [], Array(65).fill(sample()), [sample(...Array(257).fill(valid))], [null], [{ ...sample(valid), scanned: 0 }],
    ...[row({ color: 'url(secret)' }), row({ fontFamily: 'secret' }), row({ fontSize: '16px' }),
      row({ constructor: 'secret' }), row({ fontSize: Infinity }), row({}), { ...valid, kind: 'secret' },
      { ...valid, state: 'secret' }, { ...valid, x: NaN }].map(item => [sample(item)]),
  ]) assert.throws(() => summarizeTokens(bad), { message: 'Invalid design token sample' })
  assert.ok(!JSON.stringify(summarizeTokens([sample({ ...valid, id: 'secret' })])).includes('secret'))
})

test('browser evaluation respects clipping and visibility, bounds samples and excludes private strings', async t => {
  if (process.env.DM_TEST_TOKENS !== '1') return t.skip('Set DM_TEST_TOKENS=1 with a prepared Playwright runtime')
  const runtime = await inspect(process.env.DESIGN_MASTER_HOME || join(homedir(), '.design-master'))
  assert.ok(runtime.ready)
  const { chromium } = createRequire(join(runtime.root, 'package.json'))('playwright')
  const browser = await chromium.launch({ executablePath: runtime.browser })
  try {
    const page = await browser.newPage({ viewport: { width: 400, height: 360 } })
    await page.setContent(`<!doctype html>
      <style>
        button { display:block; height:32px; color:#123456; padding:6px 12px; border:0;
          border-radius:8px; font:600 16px/22px secret; transition:color .2s, opacity .35s }
        button:disabled { color:#888 }
      </style>
      <div style="overflow:auto;height:32px"><button>secret</button><button disabled>secret</button></div>
      <div style="opacity:0"><button>secret</button></div>
      <button style="visibility:hidden">secret</button><button hidden style="display:none">secret</button>
      <form><input name="matches" value="secret"><input name="firstChild" type="hidden"></form>
      <a id="secret" href="/secret">secret</a>
      <svg width="20" height="20" fill="url(#secret)"><path d="M0 0h20v20z"/></svg>
      <button style="position:absolute;top:800px">secret</button>`)
    const before = await page.evaluate(sampleTokens)
    await page.evaluate(() => { document.querySelector('div').scrollTop = 32 })
    const after = await page.evaluate(sampleTokens)
    const summary = summarizeTokens([before, after])
    assert.ok(!JSON.stringify([before, after, summary]).includes('secret'))
    assert.deepEqual(before.rows.filter(r => r.kind === 'button').map(r => r.state), ['default'])
    assert.deepEqual(after.rows.filter(r => r.kind === 'button').map(r => r.state), ['disabled'])
    const button = before.rows.find(r => r.kind === 'button')
    assert.equal(button.style.color, '#123456')
    assert.equal(button.style.fontSize, 16)
    assert.equal(button.style.lineHeight, 22)
    assert.equal(button.style.fontWeight, 600)
    assert.equal(button.style.transitionMs, 350)
    assert.equal(before.rows.find(r => r.kind === 'icon').style.iconWidth, 20)
    assert.equal(summary.tokens.find(token => token.category === 'radius').count, 2)
    await page.setContent('<span style="position:absolute">secret</span>'.repeat(300) + '<button>secret</button>')
    const long = await page.evaluate(sampleTokens)
    assert.ok(long.truncated)
    assert.equal(long.rows.length, 256)
    assert.ok(long.rows.some(r => r.kind === 'button'))

    await page.setContent(`<!doctype html>
      <button role="tab" aria-selected="true">secret</button>
      <button role="switch" aria-checked="true">secret</button>
      <button role="secret" aria-pressed="true">secret</button>`)
    const roles = await page.evaluate(sampleTokens)
    const grouped = summarizeTokens([roles])
    assert.deepEqual(grouped.components.map(r => [r.kind, r.state]), [
      ['tab', 'selected'], ['toggle', 'selected'], ['button', 'selected'],
    ])
    await page.setContent('<!doctype html><style>html{background:#123456}</style><h1>secret</h1>')
    const root = await page.evaluate(sampleTokens)
    const palette = summarizeTokens([root])
    assert.equal(root.rows.find(r => r.kind === 'surface').style.backgroundColor, '#123456')
    assert.equal(palette.tokens.find(t => t.value === '#123456').count, 1)
    assert.ok(root.rows.some(r => r.kind === 'heading'))
    assert.ok(!JSON.stringify([roles, grouped, root, palette]).includes('secret'))
    await page.setContent('<!doctype html><style>body{margin:0}html{background:#123456}</style>' +
      '<span role="switch" aria-checked="true" style="position:fixed;color:red">on</span>')
    const fixed = await page.evaluate(sampleTokens)
    assert.equal(fixed.rows.find(r => r.kind === 'surface').style.backgroundColor, '#123456')
    assert.equal(fixed.rows.find(r => r.kind === 'toggle' && r.state === 'selected').style.color, '#ff0000')
  } finally {
    await browser.close()
  }
})
