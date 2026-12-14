import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { auditGrove } from '../scripts/analysis/grove.mjs'

const plant = (id, x, z, r = 0.5, drift = 0) => ({ id, kind: 'pine', x, z, r, drift })
const path = { id: 'bend', width: 2, points: [[0, 0], [10, 0], [10, 10]] }
const zone = { id: 'bank', x: 0, z: 0, r: 1, min: 1, max: 2 }
const budget = { calls: 150, triangles: 300_000 }

test('a gust blocks a clear lane until the plant moves outside the swept area', () => {
  const sample = {
    plants: [plant('reed-1', 3, 1.7, 0.5, 0.3)],
    routes: [path],
    zones: [{ ...zone, x: 3, z: 2 }],
  }
  const before = auditGrove(sample)
  assert.equal(before.routes.static, 0)
  assert.equal(before.routes.windOnly, 1)
  assert.equal(before.routes.tightest[0].plant, 'reed-1')
  assert.ok(Math.abs(before.routes.tightest[0].remaining + 0.1) < 1e-10)
  sample.plants[0].z = 1.9
  const after = auditGrove(sample)
  assert.equal(after.blocked, false)
  assert.equal(after.zones.status, 'within-range')
  assert.ok(Math.abs(after.routes.tightest[0].remaining - 0.1) < 1e-10)
})

test('reports the most constrained plant per route after wind, including clear routes', () => {
  const routes = [path, { id: 'next', points: [[2, 9], [7, 9]], width: 1 }]
  const plants = [plant('near', 3, 2), plant('gust', 4, 3, 0.5, 1.2), plant('other', 3, 7)]
  const report = auditGrove({ plants, routes })
  assert.equal(report.blocked, false)
  assert.deepEqual(report.routes.tightest.map(m => [m.route, m.plant]), [['bend', 'gust'], ['next', 'other']])
  assert.deepEqual(auditGrove({ plants: [], routes }).routes.tightest, [])
})

test('route uses segment interiors, end caps and nearest bend, counting each plant once per route', () => {
  const plants = [
    plant('mid', 5, -1), plant('end', 10, 11), plant('joint', 9.2, 0.9),
    plant('beyond-end', 10, 13), plant('before-start', -2, 0),
  ]
  const { blocked, routes, zones, performance } = auditGrove({ plants, routes: [path] })
  assert.equal(blocked, true)
  assert.equal(routes.static, 3)
  assert.equal(routes.windOnly, 0)
  assert.deepEqual(routes.examples.map((e) => [e.plant, e.segment]), [['mid', 0], ['end', 1], ['joint', 1]])
  assert.equal(routes.examples[0].clearance, -0.5)
  assert.equal(zones.status, 'not-tested')
  assert.equal(performance.status, 'not-tested')
})

test('diagonal tangent and decimal tangent are clear, extra reach is wind-only', () => {
  const diagonal = { id: 'slope', width: 1, points: [[0, 0], [6, 8]] }
  const plants = [plant('touch', 3.8, 3.4), plant('gust', 4.6, 2.8, 0.5, 1.2)]
  const { routes } = auditGrove({ plants, routes: [diagonal] })
  assert.equal(routes.static, 0)
  assert.equal(routes.windOnly, 1)
  assert.equal(routes.examples[0].issue, 'wind-only')
  assert.equal(routes.examples[0].plant, 'gust')
  assert.ok(Math.abs(routes.examples[0].clearance - 1) < 1e-10)
  const touch = auditGrove({ plants: [plant('edge', 4, 0.3, 0.1, 0.1)], routes: [{ ...path, width: 0.2 }] })
  assert.equal(touch.routes.status, 'clear')
  const windy = auditGrove({ plants: [plant('windy', 4, 1.4999999, 0.5, 1e9)], routes: [path] })
  assert.equal(windy.routes.static, 1)
})

