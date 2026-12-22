import assert from 'node:assert/strict'
import test from 'node:test'
import { plan } from '../scripts/capture.mjs'
import { assessAudit } from '../scripts/analysis/audit.mjs'
import { prepare } from '../scripts/analysis/replay.mjs'

const url = 'http://localhost:3000/'
const audit = { selector: '.private', count: 2 }
const job = args => plan(url, '400x400', [{ audit: { ...audit, ...args } }])

test('component checks are explicit and validated before replay', () => {
  const steps = job({ axis: 'column', minGap: 8, align: 'start', tolerance: 0,
    reference: '#ref', match: ['height', 'fontFamily'], state: { checked: true }, hit: true }).steps
  assert.equal(prepare(url, { version: 1, cases: [{ id: 'one', steps, size: '400x400' }] }).jobs.length, 1)
  for (const bad of [
    { count: 0 }, { count: 65 }, { count: '1' }, { selector: '' }, { minimum: 1 }, { hit: false },
    { minWidth: -1 }, { minHeight: NaN }, { minContrast: 22 }, { minFont: '16' }, { fit: null },
    { reference: '#ref' }, { match: [] }, { match: ['backgroundImage'], reference: '#ref' },
    { reference: audit.selector, match: ['width'] }, { reference: '#a', match: ['width','width'] },
    { state: {} }, { state: { required: 1 } }, { state: { text: true } },
    { axis: 'row' }, { align: 'left', axis: 'column' }, { axis: 'row', count: 1, gap: 0 },
    { gap: 0 }, { axis: 'column', minGap: 12, gap: 12 }, { tolerance: 1 }, { axis: 'row', gap: 0, tolerance: 5 },
  ]) assert.throws(() => job(bad), /Invalid component audit/)
})

test('audit returns only rule information and rejects missing or malformed evidence', () => {
  const failure = { rule: 'minHeight', item: 2, actual: 34 }
  for (const bad of [null, {}, { count: 2, failures: [], error: 'unsupported' }, { count: 1, failures: [] }, { count: 2 }, { error: '.private' },
    ...[{ ...failure, item: 0 }, { ...failure, actual: '.private' }, { ...failure, text: '.private' },
      { ...failure, rule: '.private' }].map(value => ({ count: 2, failures: [value] }))]) {
    const result = assessAudit(1, audit, bad)
    assert.equal(result.status, 'failed')
    assert.doesNotMatch(JSON.stringify(result), /private/)
  }
  const result = failures => assessAudit(1, audit, { count: 2, failures })
  assert.equal(result([]).status, 'passed')
  assert.equal(result([failure]).status, 'failed')
  assert.equal(assessAudit(2, audit, { count: 0, error: 'count' }).count, 0)
})
