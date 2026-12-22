import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { writeDirections } from '../scripts/analysis/directions.mjs'
import { crc, decodePng, encodePng } from '../scripts/analysis/png.mjs'

const cli = fileURLToPath(new URL('../scripts/analysis/directions.mjs', import.meta.url))
const read = (file) => decodePng(readFileSync(file))

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'dm directions-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const folder = join(root, '검수 자료')
  mkdirSync(folder)
  const manifest = join(folder, 'shots.json')
  const out = join(root, 'result')
  const save = (value) => writeFileSync(manifest, '\uFEFF' + JSON.stringify(value))
  function frame(file, rgba, width = 2, height = 2) {
    const data = Buffer.alloc(width * height * 4, Buffer.from(rgba))
    const png = encodePng({ width, height, data })
    const tag = Buffer.from('tEXtAuthor\0PRIVATE_AUTHOR')
    const chunk = Buffer.concat([Buffer.alloc(4), tag, Buffer.alloc(4)])
    chunk.writeUInt32BE(tag.length - 4)
    chunk.writeUInt32BE(crc(tag), chunk.length - 4)
    writeFileSync(join(folder, file), Buffer.concat([png.subarray(0, -12), chunk, png.subarray(-12)]))
    return file
  }
  return { root, folder, manifest, out, save, frame }
}

test('CLI keeps one permutation across sizes and strips metadata from every public image', (t) => {
  const { root, folder, manifest, out, save, frame } = setup(t)
  const cases = {
    wide: [30, 80, 120].map((r) => frame('secret-' + r + '.png', [r, 60, 10, 255], 1040, 20)),
    small: [10, 90, 220].map((g) => frame('익명 ' + g + '.png', [80, g, 120, 255], 5, 8)),
  }
  save({ cases })
  const result = spawnSync(process.execPath, [cli, manifest, '--out', out], { cwd: root, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  const summary = JSON.parse(result.stdout)
  assert.deepEqual(summary, { public: join(out, 'public'), mapping: join(out, 'mapping.json'), duplicates: [] })
  const { slots } = JSON.parse(readFileSync(summary.mapping))
  assert.deepEqual(Object.values(slots).map((slot) => slot.inputIndex).sort(), [0, 1, 2])
  assert.equal(readdirSync(summary.public).length, 10)
  for (const name of readdirSync(summary.public)) {
    assert.match(name, /^(small|wide)(-[ABC]|-gray)?\.png$/)
    const bytes = readFileSync(join(summary.public, name))
    assert.ok(!bytes.includes('PRIVATE_AUTHOR'))
    assert.ok(!bytes.includes('secret'))
    assert.deepEqual(bytes, encodePng(decodePng(bytes)))
  }
  for (const name of Object.keys(cases)) {
    const color = read(join(summary.public, name + '.png'))
    const gray = read(join(summary.public, name + '-gray.png'))
    assert.equal(color.width, 3 * (name === 'wide' ? 520 : 5) + 24)
    assert.equal(gray.width, 3 * (name === 'wide' ? 180 : 5) + 24)
    for (const [n, label] of [...'ABC'].entries()) {
      const file = cases[name][slots[label].inputIndex]
      assert.equal(slots[label].files[name], file)
      assert.ok(readFileSync(join(folder, file)).includes('PRIVATE_AUTHOR'))
      const original = read(join(folder, file))
      assert.deepEqual(read(join(summary.public, name + '-' + label + '.png')), original)
      const x = n * 4 * ((color.width + 12) / 3)
      assert.deepEqual(color.data.subarray(x, x + 4), original.data.subarray(0, 4))
      const p = n * 4 * ((gray.width + 12) / 3)
      const [r, g, b] = original.data
      const value = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)
      assert.deepEqual([...gray.data.subarray(p, p + 4)], [value, value, value, 255])
    }
  }
})

test('reports partial duplicates, suppresses hidden RGB and rejects identical alternatives', (t) => {
  const { manifest, out, save, frame } = setup(t)
  const clear = frame('clear.png', [98, 34, 5, 0])
  const hidden = frame('hidden.png', [1, 2, 3, 0])
  const half = frame('half.png', [255, 0, 0, 128])
  const white = frame('white.png', [255, 255, 255, 255])
  save({ cases: { wide: [clear, hidden], small: [white, white] } })
  assert.throws(() => writeDirections(manifest, out), /Duplicate/)
  assert.ok(!existsSync(out))
  save({ cases: { wide: [clear, hidden, half, white], small: [clear, white, half, hidden] } })
  const result = writeDirections(manifest, out)
  const { slots } = JSON.parse(readFileSync(result.mapping))
  const label = (n) => Object.keys(slots).find((key) => slots[key].inputIndex === n)
  const pair = (i, j) => [label(i), label(j)].sort().join('')
  assert.deepEqual(Object.fromEntries(result.duplicates.map((d) => [d.pair, d.cases])), {
    [pair(0, 1)]: ['wide'], [pair(0, 3)]: ['small'],
  })
  const image = read(join(result.public, 'wide-' + label(0) + '.png'))
  assert.ok(image.data.every((n) => n === 0))
  const sheet = read(join(result.public, 'wide.png'))
  const pos = 14 * 4 * 'ABCD'.indexOf(label(2))
  assert.deepEqual([...sheet.data.subarray(pos, pos + 4)], [192, 64, 64, 255])
})

test('rejects invalid or conflicting inputs before creating output and keeps existing results', (t) => {
  const { root, folder, manifest, out, save, frame } = setup(t)
  const a = frame('a.png', [0, 0, 0, 255])
  const b = frame('b.png', [50, 50, 50, 255])
  const wide = frame('wide.png', [5, 5, 5, 255], 3)
  writeFileSync(join(folder, 'bad.png'), 'bad')
  const pair = [a, b]
  for (const cases of [
    null, [], {}, { wide: [a] }, { wide: [a, b, a, b, a] }, { x: pair, y: [a, a, b] },
    { x: pair, y: [null, a] }, { wide: [a, wide] }, { x: pair, y: [a, 'bad.png'] },
    { x: pair, y: [a, 'missing.png'] }, { x: [a, '../b.png'] }, { x: [a, join(folder, b)] },
    { '../out': pair }, { con: pair }, { tiny: pair, Tiny: pair }, { x: pair, 'x-A': pair },
    { x: pair, 'x-gray': pair }, Object.fromEntries(Array.from({ length: 13 }, (_, i) => ['x' + i, pair])),
  ]) {
    save({ cases })
    assert.throws(() => writeDirections(manifest, out))
    assert.ok(!existsSync(out))
  }
  writeFileSync(manifest, ' '.repeat(65537))
  assert.throws(() => writeDirections(manifest, out), /64 KiB/)
  writeFileSync(manifest, '{"cases":{"x":["b.png","a.png"],"x":["a.png","b.png"]}}')
  assert.throws(() => writeDirections(manifest, out), /Duplicate/)
  assert.ok(!existsSync(out))
  save({ cases: { valid: pair } })
  const original = readFileSync(manifest)
  assert.throws(() => writeDirections(manifest, manifest))
  assert.deepEqual(readFileSync(manifest), original)
  assert.throws(() => writeDirections(manifest, root))
  const result = writeDirections(manifest, out)
  const first = readFileSync(result.mapping)
  assert.throws(() => writeDirections(manifest, out))
  assert.deepEqual(readFileSync(result.mapping), first)
})