test('counts use plant centers and include zone boundary, with designer ranges and dominant kind as hints', () => {
  const plants = [
    { ...plant('a', 1, 0), kind: 'moss' }, plant('b', -0.1, 0.4),
    plant('c', 0.5, 0), plant('d', 1.1, 0, 4),
  ]
  const zones = [zone, { ...zone, id: 'empty', x: 10 }, { ...zone, id: 'wider', max: 3 }]
  const result = auditGrove({ plants, zones })
  assert.equal(result.blocked, false)
  assert.equal(result.routes.status, 'not-tested')
  assert.equal(result.zones.status, 'review')
  assert.deepEqual(result.zones.samples.map((s) => [s.flag, s.count, s.dominantKind, s.dominantCount]), [
    ['dense', 3, 'pine', 2], ['sparse', 0, null, 0], ['within-range', 3, 'pine', 2],
  ])
  const bare = auditGrove({ plants: [], zones: [{ ...zone, min: 0 }] })
  assert.equal(bare.zones.status, 'within-range')
  const edge = auditGrove({ plants: [plant('p', 0.4, 0)], zones: [{ ...zone, x: 0.1, r: 0.3 }] })
  assert.equal(edge.zones.samples[0].count, 1)
})

test('budget checks exact limits and individual views independently', () => {
  const views = [
    { ...budget, id: 'exact' }, { ...budget, id: 'near', triangles: 300_001 },
    { ...budget, id: 'turn', calls: 151 },
  ]
  const result = auditGrove({ plants: [], views, budget })
  assert.equal(result.blocked, true)
  assert.equal(result.performance.status, 'blocked')
  assert.deepEqual(result.performance.exceeded, views.slice(1))
  assert.equal(auditGrove({ plants: [], views: [views[0]], budget }).performance.status, 'clear')
})

test('invalid or incomplete audits cannot produce a pass', () => {
  const p = plant('a', 1, 0)
  const base = { plants: [p], zones: [zone] }
  for (const patch of [
    { plants: undefined }, { zones: [] }, { plants: [p, p] }, { plants: [{ ...p, kind: '' }] },
    { plants: [{ ...p, drift: null }] }, { plants: [{ ...p, drift: -1 }] }, { plants: [plant('p', 0, 0, -2)] },
    { routes: [path, path] }, { routes: [{ ...path, points: [[2, 3], [2, 3]] }] },
    { routes: [{ ...path, points: [[2, 3], [3, Infinity]] }] }, { routes: [{ ...path, width: 0 }] },
    { zones: [zone, zone] }, { zones: [{ ...zone, min: 3 }] }, { zones: [{ ...zone, min: 0.5 }] },
    { budget }, { budget, views: [{ id: 'x', calls: 1, triangles: NaN }] }, { views: [{ id: 'x', ...budget }] },
  ]) assert.throws(() => auditGrove({ ...base, ...patch }))
})

test('work and examples are bounded', () => {
  const plants = Array.from({ length: 1001 }, (_, i) => plant(String(i), 3, 0))
  const report = auditGrove({ plants, routes: [path] })
  assert.equal(report.routes.examples.length, 12)
  assert.equal(report.routes.static, plants.length)
  const points = Array.from({ length: 5001 }, (_, i) => [i, 0])
  assert.throws(() => auditGrove({ plants, routes: [{ ...path, points }] }), /Split/)
})

test('import from a piped ESM script does not start the CLI', () => {
  const url = new URL('../scripts/analysis/grove.mjs', import.meta.url)
  const child = spawnSync(process.execPath, ['--input-type=module', '-'], {
    input: `import { auditGrove } from ${JSON.stringify(url.href)}; console.log(typeof auditGrove)`, encoding: 'utf8',
  })
  assert.equal(child.status, 0, child.stderr)
  assert.equal(child.stdout.trim(), 'function')
})

test('CLI returns a JSON report on success, blockage, and invalid data', () => {
  const script = fileURLToPath(new URL('../scripts/analysis/grove.mjs', import.meta.url))
  const cwd = mkdtempSync(join(tmpdir(), 'dm-grove-'))
  const name = '숲 테스트.json'
  const file = join(cwd, name)
  function run(data, expected) {
    writeFileSync(file, data)
    const child = spawnSync(process.execPath, [script, name], { cwd, encoding: 'utf8' })
    assert.equal(child.status, expected, child.stderr)
    return JSON.parse(child.stdout)
  }
  try {
    assert.equal(run('\uFEFF' + JSON.stringify({ plants: [], routes: [path] }), 0).blocked, false)
    assert.equal(run(JSON.stringify({ plants: [plant('a', 0, 0)], routes: [path] }), 1).blocked, true)
    assert.match(run('{"secret":', 2).error, /^Invalid UTF-8 JSON$/)
    assert.match(run('{}', 2).error, /plants/)
  } finally {
    unlinkSync(file)
    rmdirSync(cwd)
  }
})
