// Actual Blender subprocesses, no host profile or MCP installation required.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodePng } from '../scripts/analysis/png.mjs'
import { testGeometry } from './geometry.mjs'

const [blender, output] = process.argv.slice(2)
if (!blender || !output) throw Error('Usage: node tests/bake-smoke.mjs <blender> <new-output-folder>')
const root = fileURLToPath(new URL('..', import.meta.url))
const dir = resolve(output)
mkdirSync(dir)
// Windows sandboxes can put braces in TMPDIR. The render must treat those as literal text.
const TMPDIR = join(dir, '#!sandbox.{atlas}')
mkdirSync(TMPDIR)
const source = join(dir, 'geometry.glb')
writeFileSync(source, testGeometry(), { flag: 'wx' })
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const original = hash(source)

function bake(name, extra = [], expectedError) {
  const out = join(dir, name)
  const result = spawnSync(
    blender,
    [
      '--background',
      '--factory-startup',
      '--disable-autoexec',
      '--python-exit-code',
      '1',
      '--python',
      'scripts/blender/bake.py',
      '--',
      '--input',
      source,
      '--out',
      out,
      ...extra,
    ],
    { cwd: root, env: { ...process.env, TMPDIR }, encoding: 'utf8', timeout: 180000, windowsHide: true },
  )
  if (result.error) throw result.error
  const logs = result.stdout + result.stderr
  if (expectedError) {
    assert.ok(result.status > 0, logs)
    assert.match(logs, expectedError)
  } else {
    assert.equal(result.status, 0, logs)
  }
  assert.equal(hash(source), original)
  return out
}

function check(folder, count, size, elevation) {
  const m = JSON.parse(readFileSync(join(folder, 'atlas.json'), 'utf8'))
  assert.equal(m.image, 'atlas.png')
  const png = decodePng(readFileSync(join(folder, m.image)))
  assert.deepEqual(
    [m.columns, m.rows, m.size, m.elevation, m.frames.length],
    [4, count / 4, size, elevation, count],
  )
  assert.deepEqual([png.width, png.height], [4 * size, (count / 4) * size])
  assert.equal(m.padding, 6)
  assert.ok(m.foot.every(n => Math.abs(n) < 0.0001) && Math.abs(m.height - 2) < 0.0001)
  assert.equal(m.pivot.x, size / 2)
  const projected = (Math.cos((elevation * Math.PI) / 180) * m.height * size) / m.orthoScale
  assert.ok(Math.abs(m.pivot.y - (size + projected) / 2) < 0.001)
  const faces = m.frames.map((frame, i) => {
    assert.deepEqual(frame, {
      angle: (i * 360) / count,
      x: (i % 4) * size,
      y: Math.floor(i / 4) * size,
      w: size,
      h: size,
    })
    let maxY = 0,
      visible = 0,
      partial = 0,
      dark = 0,
      sumX = 0
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const k = 4 * ((frame.y + y) * png.width + frame.x + x)
        if (!png.data[k + 3]) continue
        assert.ok(Math.min(x, y, size - 1 - x, size - 1 - y) >= m.padding, 'padding angle ' + frame.angle)
        visible++
        if (png.data[k + 3] < 255) partial++
        maxY = y
        // The dark front mark should move to the right in the first quarter-turn.
        if (
          y > 0.22 * size &&
          y < 0.45 * size &&
          png.data[k] < 68 &&
          png.data[k + 1] < 105 &&
          png.data[k + 2] < 145 &&
          png.data[k + 3] > 190
        ) {
          dark++
          sumX += x
        }
      }
    }
    assert.ok(visible > size * size * 0.1 && partial > 0)
    assert.ok(Math.abs(maxY + 1 - m.pivot.y) < size * (elevation ? 0.09 : 0.02))
    return { dark, center: sumX / dark }
  })
  assert.ok(faces[0].dark > 2 * faces[count / 2].dark, 'front and rear rows')
  assert.ok(
    faces[count / 4].center > size * 0.55 && faces[(count * 3) / 4].center < size * 0.45,
    'left/right order',
  )
}

const full = bake('eight directions')
check(full, 8, 192, 24)
const before = ['atlas.png', 'atlas.json'].map((f) => hash(join(full, f)))
bake('eight directions', [], /output directory must not exist/)
assert.deepEqual(readdirSync(full).sort(), ['atlas.json', 'atlas.png'])
assert.deepEqual(
  ['atlas.png', 'atlas.json'].map((f) => hash(join(full, f))),
  before,
)
check(bake('four', ['--size', '128', '--directions', '4', '--elevation', '0']), 4, 128, 0)
for (const [options, message] of [
  [['--padding', '90'], /padding/],
  [['--elevation', 'nan'], /elevation/],
  [['--input', 'README.md'], /static .glb/],
]) {
  const bad = bake('rejected', options, message)
  assert.equal(existsSync(bad), false)
}
console.log(
  'PASS 8 + 4 directions, pivot, order, alpha, padding, invalid inputs and source preservation',
  dir,
)
