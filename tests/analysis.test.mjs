import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { deflateSync } from 'node:zlib'
import { existsSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { encodePng, decodePng } from '../scripts/analysis/png.mjs'
import { compare, contrast } from '../scripts/analysis/metrics.mjs'
import { renderReport } from '../scripts/analysis/report.mjs'

function frame(width, height, rgba) {
  return {
    width,
    height,
    data: Buffer.from(Array.from({ length: width * height }, (_, i) => rgba(i)).flat()),
  }
}
const filled = (w, h, value = 90) => frame(w, h, () => [value, value, value, 255])
const clear = [0, 0, 0, 0]
const ink = [32, 85, 140, 255]

// Independent bit-at-a-time CRC and hand-authored scanlines exercise the decoder.
function chunk(name, data) {
  const bytes = Buffer.concat([Buffer.alloc(4), Buffer.from(name), Buffer.from(data), Buffer.alloc(4)])
  bytes.writeUInt32BE(data.length)
  let crc = -1
  for (const v of bytes.subarray(4, -4)) {
    crc ^= v
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  bytes.writeUInt32BE(~crc >>> 0, bytes.length - 4)
  return bytes
}
function sample({ w = 1, h = 1, type, depth = 8, interlace = 0, raw, extras = [] }) {
  const hdr = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, depth, type, 0, 0, interlace])
  hdr.writeUInt32BE(w)
  hdr.writeUInt32BE(h, 4)
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', hdr),
    ...extras,
    chunk('IDAT', deflateSync(Buffer.from(raw))),
    chunk('IEND', []),
  ])
}

test('PNG writer preserves partial alpha and hidden RGB', () => {
  const img = frame(3, 2, (i) => [0, 255, i, i * 50])
  assert.deepEqual(decodePng(encodePng(img)), img)
})

test('all five PNG filters with wraparound, edges and multiple rows', () => {
  const raw = [0, 10, 20, 30, 1, 12, 255, 4, 2, 1, 2, 3, 3, 4, 5, 6, 4, 1, 1, 1]
  const img = decodePng(sample({ w: 3, h: 5, type: 0, raw }))
  const values = [10, 20, 30, 12, 11, 15, 13, 13, 18, 10, 16, 23, 11, 17, 24]
  assert.deepEqual(
    img,
    frame(3, 5, (i) => [values[i], values[i], values[i], 255]),
  )
})

test('indexed with transparency and grayscale at packed bit depths', () => {
  const bytes = sample({
    type: 3,
    w: 3,
    depth: 2,
    raw: [0, 0b00011000],
    extras: [chunk('PLTE', [0, 0, 0, 1, 2, 3, 5, 6, 7]), chunk('tRNS', [0, 42])],
  })
  assert.deepEqual([...decodePng(bytes).data], [0, 0, 0, 0, 1, 2, 3, 42, 5, 6, 7, 255])
  const gray = sample({ type: 0, depth: 1, w: 2, raw: [0, 128], extras: [chunk('tRNS', [0, 0])] })
  assert.deepEqual([...decodePng(gray).data], [255, 255, 255, 255, 0, 0, 0, 0])
})

test('RGB, grayscale alpha, RGBA16 and exact color keys', () => {
  for (const [type, depth, raw, output, extras] of [
    [2, 8, [0, 1, 2, 3], [1, 2, 3, 0], [chunk('tRNS', [0, 1, 0, 2, 0, 3])]],
    [4, 8, [0, 101, 128], [101, 101, 101, 128]],
    [6, 16, [0, 9, 8, 7, 6, 5, 4, 3, 2], [9, 7, 5, 3]],
    [2, 16, [0, 1, 2, 3, 4, 5, 6], [1, 3, 5, 255], [chunk('tRNS', [1, 2, 3, 4, 5, 7])]],
  ])
    assert.deepEqual([...decodePng(sample({ type, depth, raw, extras })).data], output)
})

