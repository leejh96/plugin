import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createCritique, writeCritique } from '../scripts/analysis/critique.mjs'
import { decodePng, encodePng } from '../scripts/analysis/png.mjs'

const cli = fileURLToPath(new URL('../scripts/analysis/critique.mjs', import.meta.url))

function makeFrame(width, height, pixelAt) {
  const data = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixelAt(x, y)
      const i = 4 * (y * width + x)
      data[i] = r
      data[i + 1] = g
      data[i + 2] = b
      data[i + 3] = a
    }
  }
  return { width, height, data }
}

function solidFrame(width, height, rgba) {
  return makeFrame(width, height, () => rgba)
}

function pngChunk(tag, body) {
  const tagBuf = Buffer.from(tag, 'latin1')
  const bytes = Buffer.concat([Buffer.alloc(4), tagBuf, body, Buffer.alloc(4)])
  bytes.writeUInt32BE(body.length, 0)
  let crc = -1
  for (const v of bytes.subarray(4, -4)) {
    crc ^= v
    for (let j = 0; j < 8; j += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  bytes.writeUInt32BE(~crc >>> 0, bytes.length - 4)
  return bytes
}

function withTextMetadata(pngBytes, keyword, value) {
  const body = Buffer.from(keyword + '\0' + value, 'latin1')
  const textChunk = pngChunk('tEXt', body)
  const iendOffset = pngBytes.length - 12
  return Buffer.concat([pngBytes.subarray(0, iendOffset), textChunk, pngBytes.subarray(iendOffset)])
}

function sha256(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

function pngChunkTags(pngBytes) {
  const tags = []
  for (let i = 8; i < pngBytes.length; ) {
    const length = pngBytes.readUInt32BE(i)
    tags.push(pngBytes.toString('latin1', i + 4, i + 8))
    i += 12 + length
  }
  return tags
}

function extractEmbeddedPngs(html) {
  return Array.from(html.matchAll(/src="data:image\/png;base64,([A-Za-z0-9+/=]+)"/g), (m) =>
    Buffer.from(m[1], 'base64'),
  )
}

function makeDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dm-critique '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function runCli(args, cwd) {
  return spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' })
}

test('creates offline blind comparison HTML and separate key.json for two candidates', (t) => {
  const dir = makeDir(t)
  const first = makeFrame(16, 12, (x, y) => (x < 8 ? [40, 120, 200, 255] : [20, 40, 60, y < 6 ? 255 : 128]))
  const second = makeFrame(16, 12, (x, y) => (y < 6 ? [220, 140, 50, 255] : [30, 50, 70, 255]))
  const p1 = join(dir, '시안 일.png')
  const p2 = join(dir, '시안 이.png')
  const out = join(dir, '비교 결과')
  writeFileSync(p1, encodePng(first))
  writeFileSync(p2, encodePng(second))

  const res = runCli([p1, p2, '--out', out], dir)
  assert.equal(res.status, 0, res.stderr)
  const stdout = JSON.parse(res.stdout)
  assert.deepEqual(Object.keys(stdout).sort(), ['dimensions', 'hasReference', 'html', 'key'])
  assert.deepEqual(stdout.dimensions, { width: 16, height: 12 })
  assert.equal(stdout.hasReference, false)
  assert.equal(stdout.html, join(out, 'critique.html'))
  assert.equal(stdout.key, join(out, 'key.json'))

  const html = readFileSync(stdout.html, 'utf8')
  const key = JSON.parse(readFileSync(stdout.key, 'utf8'))
  assert.deepEqual(Object.keys(key).sort(), ['dimensions', 'reference', 'slots'])
  assert.equal(key.reference, null)
  assert.deepEqual(key.dimensions, { width: 16, height: 12 })
  assert.deepEqual([key.slots.A.inputIndex, key.slots.B.inputIndex].sort(), [0, 1])

  const inputs = [first, second]
  const files = ['시안 일.png', '시안 이.png']
  const paths = [p1, p2]
  for (const slot of ['A', 'B']) {
    const idx = key.slots[slot].inputIndex
    assert.equal(key.slots[slot].file, files[idx])
    assert.equal(key.slots[slot].path, paths[idx])
  }

  const embedded = extractEmbeddedPngs(html)
  assert.equal(embedded.length, 2)
  assert.deepEqual(decodePng(embedded[0]), inputs[key.slots.A.inputIndex])
  assert.deepEqual(decodePng(embedded[1]), inputs[key.slots.B.inputIndex])

  assert.ok(html.includes("default-src 'none'"))
  assert.ok(!html.includes('http://'))
  assert.ok(!html.includes('https://'))
  assert.ok(html.includes('id="mode-side"'))
  assert.ok(html.includes('id="mode-flip"'))
  assert.ok(html.includes('id="btn-swap"'))
  assert.ok(html.includes('id="zoom-100"'))
  assert.ok(html.includes('@media(max-width:700px)'))
  assert.ok(html.includes("addEventListener('keydown'"))
  assert.ok(!html.includes('id="img-ref"'))
  assert.ok(!html.includes('id="btn-ref"'))
})

test('supports optional --reference PNG and embeds all three frames at matching resolution', (t) => {
  const dir = makeDir(t)
  const first = solidFrame(12, 10, [180, 60, 60, 255])
  const second = solidFrame(12, 10, [60, 180, 90, 255])
  const ref = solidFrame(12, 10, [70, 90, 200, 255])
  const p1 = join(dir, 'opt-a.png')
  const p2 = join(dir, 'opt-b.png')
  const pRef = join(dir, 'ref.png')
  const out = join(dir, 'with-ref')
  writeFileSync(p1, encodePng(first))
  writeFileSync(p2, encodePng(second))
  writeFileSync(pRef, encodePng(ref))

  const res = runCli([p1, p2, '--reference', pRef, '--out', out], dir)
  assert.equal(res.status, 0, res.stderr)
  const stdout = JSON.parse(res.stdout)
  assert.equal(stdout.hasReference, true)

  const html = readFileSync(stdout.html, 'utf8')
  const key = JSON.parse(readFileSync(stdout.key, 'utf8'))
  assert.deepEqual(key.reference, { file: 'ref.png', path: pRef })

  const inputs = [first, second]
  const embedded = extractEmbeddedPngs(html)
  assert.equal(embedded.length, 3)
  assert.deepEqual(decodePng(embedded[0]), inputs[key.slots.A.inputIndex])
  assert.deepEqual(decodePng(embedded[1]), inputs[key.slots.B.inputIndex])
  assert.deepEqual(decodePng(embedded[2]), ref)
  assert.ok(html.includes('id="img-ref"'))
  assert.ok(html.includes('id="btn-ref"'))
  assert.ok(html.includes('id="flip-ref"'))
})

test('strips filenames, paths and PNG metadata from HTML while keeping accurate key.json', (t) => {
  const dir = makeDir(t)
  const firstRaw = withTextMetadata(
    withTextMetadata(encodePng(solidFrame(8, 8, [10, 20, 30, 255])), 'Author', 'PRIVATE_AUTHOR_ALPHA'),
    'Comment',
    'PRIVATE_META_LEAK_1',
  )
  const secondRaw = withTextMetadata(encodePng(solidFrame(8, 8, [200, 210, 220, 255])), 'Comment', 'PRIVATE_META_LEAK_2')
  const refRaw = withTextMetadata(encodePng(solidFrame(8, 8, [100, 110, 120, 255])), 'Comment', 'PRIVATE_META_LEAK_REF')
  assert.ok(firstRaw.includes(Buffer.from('PRIVATE_AUTHOR_ALPHA')))
  assert.ok(decodePng(firstRaw).width === 8)

  const p1 = join(dir, 'secret-winner-alpha.png')
  const p2 = join(dir, 'secret-loser-beta.png')
  const pRef = join(dir, 'secret-ref-gamma.png')
  const out = join(dir, 'blind-out-secret')
  writeFileSync(p1, firstRaw)
  writeFileSync(p2, secondRaw)
  writeFileSync(pRef, refRaw)

  const res = runCli([p1, p2, '--reference', pRef, '--out', out], dir)
  assert.equal(res.status, 0, res.stderr)
  const html = readFileSync(join(out, 'critique.html'), 'utf8')
  const key = JSON.parse(readFileSync(join(out, 'key.json'), 'utf8'))

  for (const forbidden of [
    'secret-winner-alpha',
    'secret-loser-beta',
    'secret-ref-gamma',
    'blind-out-secret',
    dir,
    'PRIVATE_AUTHOR_ALPHA',
    'PRIVATE_META_LEAK_1',
    'PRIVATE_META_LEAK_2',
    'PRIVATE_META_LEAK_REF',
    'key.json',
  ]) {
    assert.ok(!html.includes(forbidden), 'HTML must not contain ' + forbidden)
  }

  for (const pngBuf of extractEmbeddedPngs(html)) {
    assert.deepEqual(pngChunkTags(pngBuf), ['IHDR', 'IDAT', 'IEND'])
    assert.ok(!pngBuf.includes(Buffer.from('PRIVATE_AUTHOR_ALPHA')))
    assert.ok(!pngBuf.includes(Buffer.from('PRIVATE_META_LEAK')))
  }

  const slotFiles = [key.slots.A.file, key.slots.B.file].sort()
  assert.deepEqual(slotFiles, ['secret-loser-beta.png', 'secret-winner-alpha.png'])
  assert.equal(key.reference.file, 'secret-ref-gamma.png')
})

test('supports both injected candidate orders deterministically across HTML and key.json', (t) => {
  const dir = makeDir(t)
  const first = solidFrame(4, 4, [255, 0, 0, 255])
  const second = solidFrame(4, 4, [0, 0, 255, 255])

  const fixed0 = createCritique(first, second, { randomBit: () => 0 })
  assert.deepEqual(fixed0.order, [0, 1])
  const emb0 = extractEmbeddedPngs(fixed0.html)
  assert.deepEqual(decodePng(emb0[0]), first)
  assert.deepEqual(decodePng(emb0[1]), second)

  const fixed1 = createCritique(first, second, { randomBit: () => 1 })
  assert.deepEqual(fixed1.order, [1, 0])
  const emb1 = extractEmbeddedPngs(fixed1.html)
  assert.deepEqual(decodePng(emb1[0]), second)
  assert.deepEqual(decodePng(emb1[1]), first)

  const p1 = join(dir, 'first.png')
  const p2 = join(dir, 'second.png')
  writeFileSync(p1, encodePng(first))
  writeFileSync(p2, encodePng(second))

  const out0 = join(dir, 'order-0')
  const out1 = join(dir, 'order-1')
  writeCritique(p1, p2, { outDir: out0, randomBit: () => 0 })
  writeCritique(p1, p2, { outDir: out1, randomBit: () => 1 })

  const key0 = JSON.parse(readFileSync(join(out0, 'key.json'), 'utf8'))
  const key1 = JSON.parse(readFileSync(join(out1, 'key.json'), 'utf8'))
  assert.equal(key0.slots.A.file, 'first.png')
  assert.equal(key0.slots.B.file, 'second.png')
  assert.equal(key1.slots.A.file, 'second.png')
  assert.equal(key1.slots.B.file, 'first.png')
  assert.deepEqual(decodePng(extractEmbeddedPngs(readFileSync(join(out0, 'critique.html'), 'utf8'))[0]), first)
  assert.deepEqual(decodePng(extractEmbeddedPngs(readFileSync(join(out1, 'critique.html'), 'utf8'))[0]), second)

  const defaultRun = createCritique(first, second)
  assert.deepEqual([...defaultRun.order].sort(), [0, 1])
})

test('preserves input PNG bytes and refuses to overwrite existing output directory or file', (t) => {
  const dir = makeDir(t)
  const p1 = join(dir, 'a.png')
  const p2 = join(dir, 'b.png')
  const pRef = join(dir, 'r.png')
  const out = join(dir, 'existing-out')
  writeFileSync(p1, withTextMetadata(encodePng(solidFrame(6, 6, [15, 25, 35, 255])), 'Note', 'keep-input-1'))
  writeFileSync(p2, withTextMetadata(encodePng(solidFrame(6, 6, [45, 55, 65, 255])), 'Note', 'keep-input-2'))
  writeFileSync(pRef, withTextMetadata(encodePng(solidFrame(6, 6, [75, 85, 95, 255])), 'Note', 'keep-input-ref'))

  const h1 = sha256(p1)
  const h2 = sha256(p2)
  const hRef = sha256(pRef)

  const ok = runCli([p1, p2, '--reference', pRef, '--out', out], dir)
  assert.equal(ok.status, 0, ok.stderr)
  assert.equal(sha256(p1), h1)
  assert.equal(sha256(p2), h2)
  assert.equal(sha256(pRef), hRef)

  const htmlBefore = readFileSync(join(out, 'critique.html'))
  const keyBefore = readFileSync(join(out, 'key.json'))

  const secondRun = runCli([p1, p2, '--out', out], dir)
  assert.notEqual(secondRun.status, 0)
  assert.deepEqual(readFileSync(join(out, 'critique.html')), htmlBefore)
  assert.deepEqual(readFileSync(join(out, 'key.json')), keyBefore)
  assert.equal(sha256(p1), h1)
  assert.equal(sha256(p2), h2)
  assert.equal(sha256(pRef), hRef)

  const existingFile = join(dir, 'not-a-dir.txt')
  writeFileSync(existingFile, 'preserve-me')
  const fileCollision = runCli([p1, p2, '--out', existingFile], dir)
  assert.notEqual(fileCollision.status, 0)
  assert.equal(readFileSync(existingFile, 'utf8'), 'preserve-me')
})

test('rejects mismatched resolutions, corrupt PNGs, missing files and invalid options without creating --out', (t) => {
  const dir = makeDir(t)
  const small = solidFrame(8, 8, [30, 40, 50, 255])
  const wide = solidFrame(10, 8, [30, 40, 50, 255])

  assert.throws(() => createCritique(null, small), /RGBA8/)
  assert.throws(() => createCritique(small, wide), /dimensions/)
  assert.throws(() => createCritique(small, small, { reference: wide }), /dimensions/)
  assert.throws(() => createCritique(small, small, { randomBit: () => 2 }), /randomBit/)

  const p1 = join(dir, 'a.png')
  const p2 = join(dir, 'b.png')
  const pWide = join(dir, 'wide.png')
  const pBad = join(dir, 'corrupt.png')
  writeFileSync(p1, encodePng(small))
  writeFileSync(p2, encodePng(small))
  writeFileSync(pWide, encodePng(wide))
  writeFileSync(pBad, 'not a png file')

  const cases = [
    (out) => [],
    (out) => [p1, '--out', out],
    (out) => [p1, p2],
    (out) => [p1, p2, p1, '--out', out],
    (out) => [p1, p2, '--out', ''],
    (out) => [p1, p2, '--out', out, '--reference', ''],
    (out) => [p1, p2, '--out', out, '--score', '1'],
    (out) => [p1, join(dir, 'missing.png'), '--out', out],
    (out) => [p1, pBad, '--out', out],
    (out) => [p1, pWide, '--out', out],
    (out) => [p1, p2, '--reference', pWide, '--out', out],
    (out) => [p1, p2, '--reference', pBad, '--out', out],
  ]

  cases.forEach((buildArgs, i) => {
    const out = join(dir, 'fail-out-' + i)
    const res = runCli(buildArgs(out), dir)
    assert.notEqual(res.status, 0, 'case ' + i)
    assert.equal(existsSync(out), false, 'must not create output dir on error case ' + i)
  })
})

test('import from a piped ESM script has no CLI side effects', () => {
  const url = new URL('../scripts/analysis/critique.mjs', import.meta.url)
  const child = spawnSync(process.execPath, ['--input-type=module', '-'], {
    input: `import { createCritique } from ${JSON.stringify(url.href)}; console.log(typeof createCritique)`,
    encoding: 'utf8',
  })
  assert.equal(child.status, 0, child.stderr)
  assert.equal(child.stdout.trim(), 'function')
})
