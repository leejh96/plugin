import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { analyzeContinuity } from '../scripts/analysis/continuity.mjs'
import { compare, compareMetrics } from '../scripts/analysis/metrics.mjs'
import { encodePng } from '../scripts/analysis/png.mjs'

const cli = fileURLToPath(new URL('../scripts/analysis/continuity.mjs', import.meta.url))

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

function withRect(width, height, bg, rect, fg) {
  return makeFrame(width, height, (x, y) =>
    rect && x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height ? fg : bg,
  )
}

function runCli(args, cwd) {
  const child = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' })
  return { status: child.status, stdout: child.stdout, stderr: child.stderr, json: JSON.parse(child.stdout) }
}

function makeDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dm-continuity '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('detects middle-frame-only disappearance via pairwise metrics without auto-pass fields', (t) => {
  const dir = makeDir(t)
  const bg = [30, 36, 44, 255]
  const strand = [220, 190, 150, 255]
  const patch = { x: 2, y: 2, width: 4, height: 3 }
  const moving = withRect(10, 10, bg, patch, strand)
  const paused = withRect(10, 10, bg, null, strand)
  const restored = withRect(10, 10, bg, patch, strand)

  const mPath = join(dir, '이동 중.png')
  const pPath = join(dir, '멈춤.png')
  const rPath = join(dir, '복원 후.png')
  writeFileSync(mPath, encodePng(moving))
  writeFileSync(pPath, encodePng(paused))
  writeFileSync(rPath, encodePng(restored))

  const res = runCli([mPath, pPath, rPath], dir)
  assert.equal(res.status, 0, res.stderr)
  assert.deepEqual(Object.keys(res.json).sort(), ['dimensions', 'files', 'options', 'pairs'])
  assert.deepEqual(res.json.files, { moving: '이동 중.png', paused: '멈춤.png', restored: '복원 후.png' })
  assert.ok(!res.stdout.includes(dir))
  assert.deepEqual(res.json.dimensions, { width: 10, height: 10 })
  assert.deepEqual(res.json.options, { threshold: 12, region: null })
  assert.equal(res.json.pairs.movingVsPaused.changedPixels, 12)
  assert.equal(res.json.pairs.pausedVsRestored.changedPixels, 12)
  assert.equal(res.json.pairs.movingVsRestored.changedPixels, 0)
  assert.equal(res.json.pairs.movingVsRestored.meanAbsoluteChannelDelta, 0)

  // Transparent background preserves silhouette IoU signal for middle-frame drop.
  const clear = [0, 0, 0, 0]
  const body = [90, 120, 160, 255]
  const withFeature = makeFrame(8, 8, (x, y) => (x >= 2 && x < 6 && y >= 2 && y < 6 ? body : clear))
  const missingHalf = makeFrame(8, 8, (x, y) => (x >= 2 && x < 4 && y >= 2 && y < 6 ? body : clear))
  const alphaSummary = analyzeContinuity(withFeature, missingHalf, withFeature)
  assert.equal(alphaSummary.pairs.movingVsPaused.silhouetteIoU, 0.5)
  assert.equal(alphaSummary.pairs.pausedVsRestored.silhouetteIoU, 0.5)
  assert.equal(alphaSummary.pairs.movingVsRestored.silhouetteIoU, 1)
})

test('detects moving-only difference where hold-paused and restored match', (t) => {
  const dir = makeDir(t)
  const bg = [26, 30, 38, 255]
  const strand = [210, 175, 130, 255]
  const patch = { x: 3, y: 2, width: 4, height: 2 }

  const moving = withRect(10, 10, bg, null, strand)
  const paused = withRect(10, 10, bg, patch, strand)
  const restored = withRect(10, 10, bg, patch, strand)

  const mPath = join(dir, 'moving.png')
  const pPath = join(dir, 'paused.png')
  const rPath = join(dir, 'restored.png')
  writeFileSync(mPath, encodePng(moving))
  writeFileSync(pPath, encodePng(paused))
  writeFileSync(rPath, encodePng(restored))

  const res = runCli([mPath, pPath, rPath, '--region', '3,2,4,2'], dir)
  assert.equal(res.status, 0, res.stderr)
  assert.equal(res.json.pairs.movingVsPaused.changedPixels, 8)
  assert.equal(res.json.pairs.movingVsRestored.changedPixels, 8)
  assert.equal(res.json.pairs.pausedVsRestored.changedPixels, 0)
  assert.equal(res.json.pairs.pausedVsRestored.meanAbsoluteChannelDelta, 0)
  assert.deepEqual(res.json.pairs.movingVsPaused.region, { inside: 8, outside: 0, firstOutside: null })
  assert.deepEqual(res.json.pairs.movingVsRestored.region, { inside: 8, outside: 0, firstOutside: null })
  assert.deepEqual(res.json.pairs.pausedVsRestored.region, { inside: 0, outside: 0, firstOutside: null })
})

