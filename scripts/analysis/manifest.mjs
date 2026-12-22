import { lstatSync, readFileSync, statSync } from 'node:fs'

// A duplicated field could silently remove a required view, reference or control in JSON.parse.
export function readManifest(path, maxBytes, { unlinked = false } = {}) {
  const stat = unlinked ? lstatSync(path) : statSync(path)
  if (unlinked && (!stat.isFile() || stat.nlink !== 1)) throw Error('Expected a regular unlinked JSON file')
  if (!stat.isFile() || stat.size > maxBytes) throw Error('Expected a manifest file up to ' + maxBytes / 1024 + ' KiB')
  const source = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path))
  let parsed
  try {
    parsed = JSON.parse(source)
  } catch {
    // Native parse errors can quote private comments, decisions or selectors.
    throw Error('Invalid manifest JSON')
  }
  let fields = source.replace(/"(?:[^"\\]|\\.)*"/g, '').split(':').length - 1
  const stack = [parsed]
  while (stack.length) {
    const item = stack.pop()
    if (item === null || typeof item !== 'object') continue
    if (!Array.isArray(item)) fields -= Object.keys(item).length
    for (const child of Object.values(item)) if (child && typeof child === 'object') stack.push(child)
  }
  if (fields) throw Error('Duplicate manifest keys')
  return parsed
}

// Files and JSON errors may identify reviewers or expose private responses.
export function readEvidence(path) {
  try {
    return readManifest(path, 512 * 1024, { unlinked: true })
  } catch {
    throw Error('Expected an unlinked UTF-8 JSON file up to 512 KiB with unique keys')
  }
}
