import { existsSync, realpathSync } from 'node:fs'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { readPng } from './compare.mjs'
import { compareMetrics } from './metrics.mjs'

const usage =
  'node scripts/analysis/continuity.mjs moving.png paused.png restored.png [--region x,y,width,height] [--threshold 12]'

function isImage(image) {
  return (
    image !== null &&
    typeof image === 'object' &&
    Number.isSafeInteger(image.width) &&
    image.width > 0 &&
    Number.isSafeInteger(image.height) &&
    image.height > 0 &&
    Buffer.isBuffer(image.data) &&
    image.data.length === image.width * image.height * 4
  )
}

function summarizePair(before, after, options) {
  const { difference, silhouetteIoU } = compareMetrics(before, after, options)
  return {
    changedPixels: difference.changedPixels,
    changedRatio: difference.changedRatio,
    meanAbsoluteChannelDelta: difference.meanAbsoluteChannelDelta,
    silhouetteIoU,
    region: difference.region ?? null,
  }
}

/** Compare three same-viewpoint PNG frames pairwise without assigning a pass or grade. */
export function analyzeContinuity(moving, paused, restored, { threshold = 12, region } = {}) {
  if (!isImage(moving) || !isImage(paused) || !isImage(restored)) {
    throw new Error('Expected three decoded RGBA8 PNG images')
  }
  if (
    moving.width !== paused.width ||
    moving.height !== paused.height ||
    moving.width !== restored.width ||
    moving.height !== restored.height
  ) {
    throw new Error('Expected three PNG images with matching dimensions')
  }

  const options = { threshold, region }
  const movingVsPaused = summarizePair(moving, paused, options)
  const pausedVsRestored = summarizePair(paused, restored, options)
  const movingVsRestored = summarizePair(moving, restored, options)

  const box = region ? { x: region[0], y: region[1], width: region[2], height: region[3] } : null
  return {
    dimensions: { width: moving.width, height: moving.height },
    options: { threshold, region: box },
    pairs: { movingVsPaused, pausedVsRestored, movingVsRestored },
  }
}

function main() {
  const str = { type: 'string' }
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { region: str, threshold: str },
  })
  if (positionals.length !== 3) throw new Error(usage)
  if (values.region !== undefined && !/^\d+(,\d+){3}$/.test(values.region)) {
    throw new Error('Use --region x,y,width,height')
  }
  if (values.threshold !== undefined && !/^\d+$/.test(values.threshold)) {
    throw new Error('threshold must be an integer 0..255')
  }
  const threshold = values.threshold === undefined ? 12 : Number(values.threshold)
  const region = values.region?.split(',').map(Number)
  const [moving, paused, restored] = positionals.map(readPng)
  const summary = analyzeContinuity(moving, paused, restored, { threshold, region })
  console.log(
    JSON.stringify({
      files: {
        moving: basename(positionals[0]),
        paused: basename(positionals[1]),
        restored: basename(positionals[2]),
      },
      ...summary,
    }),
  )
}

const entry = process.argv[1]
if (entry && existsSync(entry) && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    main()
    process.exitCode = 0
  } catch (error) {
    console.log(JSON.stringify({ error: error.message }))
    process.exitCode = 2
  }
}
