import { test } from 'node:test'
import assert from 'node:assert/strict'
import { plan } from '../scripts/capture.mjs'
import { assessMeasure } from '../scripts/analysis/dom.mjs'

const job = (measure) => plan('http://127.0.0.1/', '400x768', [{ measure }])
const selector = '#save'
test('measure accepts local selectors and strictly typed assertions', () => {
  assert.deepEqual(job({ selector }).steps, [{ measure: { selector } }])
  job({
    selector,
    relativeTo: '#cancel',
    expect: { visible: true, centerY: -2, gapX: 0.125, viewport: 'inside', color: 'rgb(0, 0, 0)' },
  })
  for (const invalid of [
    null, false, [], {}, { selector: ' ' }, { selector: 'a'.repeat(201) }, { selector, code: 'bad' },
    { selector, relativeTo: selector }, { selector, relativeTo: '' }, { selector, relativeTo: null },
    ...[null, -1, Infinity, 4097, '1'].map((tolerance) => ({ selector, tolerance })),
    ...[
      {}, [], null, true, { width: -1 }, { width: '20px' }, { y: NaN }, { disabled: 0 }, { pointerHit: 'visible' },
      { viewport: true }, { centerY: 2 }, { content: 'secret' }, { backgroundImage: 'url()' }, { '--token': 'x' },
      { toString: 'x' }, { fontSize: 14 }, { paddingTop: '' }, { visibile: false },
    ].map((expect) => ({ selector, expect })),
  ]) assert.throws(() => job(invalid), /measure/)
})

test('measure compares signed distances inclusively and never coerces missing observations', () => {
  const spec = { selector, relativeTo: '#cancel', expect: { centerY: -1, visible: true, fontSize: '12px' } }
  const actual = { centerY: -1.5, visible: true, fontSize: '12px' }
  assert.equal(assessMeasure(2, spec, { actual }).status, 'passed')
  assert.deepEqual(assessMeasure(2, { ...spec, tolerance: 0 }, { actual }).failures, ['centerY'])
  assert.deepEqual(assessMeasure(2, spec, { actual: { centerY: null, visible: false, fontSize: '12.1px' } }).failures,
    ['centerY', 'visible', 'fontSize'])
  assert.equal(assessMeasure(1, { selector }, { actual }).status, 'measured')
  assert.equal(assessMeasure(1, { selector }, { error: 'selector:missing' }).status, 'failed')
})

test('malformed measurements fail closed without exposing page contents', () => {
  for (const result of [null, {}, { actual: {} }, { actual: { width: 'text' } }, { error: 'secret' }, { actual: { name: 'secret' } }])
    assert.deepEqual(assessMeasure(1, { selector }, result), { step: 1, status: 'failed', error: 'invalid-observation' })
})
