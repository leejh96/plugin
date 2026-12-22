import { existsSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { readPng } from './compare.mjs'

const usage =
  'node scripts/analysis/regions.mjs before.png after.png --region name,x,y,width,height [--region ...] [--threshold 0] [--reference approved.png]'

function checkImage(image) {
  const { width, height, data } = image ?? {}
  if (
    !Number.isInteger(width) || !Number.isInteger(height) ||
    width < 1 || height < 1 || width > 16384 || height > 16384 || width * height > 4096 * 2160 ||
    !Buffer.isBuffer(data) || data.length !== width * height * 4
  ) throw Error('Expected a decoded RGBA8 PNG image')
}

function validateTargets(regions, width, height) {
  if (!Array.isArray(regions) || !regions.length || regions.length > 64)
    throw Error('Expected 1..64 --region name,x,y,width,height')
  const targets = []
  for (const item of regions) {
    const { name, x, y, width: w, height: h } = item ?? {}
    if (typeof name !== 'string' || !/^[\p{L}\p{M}\p{N}_.-]{1,64}$/u.test(name))
      throw Error('Expected a region name of 1..64 letters, numbers, marks, underscores, dots or hyphens')
    if (![x, y, w, h].every(Number.isSafeInteger) || x < 0 || y < 0 || w < 1 || h < 1 || x + w > width || y + h > height)
      throw Error('Region must fit inside the image: ' + name)
    for (const prev of targets) {
      if (prev.name === name.normalize('NFC')) throw Error('Duplicate region name: ' + name)
      if (x < prev.x + prev.width && prev.x < x + w && y < prev.y + prev.height && prev.y < y + h)
        throw Error('Overlapping regions: ' + prev.name + ', ' + name)
    }
    targets.push({ name: name.normalize('NFC'), x, y, width: w, height: h, changedPixels: 0, firstChange: null })
  }
  return targets
}

// Compare alpha and premultiplied RGB without rounding or hiding alpha changes behind a chosen matte.
function differs(a, b, i, threshold) {
  const aa = a[i + 3], ab = b[i + 3]
  if (Math.abs(aa - ab) > threshold) return true
  for (let c = i; c < i + 3; c++) {
    if (Math.abs(a[c] * aa - b[c] * ab) > threshold * 255) return true
  }
  return false
}

export function checkRegions(before, after, regions, { threshold = 0, reference } = {}) {
  if (!Number.isInteger(threshold) || threshold < 0 || threshold > 254)
    throw Error('threshold must be an integer 0..254')
  checkImage(before)
  const { width, height } = before
  for (const image of reference === undefined ? [after] : [after, reference]) {
    checkImage(image)
    if (width !== image.width || height !== image.height) throw Error('PNG dimensions must match')
  }
  const targets = validateTargets(regions, width, height)
  const outside = { changedPixels: 0, firstChange: null }
  if (reference) {
    for (const target of targets) target.reference = { mismatchedPixels: 0, firstMismatch: null }
  }
  // Disjoint rectangles allow a single row of region IDs instead of one full diff per target.
  const row = new Uint8Array(width)
  for (let y = 0; y < height; y++) {
    row.fill(0)
    for (const [index, target] of targets.entries()) {
      if (y >= target.y && y < target.y + target.height) row.fill(index + 1, target.x, target.x + target.width)
    }
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const group = row[x] ? targets[row[x] - 1] : outside
      if (differs(before.data, after.data, i, threshold)) {
        group.changedPixels++
        group.firstChange ??= { x, y }
      }
      if (group.reference && differs(reference.data, after.data, i, threshold)) {
        group.reference.mismatchedPixels++
        group.reference.firstMismatch ??= { x, y }
      }
    }
  }
  const missing = targets.filter((target) => !target.changedPixels).map((target) => target.name)
  const mismatched = targets.filter((target) => target.reference?.mismatchedPixels).map((target) => target.name)
  const matched = !missing.length && !mismatched.length && !outside.changedPixels
  return { width, height, threshold, matched, missing, mismatched, targets, outside }
}

function main() {
  if (process.argv.length === 3 && process.argv[2] === '--help') return console.log(usage)
  const many = { type: 'string', multiple: true }
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { region: many, threshold: many, reference: many },
  })
  if (positionals.length !== 2 || !values.region || values.threshold?.length > 1 || values.reference?.length > 1)
    throw Error(usage)
  const limit = values.threshold?.[0] ?? '0'
  if (!/^\d+$/.test(limit)) throw Error('threshold must be an integer 0..254')
  const targets = values.region.map((arg) => {
    const [name, ...parts] = arg.split(',')
    if (parts.length !== 4 || !parts.every((part) => /^\d+$/.test(part))) throw Error(usage)
    const [x, y, width, height] = parts.map(Number)
    return { name, x, y, width, height }
  })
  const [before, after] = positionals.map(readPng)
  const result = checkRegions(before, after, targets, {
    threshold: Number(limit),
    reference: values.reference && readPng(values.reference[0]),
  })
  console.log(JSON.stringify(result))
  if (!result.matched) process.exitCode = 1
}

const entry = process.argv[1]
if (entry && existsSync(entry) && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    main()
  } catch (error) {
    console.log(JSON.stringify({ error: error.message }))
    process.exitCode = 2
  }
}