test('reject corrupt, oversized, unsupported and overinflated files', () => {
  const corrupt = encodePng(filled(1, 1))
  corrupt[44] ^= 1
  assert.throws(() => decodePng(corrupt), /CRC/)
  assert.throws(() => decodePng(corrupt.subarray(0, 28)), /truncated/)
  assert.throws(() => decodePng(sample({ type: 0, w: 16384, h: 8192, raw: [] })), /dimensions/)
  assert.throws(() => decodePng(sample({ type: 0, raw: [5, 1] })), /filter/)
  assert.throws(() => decodePng(sample({ type: 0, raw: [0, 1, 2] })))
  assert.throws(() => decodePng(sample({ type: 0, interlace: 1, raw: [] })), /non-interlaced/)
  assert.throws(() => decodePng(sample({ type: 0, extras: [chunk('acTL', [1])], raw: [] })), /APNG/)
})

test('alpha masks measure overlap on the actual canvas and widths within each box', () => {
  const a = frame(4, 10, (i) => (i % 4 <= 1 ? ink : clear))
  const b = frame(4, 10, (i) => ([1, 2].includes(i % 4) ? ink : clear))
  const { metrics } = compare(a, b)
  assert.equal(metrics.silhouetteIoU, 1 / 3)
  assert.deepEqual(metrics.before.widthBandsPx, Array(10).fill(2))
  assert.deepEqual(metrics.after.bounds, { x: 1, y: 0, width: 2, height: 10 })
  assert.equal(metrics.difference.changedPixels, 20)
  assert.equal(metrics.difference.changedRatio, 0.5)
  assert.deepEqual(metrics.before.palette, [{ color: '#20558c', share: 1 }])
  assert.equal(compare(a, a).metrics.silhouetteIoU, 1)
})

test('empty, opaque and unequal frames produce no misleading masks or diff', () => {
  const a = frame(1, 1, () => clear)
  const b = filled(1, 1)
  assert.equal(compare(a, a).metrics.silhouetteIoU, null)
  assert.equal(compare(a, b).metrics.silhouetteIoU, null)
  assert.equal(compare(b, b).metrics.silhouetteIoU, null)
  const acrossSizes = compare(a, filled(2, 2))
  assert.equal(acrossSizes.diff, null)
  assert.equal(acrossSizes.metrics.difference, null)
  assert.ok(acrossSizes.metrics.warnings.length)
})

test('ignores fully transparent RGB and uses strict threshold >', () => {
  const a = frame(1, 1, () => clear)
  const b = frame(1, 1, () => [255, 255, 255, 0])
  assert.equal(compare(a, b, { threshold: 0 }).metrics.difference.meanAbsoluteChannelDelta, 0)
  assert.equal(compare(a, filled(1, 1, 12), { matte: '000000' }).metrics.difference.changedPixels, 0)
  assert.equal(compare(a, filled(1, 1, 13), { matte: '000000' }).metrics.difference.changedPixels, 1)
  assert.equal(compare(a, filled(1, 1, 13), { matte: '0D0D0D' }).metrics.difference.changedPixels, 0)
  assert.throws(() => compare(a, b, { alpha: 0 }))
  assert.throws(() => compare(a, b, { threshold: -1 }))
  assert.throws(() => compare(a, b, { matte: 'red' }))
})

test('region uses half-open bounds and preserves full-frame diff', () => {
  const a = filled(4, 4, 0), b = filled(4, 4, 255)
  const region = [1, 1, 3, 3]
  const result = compare(a, b, { region })
  assert.deepEqual(result.metrics.difference.region, { inside: 9, outside: 7, firstOutside: { x: 0, y: 0 } })
  assert.deepEqual(result.diff, compare(a, b).diff)
  assert.deepEqual(compare(a, a, { region }).metrics.difference.region, { inside: 0, outside: 0, firstOutside: null })
  assert.equal(compare(a, filled(2, 2), { region }).metrics.difference, null)
  for (const bad of [[1, 2, 3], [0, 0, 1, 0], [-1, 0, 1, 2], [1, 1, 4, 2], [1, 1, 1, 3.2]])
    assert.throws(() => compare(a, b, { region: bad }), /region/)
})

