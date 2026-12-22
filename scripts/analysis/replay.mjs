import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launch } from '../../integrations/playwright/index.mjs'
import { capture, CaptureMismatch, plan } from '../capture.mjs'
import { readManifest } from './manifest.mjs'

const usage = 'node scripts/analysis/replay.mjs LOCAL_URL checks.json NEW_DIR [--allow-input]'
const names = /^[a-z][a-z0-9_-]{0,39}$/
const fields = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).every(key => keys.includes(key))
const hasCheck = step => step.audit || step.measure?.expect
const hasInput = step => 'click' in step || 'key' in step || 'select' in step

// Validate the entire plan before starting a browser, including actions in later cases.
export function prepare(url, spec, allowInput = false) {
  if (!fields(spec, ['version', 'cases']) || spec.version !== 1 || !Array.isArray(spec.cases) ||
      !spec.cases.length || spec.cases.length > 16) throw Error('Expected version 1 and 1..16 cases')
  const ids = new Set()
  const jobs = spec.cases.map(item => {
    if (!fields(item, ['id', 'size', 'steps']) || typeof item.id !== 'string' || !names.test(item.id) ||
        /^(con|prn|aux|nul|com\d|lpt\d)$/.test(item.id) || ids.has(item.id) || typeof item.size !== 'string')
      throw Error('Expected unique case IDs and explicit sizes')
    ids.add(item.id)
    const job = plan(url, item.size, item.steps)
    if (!job.steps.some(hasCheck))
      throw Error('Each case needs an audit or a measure with expected values')
    if (!allowInput && job.steps.some(hasInput))
      throw Error('Review input actions and enable --allow-input for authorized test data only')
    return { id: item.id, job }
  })
  const planId = createHash('sha256').update(JSON.stringify(spec)).digest('hex')
  return { jobs, planId }
}

export async function replay(recipe, prepared, directory, run = capture) {
  const out = resolve(directory)
  mkdirSync(out)
  const cases = prepared.jobs.map(({ id, job }) => ({
    id, size: [job.width, job.height], status: 'pending',
    checks: job.steps.flatMap((step, index) => hasCheck(step) ? [index + 1] : []),
  }))
  const summary = { planId: prepared.planId, status: 'incomplete', cases }
  const interactive = prepared.jobs.some(({ job }) => job.steps.some(hasInput))
  // A fresh browser context isolates UI state but cannot undo server mutations.
  // Stop at the first mismatch when a plan includes input. Pending cases stay explicit.
  for (const [index, { id, job }] of prepared.jobs.entries()) {
    const row = cases[index]
    let stage = { action: 'start' }
    let report
    try {
      report = await run(recipe, job, join(out, id), current => { stage = current })
      row.status = 'matched'
    } catch (error) {
      if (!(error instanceof CaptureMismatch)) {
        row.status = 'error'
        row.interruptedAt = stage
        writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2), { flag: 'wx' })
        const location = stage.step ? 'step ' + stage.step + ' (' + stage.action + ')' : stage.action
        throw Error('Capture interrupted at ' + id + ', ' + location + '. Check state before retrying.')
      }
      report = error.report
      row.status = 'failed'
    }
    const measurements = report.measurements ?? []
    const failedCopies = (report.copyPreviews ?? []).filter(p => !p.changed || !p.stable).map(p => p.step)
    row.failed = measurements.filter(m => m.status === 'failed').map(m => m.step).concat(failedCopies).sort((a, b) => a - b)
    const lastInput = job.steps.findLastIndex(hasInput) + 1
    if (lastInput && lastInput > row.checks.at(-1)) row.uncheckedInput = lastInput
    row.missing = row.checks.filter(n => !measurements.some(m => m.step === n && ['passed','failed'].includes(m.status)))
    if (row.failed.length || row.missing.length) row.status = 'failed'
    if (row.status === 'failed' && interactive) break
  }
  summary.status = cases.every(row => row.status === 'matched') ? 'matched' : 'failed'
  writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2), { flag: 'wx' })
  return summary
}

async function main([url, file, out, flag, ...extra]) {
  if (url === '--help') return console.log(usage)
  if (!url || !file || !out?.trim() || extra.length || (flag !== undefined && flag !== '--allow-input')) throw Error(usage)
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.nlink !== 1) throw Error('Expected an unlinked test plan')
  let spec
  try {
    spec = readManifest(file, 256 * 1024)
  } catch (cause) {
    throw Error('Invalid test plan JSON or size', { cause })
  }
  const prepared = prepare(url, spec, flag === '--allow-input')
  const recipe = await launch(process.env.DESIGN_MASTER_HOME || join(homedir(), '.design-master'))
  const result = await replay(recipe, prepared, out)
  console.log(JSON.stringify(result))
  if (result.status !== 'matched') process.exitCode = 1
}

const entry = process.argv[1]
if (entry && existsSync(entry) && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message)
    process.exitCode = 2
  })
}
