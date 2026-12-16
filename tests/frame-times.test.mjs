import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { summarizeFrameTimes } from '../scripts/analysis/frame-times.mjs'

test('sorts unsorted and mixed-digit intervals numerically without mutating input', () => {
  const original = [100, 2, 10, 9, 20]
  const input = { intervalsMs: original }
  const result = summarizeFrameTimes(input)
  assert.deepEqual(original, [100, 2, 10, 9, 20])
  assert.deepEqual(result, {
    count: 5,
    medianMs: 10,
    p95Ms: 100,
    maxMs: 100,
    overBudget: null,
  })
  assert.deepEqual(Object.keys(result).sort(), ['count', 'maxMs', 'medianMs', 'overBudget', 'p95Ms'])
})

test('computes exact median for even counts, single samples, and extreme finite bounds', () => {
  assert.deepEqual(summarizeFrameTimes({ intervalsMs: [24, 12, 18, 14] }), {
    count: 4,
    medianMs: 16,
    p95Ms: 24,
    maxMs: 24,
    overBudget: null,
  })
  assert.deepEqual(summarizeFrameTimes({ intervalsMs: [16.5], budgetMs: 16.5 }), {
    count: 1,
    medianMs: 16.5,
    p95Ms: 16.5,
    maxMs: 16.5,
    overBudget: 0,
  })
  const huge = summarizeFrameTimes({ intervalsMs: [1e308, 1e308] })
  assert.equal(huge.medianMs, 1e308)
  assert.equal(JSON.parse(JSON.stringify(huge)).medianMs, 1e308)

  const tiny = summarizeFrameTimes({ intervalsMs: [Number.MIN_VALUE, Number.MIN_VALUE] })
  assert.equal(tiny.medianMs, Number.MIN_VALUE)
})

test('exposes a rare hitch hidden behind nearest-rank p95 via maxMs and overBudget', () => {
  const intervalsMs = Array.from({ length: 19 }, () => 16)
  intervalsMs.push(78)
  const result = summarizeFrameTimes({ intervalsMs, budgetMs: 16.7 })
  assert.deepEqual(result, {
    count: 20,
    medianMs: 16,
    p95Ms: 16,
    maxMs: 78,
    overBudget: 1,
  })
})

test('treats budgetMs as a strict upper bound and leaves omitted budget as null', () => {
  const withBudget = summarizeFrameTimes({
    intervalsMs: [15, 16.7, 16.7, 16.7001, 22],
    budgetMs: 16.7,
  })
  assert.equal(withBudget.overBudget, 2)
  assert.equal(summarizeFrameTimes({ intervalsMs: [16.7, 16.7], budgetMs: 16.7 }).overBudget, 0)
  assert.equal(summarizeFrameTimes({ intervalsMs: [16.7, 25] }).overBudget, null)
})

test('rejects invalid inputs, empty arrays, non-positive values, and bad budgets', () => {
  for (const bad of [
    null,
    undefined,
    [],
    '16',
    {},
    { intervalsMs: null },
    { intervalsMs: [] },
    { intervalsMs: [0] },
    { intervalsMs: [-1, 16] },
    { intervalsMs: [16, NaN] },
    { intervalsMs: [16, Infinity] },
    { intervalsMs: ['16'] },
    { intervalsMs: [16], budgetMs: 0 },
    { intervalsMs: [16], budgetMs: -5 },
    { intervalsMs: [16], budgetMs: null },
    { intervalsMs: [16], budgetMs: NaN },
    { intervalsMs: [16], budgetMs: Infinity },
    { intervalsMs: [16], budgetMs: '16.7' },
  ]) {
    assert.throws(() => summarizeFrameTimes(bad))
  }
})

test('import from a piped ESM script has no CLI side effects', () => {
  const url = new URL('../scripts/analysis/frame-times.mjs', import.meta.url)
  const child = spawnSync(process.execPath, ['--input-type=module', '-'], {
    input: `import { summarizeFrameTimes } from ${JSON.stringify(url.href)}; console.log(typeof summarizeFrameTimes)`,
    encoding: 'utf8',
  })
  assert.equal(child.status, 0, child.stderr)
  assert.equal(child.stdout.trim(), 'function')
})

test('CLI handles valid runs, invalid JSON/schema, missing files, and wrong argument counts', () => {
  const script = fileURLToPath(new URL('../scripts/analysis/frame-times.mjs', import.meta.url))
  const cwd = mkdtempSync(join(tmpdir(), 'dm-frame-times-'))
  const name = '회차.json'
  const file = join(cwd, name)

  function runWithFile(content, expectedCode) {
    writeFileSync(file, content)
    const child = spawnSync(process.execPath, [script, name], { cwd, encoding: 'utf8' })
    assert.equal(child.status, expectedCode, child.stderr)
    return JSON.parse(child.stdout)
  }

  try {
    const ok = runWithFile('\uFEFF' + JSON.stringify({ intervalsMs: [20, 16, 16, 50], budgetMs: 20 }), 0)
    assert.deepEqual(ok, { count: 4, medianMs: 18, p95Ms: 50, maxMs: 50, overBudget: 1 })

    const noBudget = runWithFile(JSON.stringify({ intervalsMs: [12, 16] }), 0)
    assert.equal(noBudget.overBudget, null)

    assert.match(runWithFile('{bad json', 2).error, /^Invalid UTF-8 JSON$/)
    assert.match(runWithFile(JSON.stringify({ intervalsMs: [] }), 2).error, /intervalsMs/)

    const noArgs = spawnSync(process.execPath, [script], { cwd, encoding: 'utf8' })
    assert.equal(noArgs.status, 2)
    assert.match(JSON.parse(noArgs.stdout).error, /frame-times\.mjs/)

    const extraArgs = spawnSync(process.execPath, [script, name, 'extra'], { cwd, encoding: 'utf8' })
    assert.equal(extraArgs.status, 2)
    assert.match(JSON.parse(extraArgs.stdout).error, /frame-times\.mjs/)

    const hugeCli = runWithFile(JSON.stringify({ intervalsMs: [1e308, 1e308] }), 0)
    assert.equal(hugeCli.medianMs, 1e308)

    const missing = spawnSync(process.execPath, [script, 'missing.json'], { cwd, encoding: 'utf8' })
    assert.equal(missing.status, 2)
    assert.ok(JSON.parse(missing.stdout).error)
  } finally {
    if (existsSync(file)) unlinkSync(file)
    rmdirSync(cwd)
  }
})
