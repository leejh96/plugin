import { closeSync, existsSync, fstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const usage = 'node scripts/analysis/frame-times.mjs run.json'
const MAX_INTERVALS = 1_000_000

function requireValid(ok, message) {
  if (!ok) throw new Error(message)
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isPositiveFinite = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0

function safeAverage(a, b) {
  const sum = a + b
  return Number.isFinite(sum) ? sum / 2 : a / 2 + b / 2
}

/** Summarize one run of frame intervals without mutating the input or assigning a grade. */
export function summarizeFrameTimes(input) {
  requireValid(isPlainObject(input), 'Expected a JSON object')
  const { intervalsMs, budgetMs } = input
  requireValid(
    Array.isArray(intervalsMs) && intervalsMs.length >= 1 && intervalsMs.length <= MAX_INTERVALS,
    'intervalsMs must be a non-empty array of at most ' + MAX_INTERVALS + ' positive finite numbers',
  )
  const hasBudget = budgetMs !== undefined
  if (hasBudget) {
    requireValid(isPositiveFinite(budgetMs), 'budgetMs must be a positive finite number')
  }

  const copy = new Array(intervalsMs.length)
  let overBudget = hasBudget ? 0 : null
  for (let i = 0; i < intervalsMs.length; i += 1) {
    const val = intervalsMs[i]
    requireValid(isPositiveFinite(val), 'intervalsMs[' + i + '] must be a positive finite number')
    copy[i] = val
    if (hasBudget && val > budgetMs) overBudget += 1
  }

  copy.sort((a, b) => a - b)

  const count = copy.length
  const mid = count >> 1
  const medianMs = count % 2 === 1 ? copy[mid] : safeAverage(copy[mid - 1], copy[mid])
  // Exact integer nearest-rank index for the 95th percentile: ceil(0.95 * count) - 1.
  const p95Index = Math.floor((count * 95 + 99) / 100) - 1
  const p95Ms = copy[p95Index]
  const maxMs = copy[count - 1]

  return { count, medianMs, p95Ms, maxMs, overBudget }
}

function readInput(path) {
  const fd = openSync(path, 'r')
  try {
    const file = fstatSync(fd)
    requireValid(file.isFile() && file.size <= 8 * 1024 * 1024, 'Expected a JSON file up to 8 MiB')
    const data = Buffer.alloc(file.size)
    let offset = 0
    while (offset < data.length) {
      const bytes = readSync(fd, data, offset, data.length - offset, offset)
      requireValid(bytes > 0, 'Truncated JSON file')
      offset += bytes
    }
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data))
    } catch {
      throw new Error('Invalid UTF-8 JSON')
    }
  } finally {
    closeSync(fd)
  }
}

const entry = process.argv[1]
if (entry && existsSync(entry) && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    requireValid(process.argv.length === 3, usage)
    const summary = summarizeFrameTimes(readInput(process.argv[2]))
    console.log(JSON.stringify(summary))
    process.exitCode = 0
  } catch (error) {
    console.log(JSON.stringify({ error: error.message }))
    process.exitCode = 2
  }
}
