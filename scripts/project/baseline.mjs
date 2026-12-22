import { createHash } from 'node:crypto'
import { closeSync, existsSync, fstatSync, lstatSync, openSync, readSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readManifest } from '../analysis/manifest.mjs'

const usage = 'node scripts/project/baseline.mjs record ROOT MANIFEST NEW_LOCK | check ROOT LOCK'
const policies = ['preserve', 'review']
const maxFile = 64 * 1024 * 1024
const maxTotal = 256 * 1024 * 1024
const checksum = (files) => createHash('sha256').update(JSON.stringify(files)).digest('hex')
const validHash = (digest) => typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest)

function fields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !allowed.includes(key))) throw Error('Unexpected baseline fields')
}

function readList(file, checking) {
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.nlink !== 1) throw Error('Expected a regular manifest or lock file')
  let input
  try {
    input = readManifest(file, 256 * 1024)
  } catch (cause) {
    // JSON.parse errors can quote the original input, which may be a private project file.
    throw Error('Expected valid UTF-8 JSON up to 256 KiB without duplicate keys', { cause })
  }
  let files
  if (checking) {
    fields(input, ['version', 'files', 'checksum'])
    if (input.version !== 1 || !Array.isArray(input.files)) throw Error('Invalid baseline version or files')
    files = input.files
  } else {
    fields(input, policies)
    files = policies.flatMap(policy => {
      const paths = input[policy] === undefined ? [] : input[policy]
      if (!Array.isArray(paths) || paths.length > 64) throw Error('Expected a list of up to 64 paths')
      return paths.map(path => ({ policy, path }))
    })
  }
  if (!files.length || files.length > 64) throw Error('Expected 1..64 files')
  const names = new Set()
  const rows = files.map(row => {
    fields(row, ['policy', 'path', 'sha256'])
    const { policy, path, sha256 } = row
    if (!policies.includes(policy) || (checking && !validHash(sha256))) throw Error('Invalid policy or SHA-256')
    if (typeof path !== 'string' || path.length > 512 || /[\\:?*"<>|\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(path) ||
        path.split('/').some(part => !part || /[. ]$/.test(part) || /^(con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)))
      throw Error('Expected a project-relative file path using /')
    const key = path.normalize('NFC').toLowerCase()
    if (names.has(key)) throw Error('Duplicate baseline path')
    names.add(key)
    return { policy, path, sha256 }
  })
  if (checking && input.checksum !== checksum(rows)) throw Error('Baseline lock changed or incomplete')
  return rows
}

function snapshot(root, rows) {
  if (!lstatSync(root).isDirectory()) throw Error('Expected a project directory, not a link')
  const base = realpathSync(root)
  const identities = new Set()
  const buffer = Buffer.alloc(64 * 1024)
  let remaining = maxTotal
  function digest(path) {
    let file = base
    let stat
    for (const part of path.split('/')) {
      file = join(file, part)
      stat = lstatSync(file, { bigint: true })
      if (stat.isSymbolicLink()) throw Error('Linked files and directories are not supported')
    }
    if (!stat.isFile() || stat.nlink !== 1n) throw Error('Expected a regular, unlinked file')
    const identity = stat.ino ? stat.dev + ':' + stat.ino : realpathSync(file)
    if (identities.has(identity)) throw Error('Duplicate baseline file')
    identities.add(identity)
    if (stat.size > maxFile || stat.size > remaining) throw Error('Baseline exceeds file or total byte limit')
    remaining -= Number(stat.size)
    const fd = openSync(file, 'r')
    try {
      const stable = () => {
        const now = fstatSync(fd, { bigint: true })
        if (['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'nlink'].some(key => now[key] !== stat[key]))
          throw Error('File changed during baseline scan')
      }
      stable()
      const hash = createHash('sha256')
      let unread = Number(stat.size)
      while (unread > 0) {
        const bytes = readSync(fd, buffer, 0, Math.min(buffer.length, unread))
        if (!bytes) throw Error('File shortened during baseline scan')
        hash.update(buffer.subarray(0, bytes))
        unread -= bytes
      }
      stable()
      return hash.digest('hex')
    } finally {
      closeSync(fd)
    }
  }
  return rows.map(({ policy, path }, index) => {
    try {
      return { policy, path, sha256: digest(path) }
    } catch (cause) {
      if (cause.code === 'ENOENT') return { policy, path, sha256: null }
      throw Error('Entry ' + (index + 1) + ': ' + (cause.code || cause.message), { cause })
    }
  })
}

export function recordBaseline(root, manifest, output) {
  const files = snapshot(resolve(root), readList(manifest, false))
  const missing = files.findIndex(row => !row.sha256)
  if (missing !== -1) throw Error('Missing baseline file at entry ' + (missing + 1))
  if (!lstatSync(dirname(resolve(output))).isDirectory()) throw Error('Expected an existing output directory')
  const lock = { version: 1, files, checksum: checksum(files) }
  writeFileSync(output, JSON.stringify(lock, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  return { status: 'recorded', count: files.length }
}

export function checkBaseline(root, lock) {
  const expected = readList(lock, true)
  const files = snapshot(resolve(root), expected)
  const changes = []
  files.forEach(({ policy, path, sha256 }, index) => {
    if (sha256 !== expected[index].sha256)
      changes.push({ policy, path, reason: sha256 ? 'changed' : 'missing' })
  })
  const blocked = changes.some(change => change.policy === 'preserve')
  return { status: blocked ? 'blocked' : changes.length ? 'review' : 'unchanged', count: files.length, changes }
}

function main([action, root, input, output, ...extra]) {
  const recording = action === 'record'
  if ((!recording && action !== 'check') || extra.length || recording !== (output !== undefined) ||
      [root, input, ...(recording ? [output] : [])].some(arg => !arg?.trim() || arg.startsWith('-'))) throw Error(usage)
  const result = recording ? recordBaseline(root, input, output) : checkBaseline(root, input)
  console.log(JSON.stringify(result))
  process.exitCode = { recorded: 0, unchanged: 0, blocked: 1, review: 3 }[result.status]
}

const entry = process.argv[1]
if (entry && existsSync(entry) && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.log(JSON.stringify({ error: error.code || error.message }))
    process.exitCode = 2
  }
}
