import { existsSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { readEvidence } from './manifest.mjs'

// Node 20 compatibility. Resolve the entry once, even when one CLI imports another.
const entry = process.argv[1]
const main = entry && existsSync(entry) && realpathSync(entry)
export const isMain = url => Boolean(main) && main === realpathSync(fileURLToPath(url))

export function checkFile(usage, check) {
  try {
    const [file, ...extra] = process.argv.slice(2)
    if (!file || extra.length) throw Error(usage)
    if (file === '--help') return console.log(usage)
    const result = check(readEvidence(file))
    console.log(JSON.stringify(result, null, 2))
    if (!result.ok) process.exitCode = 1
  } catch (error) {
    console.error(error.message)
    process.exitCode = 2
  }
}
