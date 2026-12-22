import { existsSync, realpathSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readManifest } from './manifest.mjs'
import { readPng } from './compare.mjs'
import { checkRegions } from './regions.mjs'

const usage = 'node scripts/analysis/batch.mjs plan.json'

function fields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Expected an object')
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw Error('Unexpected field: ' + key)
  }
}

function idOf(value) {
  if (typeof value !== 'string' || !/^[\p{L}\p{M}\p{N}_.-]{1,64}$/u.test(value))
    throw Error('Expected a request or case ID of 1..64 letters, numbers, marks, underscores, dots or hyphens')
  return value.normalize('NFC')
}

function list(items, key, min = 1) {
  if (!Array.isArray(items) || items.length < min || items.length > 64)
    throw Error('Expected ' + min + '..64 entries in ' + key)
  return items
}

// Plan coverage is independent of the screenshots. Dropping a row must not silently relax the request.
function validatePlan({ requests, controls = [], cases }) {
  const expected = new Map()
  const ids = new Set()
  for (const request of list(requests, 'requests')) {
    fields(request, ['id', 'cases'])
    const name = idOf(request.id)
    if (ids.has(name)) throw Error('Duplicate request: ' + name)
    ids.add(name)
    for (const id of list(request.cases, 'cases').map(idOf)) {
      if (!expected.has(id)) expected.set(id, new Set())
      const names = expected.get(id)
      if (names.has(name)) throw Error('Duplicate case for ' + name + ': ' + id)
      names.add(name)
    }
  }
  for (const id of list(controls, 'controls', 0).map(idOf)) {
    if (expected.has(id)) throw Error('Duplicate or conflicting control: ' + id)
    expected.set(id, new Set())
  }
  for (const row of list(cases, 'cases')) {
    fields(row, ['id', 'before', 'after', 'target', 'regions'])
    const id = idOf(row.id)
    const names = expected.get(id)
    if (!names) throw Error('Unexpected or duplicate case: ' + id)
    if (names.size === 0) {
      if (row.target !== undefined || row.regions !== undefined)
        throw Error('Control must only have before and after: ' + id)
    } else {
      for (const region of list(row.regions, 'regions')) {
        fields(region, ['name', 'x', 'y', 'width', 'height'])
        const name = idOf(region.name)
        if (!names.delete(name)) throw Error('Unexpected or duplicate region in ' + id + ': ' + name)
      }
      if (names.size) throw Error('Missing regions in ' + id + ': ' + [...names].join(', '))
    }
    expected.delete(id)
  }
  if (expected.size) throw Error('Missing cases: ' + [...expected.keys()].join(', '))
}

function evaluate(row, base, threshold, files) {
  const id = idOf(row.id)
  function load(key) {
    const file = row[key]
    if (typeof file !== 'string' || !file.trim()) throw Error('Expected a PNG path: ' + key)
    const path = resolve(base, file)
    const stat = statSync(path, { bigint: true })
    if (!stat.isFile()) throw Error('Expected a regular file: ' + key)
    const identity = stat.ino ? stat.dev + ':' + stat.ino : realpathSync(path)
    const previous = files.get(identity)
    if (previous && (previous.id === id || previous.key === 'after' || key === 'after'))
      throw Error('Reused image: ' + file)
    files.set(identity, { id, key })
    return readPng(path)
  }
  const after = load('after')
  const before = load('before')
  if (row.regions === undefined) {
    // Whole-image controls use exactly the same alpha and threshold semantics as edits.
    const { width, height } = before
    const full = { name: 'control', x: 0, y: 0, width, height }
    const { targets: [change] } = checkRegions(before, after, [full], { threshold })
    const { changedPixels, firstChange } = change
    return { id, width, height, status: changedPixels ? 'failed' : 'matched', control: { changedPixels, firstChange } }
  }
  const reference = row.target === undefined ? undefined : load('target')
  const { matched, ...evidence } = checkRegions(before, after, row.regions, { threshold, reference })
  const status = !matched ? 'failed' : reference ? 'matched' : 'unverified'
  return { id, status, hasTarget: !!reference, ...evidence }
}

export function checkBatch(plan, base) {
  fields(plan, ['requests', 'controls', 'cases', 'threshold'])
  validatePlan(plan)
  const { threshold = 0 } = plan
  const files = new Map()
  const cases = plan.cases.map((row) => {
    try {
      return evaluate(row, base, threshold, files)
    } catch (cause) {
      throw Error(row.id + ': ' + cause.message, { cause })
    }
  })
  const failed = cases.filter((row) => row.status === 'failed').map((row) => row.id)
  const withoutTarget = cases.filter((row) => row.hasTarget === false).map((row) => row.id)
  const status = failed.length ? 'failed' : withoutTarget.length ? 'unverified' : 'matched'
  return { status, threshold, failed, withoutTarget, cases }
}

function main() {
  const path = process.argv[2]
  if (process.argv.length === 3 && path === '--help') return console.log(usage)
  if (process.argv.length !== 3 || !path || path.startsWith('-')) throw Error(usage)
  const plan = readManifest(path, 2 ** 20)
  const result = checkBatch(plan, dirname(resolve(path)))
  console.log(JSON.stringify(result))
  process.exitCode = { matched: 0, failed: 1, unverified: 3 }[result.status]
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