test('detects delayed change occurring only after restore', (t) => {
  const dir = makeDir(t)
  const bg = [24, 28, 36, 255]
  const beforeColor = [140, 140, 150, 255]
  const afterColor = [235, 220, 170, 255]
  const buckle = { x: 4, y: 4, width: 3, height: 2 }

  const moving = withRect(12, 12, bg, buckle, beforeColor)
  const paused = withRect(12, 12, bg, buckle, beforeColor)
  const restored = withRect(12, 12, bg, buckle, afterColor)

  const mPath = join(dir, 'moving.png')
  const pPath = join(dir, 'paused.png')
  const rPath = join(dir, 'restored.png')
  writeFileSync(mPath, encodePng(moving))
  writeFileSync(pPath, encodePng(paused))
  writeFileSync(rPath, encodePng(restored))

  const res = runCli([mPath, pPath, rPath], dir)
  assert.equal(res.status, 0, res.stderr)
  assert.equal(res.json.pairs.movingVsPaused.changedPixels, 0)
  assert.equal(res.json.pairs.movingVsPaused.changedRatio, 0)
  assert.equal(res.json.pairs.pausedVsRestored.changedPixels, 6)
  assert.equal(res.json.pairs.movingVsRestored.changedPixels, 6)
  assert.equal(res.json.pairs.pausedVsRestored.changedRatio, 6 / 144)
})

test('reports stable frames and respects --threshold without issuing an automatic pass', (t) => {
  const dir = makeDir(t)
  const base = withRect(8, 8, [40, 44, 52, 255], { x: 1, y: 1, width: 4, height: 4 }, [120, 130, 140, 255])
  const subtle = withRect(8, 8, [40, 44, 52, 255], { x: 1, y: 1, width: 4, height: 4 }, [126, 130, 140, 255])

  const mPath = join(dir, 'm.png')
  const pPath = join(dir, 'p.png')
  const rPath = join(dir, 'r.png')
  writeFileSync(mPath, encodePng(base))
  writeFileSync(pPath, encodePng(subtle))
  writeFileSync(rPath, encodePng(base))

  const exact = analyzeContinuity(base, base, base)
  assert.deepEqual(Object.keys(exact).sort(), ['dimensions', 'options', 'pairs'])
  for (const key of ['movingVsPaused', 'pausedVsRestored', 'movingVsRestored']) {
    assert.equal(exact.pairs[key].changedPixels, 0)
    assert.equal(exact.pairs[key].meanAbsoluteChannelDelta, 0)
    assert.equal(exact.pairs[key].region, null)
  }

  const defaultThreshold = runCli([mPath, pPath, rPath], dir)
  assert.equal(defaultThreshold.status, 0, defaultThreshold.stderr)
  assert.equal(defaultThreshold.json.options.threshold, 12)
  assert.equal(defaultThreshold.json.pairs.movingVsPaused.changedPixels, 0)
  assert.ok(defaultThreshold.json.pairs.movingVsPaused.meanAbsoluteChannelDelta > 0)

  const tightThreshold = runCli([mPath, pPath, rPath, '--threshold', '5'], dir)
  assert.equal(tightThreshold.status, 0, tightThreshold.stderr)
  assert.equal(tightThreshold.json.options.threshold, 5)
  assert.equal(tightThreshold.json.pairs.movingVsPaused.changedPixels, 16)
  assert.equal(tightThreshold.json.pairs.pausedVsRestored.changedPixels, 16)
  assert.equal(tightThreshold.json.pairs.movingVsRestored.changedPixels, 0)
})

