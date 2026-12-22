import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { readManifest } from '../analysis/manifest.mjs'

const usage = 'node scripts/project/profile.mjs ROOT --project ID --scope ID [--revision N]'
const isId = (s) => typeof s === 'string' && /^[a-z0-9가-힣][a-z0-9가-힣._-]{0,63}$/.test(s)
const isScope = (s) => s === '*' || isId(s)
const isRevision = (n) => Number.isSafeInteger(n) && n > 0
const isText = (s) => typeof s === 'string' && s.length <= 512 && s.trim() &&
  !/[\p{Cc}\p{Cs}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(s)

function fields(data, keys) {
  return data && typeof data === 'object' && !Array.isArray(data) &&
    Object.keys(data).every(key => keys.includes(key))
}

function validate(profile) {
  if (!fields(profile, ['version', 'project', 'revision', 'entries']) ||
      profile.version !== 1 || !isId(profile.project) || !isRevision(profile.revision) ||
      !Array.isArray(profile.entries) || profile.entries.length > 256)
    throw Error('Invalid profile header')
  const ids = new Map()
  for (const [index, row] of profile.entries.entries()) {
    if (!fields(row, ['id', 'revision', 'scope', 'kind', 'key', 'value', 'status', 'source', 'supersedes']) ||
        !isId(row.id) || ids.has(row.id) || !isRevision(row.revision) || row.revision > profile.revision ||
        !isScope(row.scope) || !isId(row.key) || !isText(row.value) || !isText(row.source) ||
        !['baseline', 'preference'].includes(row.kind) || !['approved', 'proposed', 'retired'].includes(row.status))
      throw Error('Invalid or duplicate entry at index ' + index)
    ids.set(row.id, row)
  }
  // Require an explicit, forward-only replacement. A later timestamp or array position proves nothing.
  const replaced = new Set()
  for (const [index, row] of profile.entries.entries()) {
    if (row.supersedes === undefined) continue
    const previous = row.supersedes
    if (row.status === 'proposed' || !Array.isArray(previous) || !previous.length ||
        new Set(previous).size !== previous.length)
      throw Error('Invalid supersedes list at index ' + index)
    for (const id of previous) {
      const prior = ids.get(id)
      if (!prior || prior.revision >= row.revision || prior.scope !== row.scope ||
          prior.kind !== row.kind || prior.key !== row.key || prior.status === 'retired')
        throw Error('Invalid supersedes target at index ' + index)
      replaced.add(id)
    }
  }
  return { profile, replaced }
}

function load(root) {
  const dir = resolve(root)
  if (!lstatSync(dir).isDirectory()) throw Error('Expected a project directory')
  const file = join(dir, 'design-master.json')
  const stat = lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return null
  if (!stat.isFile() || stat.nlink !== 1) throw Error('Expected a regular, unlinked profile')
  let data
  try {
    data = readManifest(file, 128 * 1024)
  } catch (cause) {
    // JSON parse errors may echo private content.
    throw Error('Unreadable, oversized or invalid UTF-8 JSON profile', { cause })
  }
  return validate(data)
}

// Project scans disclose no preference text, identifiers, source references or parse excerpts.
export function profileSummary(root) {
  try {
    const result = load(root)
    if (!result) return { status: 'missing' }
    const { revision, entries } = result.profile
    return { status: 'valid', revision, entries: entries.length }
  } catch {
    return { status: 'invalid' }
  }
}

export function resolveProfile(root, { project, scope, revision }) {
  if (!isId(project) || !isScope(scope) || (revision !== undefined && !isRevision(revision))) throw Error(usage)
  const result = load(root)
  if (!result) throw Error('Missing design-master.json')
  const { profile, replaced } = result
  if (project !== profile.project) throw Error('Project mismatch')
  if (revision !== undefined && revision !== profile.revision) throw Error('Revision mismatch')
  const active = profile.entries.filter(row => row.status === 'approved' && !replaced.has(row.id) &&
    (row.scope === '*' || row.scope === scope))
  const selected = [], conflicts = []
  for (const key of [...new Set(active.map(row => row.key))].sort()) {
    const rows = active.filter(row => row.key === key)
    // A screen preference may replace a global preference, never an approved structural constraint.
    const applicable = rows.filter(row => row.scope === scope ||
      !rows.some(other => other.kind === row.kind && other.scope === scope))
    if (applicable.length > 1) {
      conflicts.push({ key, ids: applicable.map(row => row.id).sort() })
    } else {
      selected.push(applicable[0])
    }
  }
  return { project, revision: profile.revision, scope, selected, conflicts }
}

function main() {
  let args
  try {
    const option = { type: 'string', multiple: true }
    args = parseArgs({ allowPositionals: true, options: {
      project: option, scope: option, revision: option, help: { type: 'boolean' },
    } })
  } catch (cause) {
    throw Error(usage, { cause })
  }
  const { values, positionals } = args
  if (values.help) return console.log(usage)
  const revision = values.revision?.[0]
  if (positionals.length !== 1 || !positionals[0] || values.project?.length !== 1 || values.scope?.length !== 1 ||
      (revision !== undefined && (values.revision.length !== 1 || !/^[1-9]\d*$/.test(revision)))) throw Error(usage)
  const profile = resolveProfile(positionals[0], {
    project: values.project[0], scope: values.scope[0], revision: revision === undefined ? undefined : Number(revision),
  })
  console.log(JSON.stringify(profile, null, 2))
  if (profile.conflicts.length) process.exitCode = 1
}

const entry = process.argv[1]
if (entry && existsSync(entry) && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    main()
  } catch (error) {
    console.error(error.code ? 'Cannot read the project profile' : error.message)
    process.exitCode = 2
  }
}
