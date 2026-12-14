import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { pack } from '../scripts/hybrid/pack.mjs'
import { decodePng } from '../scripts/analysis/png.mjs'

const demo = fileURLToPath(new URL('../examples/hybrid/', import.meta.url))
const packed = readFileSync(join(demo, 'atlas.js'), 'utf8')
const json = join(demo, 'ranger.json')
const png = join(demo, 'ranger.png')
const metadata = JSON.parse(readFileSync(json))
const image = readFileSync(png)
test('offline hybrid example uses the exact GLB bake, eight transparent silhouettes and a common ground point', () => {
  assert.equal(pack(metadata, image), packed)
  const { width, data } = decodePng(image)
  const { frames, size, height, elevation, pivot, orthoScale, padding } = metadata
  assert.equal(frames.length, 8)
  const extent = (Math.cos((elevation * Math.PI) / 180) * height * size) / orthoScale
  assert.ok(Math.abs(pivot.y - (size + extent) / 2) < 0.001)
  for (const f of frames) {
    let count = 0
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        if (!data[4 * ((f.y + y) * width + f.x + x) + 3]) continue
        assert.ok(Math.min(x, y, size - 1 - x, size - 1 - y) >= padding)
        count++
      }
    assert.ok(count > size * size * 0.1)
  }
})
test('packer rejects inconsistent dimensions, direction order and non-finite pivots', () => {
  for (const change of [
    { pivot: { x: 0, y: Infinity } },
    { columns: 2 },
    { height: 0 },
    { elevation: -1 },
    { size: 192.5 },
    { rows: 1 },
  ]) {
    assert.throws(() => pack({ ...metadata, ...change }, image), /metadata/)
  }
  assert.throws(() => pack({ ...metadata, frames: [...metadata.frames].reverse() }, image), /frame/)
  assert.throws(
    () =>
      pack(
        {
          ...metadata,
          rows: 1,
          frames: metadata.frames.slice(0, 4).map((f, i) => ({ ...f, angle: i * 90 })),
        },
        image,
      ),
    /dimensions/,
  )
})
test('offline pack CLI handles spaces and refuses overwriting', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'dm-atlas 확인 '))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const cli = fileURLToPath(new URL('../scripts/hybrid/pack.mjs', import.meta.url))
  const target = join(folder, 'atlas.js')
  const run = () => spawnSync(process.execPath, [cli, json, png, target], { cwd: folder, encoding: 'utf8' })
  const res = run()
  assert.equal(res.status, 0, res.stderr)
  assert.match(run().stderr, /EEXIST/)
  assert.equal(readFileSync(target, 'utf8'), packed)
  assert.deepEqual(readdirSync(folder), ['atlas.js'])
})

test('preview builds a complete separate scene and preserves existing output', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'dm-preview '))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const cli = fileURLToPath(new URL('../scripts/hybrid/pack.mjs', import.meta.url))
  const target = join(folder, '2.5D 장면')
  const run = () =>
    spawnSync(process.execPath, [cli, json, png, '--preview', target], { cwd: folder, encoding: 'utf8' })
  const res = run()
  assert.equal(res.status, 0, res.stderr)
  assert.match(run().stderr, /EEXIST/)
  const html = readFileSync(join(target, 'index.html'), 'utf8')
  const files = readdirSync(target)
  for (const [, name] of html.matchAll(/(?:src|href)="([^"#]+)/g)) assert.ok(files.includes(name), name)
  assert.equal(readFileSync(join(target, 'atlas.js'), 'utf8'), packed)
  assert.equal(JSON.parse(readFileSync(join(target, 'atlas.json'))).image, 'atlas.png')
  assert.ok(image.equals(readFileSync(join(target, 'atlas.png'))))
})