test('tracks changes inside and outside --region across all three pairs', (t) => {
  const dir = makeDir(t)
  const bg = [20, 24, 30, 255]
  const moving = withRect(10, 10, bg, null, bg)
  const paused = makeFrame(10, 10, (x, y) => {
    if (x >= 2 && x < 5 && y >= 2 && y < 4) return [240, 200, 160, 255] // 6 px inside region
    if (x === 8 && y === 7) return [250, 90, 90, 255] // 1 px outside region
    return bg
  })
  const restored = makeFrame(10, 10, (x, y) => (x === 8 && y === 7 ? [250, 90, 90, 255] : bg))

  const mPath = join(dir, 'm.png')
  const pPath = join(dir, 'p.png')
  const rPath = join(dir, 'r.png')
  writeFileSync(mPath, encodePng(moving))
  writeFileSync(pPath, encodePng(paused))
  writeFileSync(rPath, encodePng(restored))

  const res = runCli([mPath, pPath, rPath, '--region', '2,2,3,2'], dir)
  assert.equal(res.status, 0, res.stderr)
  assert.deepEqual(res.json.options.region, { x: 2, y: 2, width: 3, height: 2 })
  assert.deepEqual(res.json.pairs.movingVsPaused.region, { inside: 6, outside: 1, firstOutside: { x: 8, y: 7 } })
  assert.deepEqual(res.json.pairs.pausedVsRestored.region, { inside: 6, outside: 0, firstOutside: null })
  assert.deepEqual(res.json.pairs.movingVsRestored.region, { inside: 0, outside: 1, firstOutside: { x: 8, y: 7 } })
})

test('rejects invalid inputs, bad regions/thresholds, corrupt PNGs and mismatched dimensions', (t) => {
  const dir = makeDir(t)
  const small = withRect(4, 4, [10, 10, 10, 255], null, [10, 10, 10, 255])
  const bigger = withRect(6, 4, [10, 10, 10, 255], null, [10, 10, 10, 255])

  assert.throws(() => analyzeContinuity(null, small, small), /RGBA8/)
  assert.throws(() => analyzeContinuity(small, bigger, small), /dimensions/)
  assert.throws(() => analyzeContinuity(small, small, small, { threshold: -1 }), /threshold/)
  assert.throws(() => analyzeContinuity(small, small, small, { threshold: 256 }), /threshold/)
  assert.throws(() => analyzeContinuity(small, small, small, { region: [0, 0, 5, 4] }), /region/)
  assert.throws(() => analyzeContinuity(small, small, small, { region: null }), /region/)

  const okA = join(dir, 'a.png')
  const okB = join(dir, 'b.png')
  const okC = join(dir, 'c.png')
  const wide = join(dir, 'wide.png')
  const bad = join(dir, 'corrupt.png')
  writeFileSync(okA, encodePng(small))
  writeFileSync(okB, encodePng(small))
  writeFileSync(okC, encodePng(small))
  writeFileSync(wide, encodePng(bigger))
  writeFileSync(bad, 'not a png')

  for (const args of [
    [],
    [okA, okB],
    [okA, okB, okC, okA],
    [okA, okB, join(dir, 'missing.png')],
    [okA, bad, okC],
    [okA, wide, okC],
    [okA, okB, okC, '--region', '0,0,2'],
    [okA, okB, okC, '--region', '0,0,0,2'],
    [okA, okB, okC, '--region', '2,2,4,4'],
    [okA, okB, okC, '--threshold', ''],
    [okA, okB, okC, '--threshold', '256'],
    [okA, okB, okC, '--threshold', '12.5'],
    [okA, okB, okC, '--threshold=-1'],
    [okA, okB, okC, '--unknown', '1'],
  ]) {
    const res = runCli(args, dir)
    assert.equal(res.status, 2, JSON.stringify(args))
    assert.equal(typeof res.json.error, 'string')
    assert.ok(res.json.error.length > 0)
  }
})

