import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { collect } from './feedback.mjs'
import { readManifest } from './manifest.mjs'

const usage = 'node scripts/analysis/judgment.mjs SET.json ANSWER.json [ANSWER.json ...]'
const lenses = ['weight', 'asymmetry', 'spacing', 'color', 'identity', 'restraint']
const decisions = ['keep', 'remove', 'replace', 'hold']
const keys = ['slot', 'case', 'lens', 'seen', 'change', 'result', 'decision']
const text = value => typeof value === 'string' && value.trim() && value.length <= 500
const normalize = value => value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase()

function checkTrials(trials, labels, cases) {
  if (!Array.isArray(trials) || trials.length > 64) throw Error('Expected at most 64 trials per response')
  for (const trial of trials) {
    if (!trial || !labels.includes(trial.slot) || !cases.includes(trial.case) ||
        !lenses.includes(trial.lens) || !decisions.includes(trial.decision) ||
        !text(trial.seen) || !text(trial.change) ||
        (Object.hasOwn(trial, 'result') ? !text(trial.result) : trial.decision !== 'hold') ||
        Object.keys(trial).some(key => !keys.includes(key)))
      throw Error('Invalid trial. Include an observation, a change and a result, or hold the decision')
  }
}

// Keep each judgment traceable to its original response. Never infer a winner from preferences.
export function judge(set, answers) {
  if (!Array.isArray(answers) || !answers.every(answer => answer && typeof answer === 'object'))
    throw Error('Expected review responses')
  const base = answers.map(({ trials, ...answer }) => answer)
  const { setId, task, labels, cases, selfReported } = collect(set, base)
  const retest = []
  const limits = []
  if (answers.length === 1) limits.push('single-response')
  if (answers.every(answer => answer.role === 'synthetic')) limits.push('synthetic-only')
  const experiments = new Map()
  const reviews = answers.map(({ setId, trials = [], ...review }) => {
    checkTrials(trials, labels, cases)
    const { responseId, choice } = review
    const chosen = labels.includes(choice)
    if (!chosen) retest.push({ why: choice, responseId })
    if (!trials.some(t => !chosen || t.slot === choice))
      retest.push({ why: 'no-trial', responseId, slot: chosen ? choice : null })
    for (const { slot, case: view, lens, change, decision, result } of trials) {
      if (decision === 'hold')
        retest.push({ why: result ? 'hold' : 'missing-result', responseId, slot, case: view, lens, change })
      const key = JSON.stringify([slot, view, lens, normalize(change)])
      if (!experiments.has(key)) experiments.set(key, { slot, case: view, lens, change, decisions: new Set() })
      experiments.get(key).decisions.add(decision)
    }
    return { ...review, trials }
  })
  if (new Set(reviews.map(r => r.choice)).size > 1) retest.push({ why: 'choice-differs' })
  for (const { decisions, ...target } of experiments.values()) {
    if (decisions.size > 1) retest.push({ why: 'decision-differs', ...target })
  }
  for (const slot of labels) {
    for (const view of cases) {
      const first = new Set()
      const actions = new Set()
      for (const { responseId, observations } of reviews) {
        const item = observations[slot][view]
        first.add(normalize(item.first))
        actions.add(normalize(item.action))
        if (item.status !== 'clear')
          retest.push({ why: 'task-' + item.status, slot, case: view, responseId, issue: item.issue })
      }
      if (first.size > 1) retest.push({ why: 'first-differs', slot, case: view })
      if (actions.size > 1) retest.push({ why: 'action-differs', slot, case: view })
    }
  }
  return { setId, task, selfReported, limits, reviews, retest }
}

function read(path) {
  try {
    const stat = lstatSync(path)
    if (stat.isFile() && stat.nlink === 1) return readManifest(path, 512 * 1024)
  } catch {
    // File names and comments can identify reviewers.
  }
  throw Error('Expected an unlinked UTF-8 JSON file up to 512 KiB with unique keys')
}

const entry = process.argv[1]
if (entry && existsSync(entry) && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const [set, ...files] = process.argv.slice(2)
    if (set === '--help' && !files.length) console.log(usage)
    else {
      if (!files.length || files.length > 200) throw Error(usage)
      console.log(JSON.stringify(judge(read(set), files.map(read)), null, 2))
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
