import { spawn } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import * as blender from '../integrations/blender/index.mjs'
import * as playwright from '../integrations/playwright/index.mjs'

// Reuse the verified local installs. Discovery must never run setup or write to the plugin.
const targets = { blender, playwright }
const kind = process.argv[2]
if (!Object.hasOwn(targets, kind) || process.argv.length !== 3) throw Error('Expected blender or playwright')
const home = process.env.DESIGN_MASTER_HOME || join(homedir(), '.design-master')
const { command, args } = await targets[kind].launch(home).catch((error) => {
  console.error(error.message)
  console.error('Check the setup plan: node scripts/dm.mjs setup ' + kind)
  process.exit(1)
})
const cwd = kind === 'playwright' ? await mkdtemp(join(tmpdir(), 'dm-playwright-')) : tmpdir()
const child = spawn(command, args, { cwd, stdio: 'inherit', windowsHide: true })
child.on('exit', (code) => { process.exitCode = code ?? 1 })