test('matches compare() exactly across values, alpha edge cases and regions while preserving compare() API', () => {
  const clear = [0, 0, 0, 0]
  const solid = [60, 90, 130, 255]
  const lowAlpha = [220, 180, 140, 127]
  const atAlpha = [220, 180, 140, 128]
  const bright = [240, 210, 170, 255]

  const empty = makeFrame(4, 4, () => clear)
  const opaque = makeFrame(4, 4, () => solid)
  const partialA = makeFrame(4, 4, (x, y) => {
    if (x === 0 && y === 0) return lowAlpha
    if (x === 1 && y === 1) return atAlpha
    if (x === 2 && y === 1) return solid
    return clear
  })
  const partialB = makeFrame(4, 4, (x, y) => {
    if (x === 0 && y === 0) return atAlpha
    if (x === 2 && y === 1) return bright
    if (x === 3 && y === 3) return solid
    return clear
  })
  const disjoint = makeFrame(4, 4, (x, y) => (x === 3 && y === 3 ? solid : clear))

  for (const [a, b, opts] of [
    [empty, empty, {}],
    [empty, partialA, {}],
    [partialA, opaque, {}],
    [opaque, opaque, {}],
    [partialA, disjoint, {}],
    [partialA, partialB, { threshold: 8, region: [1, 1, 2, 2] }],
    [opaque, partialB, { threshold: 0, region: [0, 0, 2, 2] }],
  ]) {
    const full = compare(a, b, opts)
    const fast = compareMetrics(a, b, opts)
    assert.deepEqual(fast.difference, full.metrics.difference)
    assert.equal(fast.silhouetteIoU, full.metrics.silhouetteIoU)

    const continuity = analyzeContinuity(a, b, a, { threshold: opts.threshold, region: opts.region })
    assert.deepEqual(continuity.pairs.movingVsPaused, {
      changedPixels: full.metrics.difference.changedPixels,
      changedRatio: full.metrics.difference.changedRatio,
      meanAbsoluteChannelDelta: full.metrics.difference.meanAbsoluteChannelDelta,
      silhouetteIoU: full.metrics.silhouetteIoU,
      region: full.metrics.difference.region ?? null,
    })
  }

  assert.equal(compareMetrics(empty, opaque).silhouetteIoU, null)
  assert.equal(compareMetrics(partialA, disjoint).silhouetteIoU, 0)
  assert.deepEqual(compareMetrics(empty, makeFrame(2, 2, () => clear)), { difference: null, silhouetteIoU: null })

  // Existing compare() API still returns full before/after descriptions, contrast, warnings and RGBA diff.
  const fullResult = compare(partialA, partialB, {
    threshold: 8,
    alpha: 128,
    matte: '20242b',
    pair: ['ffffff', '20242b'],
    region: [1, 1, 2, 2],
  })
  assert.equal(fullResult.metrics.before.mask, 'partial')
  assert.equal(fullResult.metrics.after.mask, 'partial')
  assert.ok(fullResult.metrics.before.palette.length > 0)
  assert.ok(fullResult.metrics.before.bounds)
  assert.equal(fullResult.metrics.before.widthBandsPx.length, 10)
  assert.ok(fullResult.metrics.contrast.ratio > 14)
  assert.deepEqual(fullResult.metrics.warnings, [])
  assert.deepEqual(fullResult.metrics.options.region, { x: 1, y: 1, width: 2, height: 2 })
  assert.equal(fullResult.diff.width, 4)
  assert.equal(fullResult.diff.height, 4)
  assert.equal(fullResult.diff.data.length, 4 * 4 * 4)
})

test('import from a piped ESM script has no CLI side effects', () => {
  const url = new URL('../scripts/analysis/continuity.mjs', import.meta.url)
  const child = spawnSync(process.execPath, ['--input-type=module', '-'], {
    input: `import { analyzeContinuity } from ${JSON.stringify(url.href)}; console.log(typeof analyzeContinuity)`,
    encoding: 'utf8',
  })
  assert.equal(child.status, 0, child.stderr)
  assert.equal(child.stdout.trim(), 'function')
})
