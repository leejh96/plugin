import test from 'node:test'
import assert from 'node:assert/strict'
import { plan } from '../scripts/capture.mjs'
import { validateCopy, captureAndRestore } from '../scripts/analysis/copy.mjs'

const valid = { name: 'help', selector: '[data-note="표시"]' }
const job = (...steps) => plan('http://localhost/', '390x844', steps)

test('inventory reserves its capture without accepting arbitrary selectors or paths', () => {
  assert.equal(job({ inventory: 'first' }).steps.length, 1)
  for (const inventory of ['final', '../first', '', {}, false]) assert.throws(() => job({ inventory }))
  assert.throws(() => job({ inventory: 'first' }, { shot: 'first' }), /reserved/)
  assert.throws(() => job({ copy: valid }, { inventory: 'help-masked' }), /reserved/)
})

test('masked screenshot failure still restores the page and preserves both errors if restoration fails', async () => {
  let attempts = 0
  const failedShot = async () => { throw Error('shot interrupted') }
  await assert.rejects(captureAndRestore(failedShot, async () => {
    attempts++
    return { restored: true }
  }), /shot interrupted/)
  await assert.rejects(captureAndRestore(failedShot, async () => {
    attempts++
    throw Error('page closed')
  }), (error) => error instanceof AggregateError && error.errors.length === 2 && /shot interrupted.*page closed/.test(error.message))
  assert.equal(attempts, 2)
  await assert.rejects(captureAndRestore(async () => {}, async () => ({})), /lost during capture/)
})

test('copy comparison reserves each filename in both orders before browser startup', () => {
  const labels = validateCopy(valid)
  assert.deepEqual(labels, ['help-original', 'help-masked', 'help-restored'])
  for (const shot of labels) {
    assert.throws(() => job({ shot }, { copy: valid }), /reserved/)
    assert.throws(() => job({ copy: valid }, { shot }), /reserved/)
  }
  assert.throws(() => job({ copy: valid }, { copy: valid }), /reserved/)
  assert.equal(job({ shot: 'help' }, { copy: valid }, { key: 'Tab' }).steps.length, 3)
})

test('copy comparison rejects malformed and unsafe names, oversize requests and unknown options', () => {
  for (const copy of [null, [], true, {}, { ...valid, name: 1 }, { ...valid, name: '../oops' },
    { ...valid, selector: '  ' }, { ...valid, selector: 'x'.repeat(201) }, { ...valid, apply: true }])
    assert.throws(() => job({ copy }), /Expected copy/)
  assert.throws(() => plan('http://localhost/', '4096x2161', [{ copy: valid }]), /pixel limit/)
  assert.equal(plan('http://localhost/', '4096x2160', [{ copy: valid }]).height, 2160)
  assert.equal(plan('http://localhost/', '4096x4096', [{ shot: 'game' }]).height, 4096)
})