test('a one-pixel regression remains visible in the report', () => {
  const a = filled(200, 200), b = filled(200, 200)
  b.data[4 * (200 * 12 + 15)] = 255
  const { metrics } = compare(a, b, { region: [10, 10, 5, 5] })
  assert.deepEqual(metrics.difference.region, { inside: 0, outside: 1, firstOutside: { x: 15, y: 12 } })
  const html = renderReport(metrics, [encodePng(a), encodePng(b)])
  assert.ok(html.includes('&lt;0.01%'))
  assert.ok(html.includes('바깥 1픽셀 변경 · 바깥 첫 변경 (15, 12)'))
})

test('explicit sRGB pair only, unrounded ratio at threshold', () => {
  assert.equal(contrast('ffffff', '000000'), 21)
  assert.equal(contrast('#aaaaaa', 'aaaaaa'), 1)
  assert.ok(contrast('777777', 'ffffff') < 4.5)
  assert.ok(contrast('767676', 'ffffff') > 4.5)
  assert.throws(() => contrast('fff', '000'))
})

test('report escapes untrusted filenames and embeds only PNG data', () => {
  const a = filled(1, 1)
  const { metrics } = compare(a, a)
  metrics.after.file = '</title><script>alert(1)</script>'
  const html = renderReport(metrics, [encodePng(a), encodePng(a)])
  assert.ok(!html.includes('<script>'))
  assert.ok(html.includes('&lt;script&gt;'))
  assert.ok(html.includes('data:image/png;base64,'))
  assert.ok(!html.includes('src="http'))
})

test('CLI round trip on paths with spaces, safe output and failure handling', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'design master '))
  const a = join(dir, '시안 1.png'),
    b = join(dir, '시안 2.png'),
    out = join(dir, '비교')
  const cli = fileURLToPath(new URL('../scripts/analysis/compare.mjs', import.meta.url))
  const run = (...extra) =>
    spawnSync(process.execPath, [cli, a, b, '--out', out, ...extra], { encoding: 'utf8' })
  const files = ['diff.png', 'metrics.json', 'report.html'].map((name) => join(out, name))
  t.after(() => {
    for (const f of [...files, a, b]) if (existsSync(f)) unlinkSync(f)
    if (existsSync(out)) rmdirSync(out)
    rmdirSync(dir)
  })
  writeFileSync(a, encodePng(filled(2, 2, 0)))
  writeFileSync(b, encodePng(filled(2, 2, 255)))
  assert.notEqual(run('--alpha', '0').status, 0)
  assert.ok(!existsSync(out))
  assert.notEqual(run('--region', ',0,1,1').status, 0)
  assert.ok(!existsSync(out))
  const ok = run('--contrast', '000000,ffffff', '--region', '0,0,2,1')
  assert.equal(ok.status, 0, ok.stderr)
  assert.equal(JSON.parse(ok.stdout).difference.changedPixels, 4)
  const metrics = JSON.parse(readFileSync(files[1], 'utf8'))
  assert.equal(metrics.contrast.ratio, 21)
  assert.deepEqual(metrics.difference.region, { inside: 2, outside: 2, firstOutside: { x: 0, y: 1 } })
  assert.equal(metrics.before.file, '시안 1.png')
  assert.equal(decodePng(readFileSync(files[0])).width, 2)
  assert.ok(!readFileSync(files[2], 'utf8').includes(dir))
  assert.notEqual(run().status, 0)
  assert.equal(JSON.parse(readFileSync(files[1], 'utf8')).contrast.ratio, 21)
})
