import { closeSync, existsSync, fstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const usage = 'node scripts/analysis/grove.mjs path.json'

function requireValid(ok, message) {
  if (!ok) throw new Error(message)
}

const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const label = (v) => typeof v === 'string' && v.length <= 128 && v.trim() !== ''
const dimension = (v) => Number.isFinite(v) && Math.abs(v) <= 1e9
const count = (v) => Number.isSafeInteger(v) && v >= 0
const stats = (v) => object(v) && count(v.calls) && count(v.triangles)
const disk = (v) => dimension(v.x) && dimension(v.z) && dimension(v.r) && v.r >= 0

function rows(name, list, limit) {
  requireValid(Array.isArray(list) && list.length <= limit, name + ' must be an array of at most ' + limit)
  const ids = new Set()
  for (const row of list) {
    requireValid(object(row) && label(row.id), name + ' needs nonblank string IDs of at most 128 characters')
    requireValid(!ids.has(row.id), 'Duplicate ' + name + ' ID: ' + row.id)
    ids.add(row.id)
  }
}

function segments({ id, width, points }) {
  requireValid(dimension(width) && width > 0, 'Invalid route width: ' + id)
  requireValid(Array.isArray(points) && points.length >= 2 && points.length <= 10_001, 'Invalid route points: ' + id)
  for (const p of points)
    requireValid(Array.isArray(p) && p.length === 2 && dimension(p[0]) && dimension(p[1]), 'Expected [x,z]: ' + id)
  return points.slice(1).map(([endX, endZ], i) => {
    const [x, z] = points[i]
    const dx = endX - x, dz = endZ - z
    const length = Math.hypot(dx, dz)
    requireValid(length > 0, 'Zero-length route segment: ' + id)
    return { x, z, endX, endZ, length, ux: dx / length, uz: dz / length }
  })
}

function distance(plant, s) {
  const x = plant.x - s.x, z = plant.z - s.z
  const along = x * s.ux + z * s.uz
  if (along <= 0) return Math.hypot(x, z)
  if (along >= s.length) return Math.hypot(plant.x - s.endX, plant.z - s.endZ)
  return Math.abs(x * s.uz - z * s.ux)
}

function paths(plants, routes, lines) {
  const result = { status: routes.length ? 'clear' : 'not-tested', static: 0, windOnly: 0, examples: [], tightest: [] }
  // Test each plant once per route. The nearest segment catches corners, crossings and round end caps.
  for (const [i, route] of routes.entries()) {
    const line = lines[i]
    let tightest = null
    for (const plant of plants) {
      let nearest = Infinity, segment = 0
      for (let j = 0; j < line.length; j++) {
        const d = distance(plant, line[j])
        if (d < nearest) {
          nearest = d
          segment = j
        }
      }
      const drift = plant.drift ?? 0
      const radius = route.width / 2 + plant.r
      // A tangent is allowed. Avoid roundoff-only collisions on decimal inputs.
      const clearance = nearest - radius
      const remaining = clearance - drift
      if (!tightest || remaining < tightest.remaining)
        tightest = { route: route.id, plant: plant.id, segment, clearance, drift, remaining }
      if (clearance >= drift - 8 * Number.EPSILON * (radius + drift)) continue
      const atRest = clearance < -8 * Number.EPSILON * radius
      result.status = 'blocked'
      const total = ++result[atRest ? 'static' : 'windOnly']
      if (total <= 12)
        result.examples.push({
          route: route.id, plant: plant.id, segment, issue: atRest ? 'static' : 'wind-only', clearance, drift,
        })
    }
    if (tightest) result.tightest.push(tightest)
  }
  return result
}

function sample(zone, plants) {
  const { id, min, max } = zone
  const kinds = new Map()
  let count = 0
  for (const p of plants) {
    if (Math.hypot(p.x - zone.x, p.z - zone.z) > zone.r * (1 + 8 * Number.EPSILON)) continue
    count++
    kinds.set(p.kind, (kinds.get(p.kind) ?? 0) + 1)
  }
  let dominantKind = null, dominantCount = 0
  for (const [kind, n] of kinds) {
    if (n > dominantCount) {
      dominantKind = kind
      dominantCount = n
    }
  }
  const flag = count < min ? 'sparse' : count > max ? 'dense' : 'within-range'
  return { id, count, min, max, flag, dominantKind, dominantCount }
}

/** Audit flat XZ footprints. A route includes its full width. Drift is additional horizontal reach. */
export function auditGrove(input) {
  requireValid(object(input), 'Expected an object')
  const { plants, routes = [], zones = [], views = [], budget } = input
  rows('plants', plants, 100_000)
  rows('routes', routes, 256)
  rows('zones', zones, 256)
  rows('views', views, 256)
  requireValid(views.length ? stats(budget) : budget === undefined, 'Provide budget and nonempty views together')
  requireValid(routes.length || zones.length || views.length, 'Provide at least one route, zone or budget check')
  for (const p of plants) {
    requireValid(disk(p) && label(p.kind), 'Invalid plant x,z,r or kind: ' + p.id)
    requireValid(p.drift === undefined || (dimension(p.drift) && p.drift >= 0), 'Invalid drift: ' + p.id)
  }
  for (const zone of zones) {
    requireValid(disk(zone) && zone.r > 0, 'Invalid zone x,z,r: ' + zone.id)
    requireValid(count(zone.min) && count(zone.max) && zone.min <= zone.max, 'Invalid min/max: ' + zone.id)
  }
  for (const v of views) requireValid(stats(v), 'Invalid view calls/triangles: ' + v.id)
  let n = 0
  const lines = routes.map((route) => {
    const line = segments(route)
    n += line.length
    requireValid(n <= 10_000, 'At most 10000 segments per audit')
    return line
  })
  requireValid(plants.length * (n + zones.length) <= 5_000_000, 'Split the audit into smaller regions')
  const routeReport = paths(plants, routes, lines)
  const samples = zones.map((zone) => sample(zone, plants))
  const outside = samples.some((s) => s.flag !== 'within-range')
  const exceeded = views
    .filter((v) => v.calls > budget.calls || v.triangles > budget.triangles)
    .map(({ id, calls, triangles }) => ({ id, calls, triangles }))
  return {
    blocked: routeReport.status === 'blocked' || exceeded.length > 0,
    routes: routeReport,
    zones: { status: !samples.length ? 'not-tested' : outside ? 'review' : 'within-range', samples },
    performance: { status: !views.length ? 'not-tested' : exceeded.length ? 'blocked' : 'clear', exceeded },
  }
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
if (entry && existsSync(entry) && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  try {
    requireValid(process.argv.length === 3, usage)
    const report = auditGrove(readInput(process.argv[2]))
    console.log(JSON.stringify(report))
    process.exitCode = report.blocked ? 1 : 0
  } catch (error) {
    console.log(JSON.stringify({ error: error.message }))
    process.exitCode = 2
  }
}
