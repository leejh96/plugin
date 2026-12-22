import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { compareFrames, figmaFrame, sampleFrame, validateFrame, validateTargets } from '../scripts/analysis/parity.mjs'

const id = 'title'
const box = { id, x: 20, y: 10, width: 100, height: 32 }
const frame = (...elements) => ({ width: 320, height: 640, elements })
const reference = frame(box)
const mapping = [{ id, nodeId: '1:2' }]
const text = {
  id: '1:2', type: 'TEXT', name: 'private', characters: 'secret',
  absoluteBoundingBox: { x: -280, y: 1010, width: 100, height: 32 },
  style: { fontFamily: 'My Font', fontWeight: 600, fontSize: 24, letterSpacing: 0, lineHeightPx: 32 },
  fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 0.5 }],
}
const root = {
  id: '1:0', type: 'FRAME', absoluteBoundingBox: { x: -300, y: 1000, width: 320, height: 640 },
  children: [{ id: '1:1', type: 'GROUP', children: [text] }],
}

test('compare by ID with inclusive limits, signed deltas and maximum channel differences', () => {
  const first = frame({ ...box, color: [255, 1, 2, 128], fontWeight: 500 }, { ...box, id: 'gone' })
  const second = frame({ ...box, id: 'new' }, { ...box, color: [251, 1, 2, 128], x: 21, width: 98, fontWeight: 501 })
  const { status, differences } = compareFrames(first, second, { tolerance: { style: 10 } })
  assert.equal(status, 'failed')
  assert.deepEqual(differences.map((d) => [d.field, d.delta]), [
    ['width', -2], ['color', 4], ['fontWeight', 1], ['missing', undefined], ['extra', undefined],
  ])
  assert.equal(compareFrames(first, second, { tolerance: { color: 4, size: 2 } }).differences.length, 3)
  assert.equal(compareFrames(reference, { ...reference, width: 322 }).differences[0].id, '$frame')
})

test('exceptions require a specific actual value and cannot hide unverified data', () => {
  const opts = { exceptions: [{ id, field: 'x', reason: 'responsive', approved: 30 }] }
  const result = compareFrames(reference, frame({ ...box, x: 30 }), opts)
  assert.equal(result.status, 'passed')
  assert.equal(result.exceptions[0].reason, 'responsive')
  assert.equal(compareFrames(reference, frame({ ...box, x: 31 }), opts).status, 'failed')
  assert.equal(compareFrames(reference, frame({ ...box, x: null }), opts).status, 'unverified')
  assert.equal(compareFrames(reference, frame({ id, error: 'missing' })).status, 'failed')
  assert.equal(compareFrames(reference, frame({ id, error: 'multiple' })).status, 'unverified')
  assert.equal(compareFrames(frame({ ...box, opacity: 1 }), reference).status, 'unverified')
})

test('reject malformed or unbounded local data without echoing inputs', () => {
  const target = { id, selector: '#private' }
  assert.deepEqual(validateTargets([target]), [target])
  for (const bad of [[], [target, target], [null], [box], [{ id, selector: 'x'.repeat(201) }], Array(129)])
    assert.throws(() => validateTargets(bad), (e) => !e.message.includes('private'))
  for (const bad of [null, frame(box, box), frame({ ...box, width: -1 }), frame({ ...box, color: 'red' }),
    frame({ ...box, selector: 'secret' }), frame({ ...box, fontFamily: 'private' }), frame({ id, error: 'secret' })])
    assert.throws(() => validateFrame(bad), /parity/)
  for (const bad of [{ extra: 1 }, { tolerance: { size: Infinity } }, { tolerance: { style: -1 } },
    { exceptions: [{ id, field: 'x', reason: 'approved' }] }, { exceptions: [{ id, field: 'x', approved: 30 }] }])
    assert.throws(() => compareFrames(reference, reference, bad), /parity/)
})

test('standalone browser sampler matches nested Figma text relative to frame origin and keeps selectors private', async () => {
  const targets = [{ id, selector: '#private' }]
  const actual = await runInNewContext('(' + sampleFrame.toString() + ')(targets)', {
    targets, innerWidth: 320, innerHeight: 640, crypto, TextEncoder,
    document: { querySelectorAll: () => [{}] },
    Element: { prototype: { getBoundingClientRect: () => box } },
    getComputedStyle: () => ({
      visibility: 'visible', color: 'rgba(255, 0, 0, 0.5)', fontSize: '24px', fontWeight: '600',
      fontStyle: 'normal', lineHeight: '32px', letterSpacing: 'normal', fontFamily: '"My Font", sans-serif', opacity: '1',
    }),
  })
  const ref = figmaFrame(root, mapping)
  assert.equal(compareFrames(ref, actual).status, 'passed')
  assert.equal(compareFrames(ref, frame({ ...ref.elements[0], fontStyle: 'italic' })).status, 'failed')
  assert.doesNotMatch(JSON.stringify([actual, ref]), /private|secret|1:2|my font/i)
})

test('Figma unsupported, hidden, mixed and missing values stay unverified', () => {
  for (const child of [null, { ...text, absoluteBoundingBox: null }, { ...text, visible: false }, { ...text, type: 'VECTOR' },
    { ...text, characterStyleOverrides: [0, 2] }, { ...text, fills: [{ type: 'GRADIENT_LINEAR' }] },
    { ...text, rotation: 1 }, { ...text, style: {} }]) {
    const ref = figmaFrame({ ...root, children: child ? [child] : [] }, mapping)
    assert.equal(compareFrames(ref, ref).status, 'unverified')
  }
  const rectangle = { ...text, type: 'RECTANGLE', cornerRadius: 4 }
  const ref = figmaFrame({ ...root, children: [rectangle] }, mapping)
  assert.deepEqual(ref.elements[0], { ...box, opacity: 1, radius: 4, backgroundColor: [255, 0, 0, 128] })
  assert.throws(() => figmaFrame({ ...root, children: [text, text] }, mapping), /Figma/)
  assert.throws(() => figmaFrame({ ...root, absoluteBoundingBox: null }, mapping), /Figma/)
  assert.throws(() => figmaFrame(root, [...mapping, { id: 'two', nodeId: '1:2' }]), /parity/)
})

test('different selectors for the same element cannot verify two distinct IDs', async () => {
  const node = {}
  const targets = validateTargets([{ id, selector: 'h1' }, { id: 'second', selector: '#private' }])
  const result = await runInNewContext('(' + sampleFrame.toString() + ')(targets)', {
    targets, innerWidth: 320, innerHeight: 640,
    document: { querySelectorAll: () => [node] },
    Element: { prototype: { getBoundingClientRect: () => box } },
    getComputedStyle: () => ({ visibility: 'hidden' }),
  })
  assert.equal(validateFrame(result).elements.every((row) => row.error === 'multiple'), true)
})
