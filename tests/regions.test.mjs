import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { encodePng } from '../scripts/analysis/png.mjs'
import { checkRegions } from '../scripts/analysis/regions.mjs'

function image(width = 5, height = 3) {
  return { width, height, data: Buffer.alloc(width * height * 4, 255) }
}
function paint(frame, x, y, rgba = [0, 0, 0, 255]) {
  frame.data.set(rgba, 4 * (y * frame.width + x))
  return frame
}
const badge = { name: '배지', x: 1, y: 0, width: 2, height: 2 }
const icon = { name: 'icon-2', x: 3, y: 1, width: 2, height: 2 }

test('adjacent targets include the far image corner and protect even a single pixel elsewhere', () => {
  const original = image()
  const updated = paint(paint(image(), 1, 1), 4, 2)
  const good = checkRegions(original, updated, [badge, icon])
  assert.equal(good.matched, true)
  assert.deepEqual(good.targets.map((t) => t.firstChange), [{ x: 1, y: 1 }, { x: 4, y: 2 }])
  assert.deepEqual(good.outside, { changedPixels: 0, firstChange: null })
  const leak = checkRegions(original, paint(updated, 2, 2), [badge, icon])
  assert.equal(leak.matched, false)
  assert.deepEqual(leak.outside, { changedPixels: 1, firstChange: { x: 2, y: 2 } })
})

test('a missing change, wrong change and outside leak are all reported together', () => {
  const target = paint(paint(image(), 1, 0), 3, 2)
  const edited = paint(paint(image(), 2, 1), 3, 0)
  const result = checkRegions(image(), edited, [badge, icon], { reference: target })
  assert.equal(result.matched, false)
  assert.deepEqual(result.missing, [icon.name])
  assert.deepEqual(result.mismatched, [badge.name, icon.name])
  assert.deepEqual(result.targets[0].reference, { mismatchedPixels: 2, firstMismatch: { x: 1, y: 0 } })
  assert.deepEqual(result.outside.firstChange, { x: 3, y: 0 })
  const right = paint(paint(image(), 1, 0), 3, 2)
  assert.equal(checkRegions(image(), right, [badge, icon], { reference: paint(target, 0, 0) }).matched, true)
  assert.equal(checkRegions(image(), right, [badge, icon], { reference: edited }).matched, false)
  assert.equal(checkRegions(right, right, [badge, icon], { reference: right }).matched, false)
})

test('alpha changes are visible even for black ink, hidden RGB is ignored and threshold is strict', () => {
  const a = paint(image(), 2, 1, [0, 0, 0, 0])
  const b = paint(image(), 2, 1, [255, 255, 255, 0])
  const check = (threshold) => checkRegions(a, b, [badge], { threshold }).matched
  assert.equal(check(0), false)
  paint(b, 2, 1, [0, 0, 0, 1])
  assert.equal(check(0), true)
  assert.equal(check(1), false)
  paint(a, 2, 1, [0, 0, 0, 85])
  paint(b, 2, 1, [0, 6, 0, 85])
  assert.equal(check(2), false)
  paint(b, 2, 1, [0, 7, 0, 85])
  assert.equal(check(2), true)
  assert.equal(check(3), false)
})

test('invalid targets, images and thresholds never produce a passing verdict', () => {
  const src = image()
  for (const regions of [
    [], [null], [badge, { ...icon, name: badge.name }], [icon, { ...badge, x: 2 }],
    [badge, { ...icon, name: badge.name.normalize('NFD') }],
    ...[{ x: -1 }, { y: 1.2 }, { width: 0 }, { height: 4 }, { name: ' ' }, { name: 'a,b' }].map((opt) => [
      { ...badge, ...opt },
    ]),
  ]) assert.throws(() => checkRegions(src, src, regions))
  for (const invalid of [null, {}, image(3, 5), { ...src, data: Buffer.alloc(4) }]) {
    assert.throws(() => checkRegions(src, invalid, [badge]))
    assert.throws(() => checkRegions(src, src, [badge], { reference: invalid }))
  }
  for (const threshold of [-1, 255, 0.01, '0', null, NaN])
    assert.throws(() => checkRegions(src, src, [badge], { threshold }), /threshold/)
})

test('64 independent single-pixel targets work and the 65th is rejected', () => {
  const src = image(65, 1), out = image(65, 1)
  const targets = Array.from({ length: 65 }, (_, x) => ({ x, y: 0, width: 1, height: 1, name: String(x) }))
  for (let x = 0; x < 64; x++) paint(out, x, 0)
  assert.equal(checkRegions(src, out, targets.slice(0, 64), { threshold: 254 }).matched, true)
  assert.throws(() => checkRegions(src, out, targets), /64/)
})

test('regions CLI returns JSON status 0, 1 or 2 and only reads its inputs', (t) => {
  const cli = fileURLToPath(new URL('../scripts/analysis/regions.mjs', import.meta.url))
  const dir = mkdtempSync(join(tmpdir(), 'dm region '))
  const files = ['1 전.png', '2 후.png', '3 승인.png'].map((f) => join(dir, f))
  const [a, b, c] = files
  const frames = [image(), paint(paint(image(), 1, 0), 4, 1), paint(paint(image(), 1, 0), 3, 1)].map(encodePng)
  t.after(() => {
    for (const file of files) unlinkSync(file)
    rmdirSync(dir)
  })
  files.forEach((path, i) => writeFileSync(path, frames[i]))
  function run(code, ...args) {
    const result = spawnSync(process.execPath, [cli, a, b, ...args], { encoding: 'utf8', cwd: dir })
    assert.equal(result.status, code, result.stdout + result.stderr)
    return JSON.parse(result.stdout)
  }
  const args = ['--region', '배지,1,0,2,2', '--region', 'icon-2,3,1,2,2']
  assert.equal(run(0, ...args, '--threshold', '0', '--reference', b).matched, true)
  assert.deepEqual(run(1, ...args, '--reference', c).mismatched, ['icon-2'])
  assert.deepEqual(run(1, ...args.slice(0, 2)).outside.firstChange, { x: 4, y: 1 })
  for (const invalid of [
    [], ['--region', 'a,1,,2,3'], ['--region', 'a,1,0,2,3,'], [...args, '--threshold', '1.5'],
    [...args, '--threshold', '1', '--threshold', '3'], [...args, '--reference', b, '--reference', c],
    [...args, '--unexpected'], [...args, '--help'],
  ]) assert.ok(run(2, ...invalid).error)
  assert.equal(readdirSync(dir).length, 3)
  files.forEach((path, i) => assert.deepEqual(readFileSync(path), frames[i]))
})
