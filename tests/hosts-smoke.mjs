import { spawnSync, spawn } from 'node:child_process'
import { join, dirname } from 'node:path'
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, existsSync } from 'node:fs'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const home = mkdtempSync(join(tmpdir(), 'dm-host-'))
const env = {
  ...process.env,
  CODEX_HOME: join(home, 'codex'),
  CLAUDE_CONFIG_DIR: join(home, 'claude'),
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  DESIGN_MASTER_HOME: join(home, 'unused'),
}
for (const path of [env.CODEX_HOME, env.CLAUDE_CONFIG_DIR]) mkdirSync(path)
const name = 'design-master@design-master-local'
const skills = readdirSync(join(root, 'skills'))
  .filter((f) => existsSync(join(root, 'skills', f, 'SKILL.md')))
  .sort()
function run(command, ...args) {
  const { status, error, stdout, stderr } = spawnSync(command, args, {
    cwd: root,
    env,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 45000,
  })
  if (error) throw error
  if (status !== 0) throw Error(command + ' ' + args.join(' ') + ' ' + stderr + ' ' + stdout)
  return stdout + stderr
}

async function listCodex() {
  const { version } = JSON.parse(readFileSync(root + '/package.json', 'utf8'))
  const child = spawn('codex', ['app-server'], {
    env,
    cwd: root,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const close = once(child, 'close')
  const timer = setTimeout(() => child.kill(), 30000)
  const send = (msg) => child.stdin.write(JSON.stringify(msg) + '\n')
  const lines = createInterface({ input: child.stdout })
  try {
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'dm_check', version } } })
    for await (const line of lines) {
      const msg = JSON.parse(line)
      if (msg.error) throw Error(msg.error.message)
      if (msg.id === 1) {
        send({ method: 'initialized', params: {} })
        send({ id: 2, method: 'skills/list', params: { cwds: [root], forceReload: true } })
      }
      if (msg.id === 2) {
        const entries = msg.result.data
          .flatMap((item) => item.skills)
          .filter((s) => s.enabled !== false && s.path.includes('design-master-local'))
        return entries.map((e) => e.name.split(':').at(-1)).sort()
      }
    }
    throw Error('Codex inventory unavailable')
  } finally {
    child.stdin.end()
    child.kill()
    await close
    clearTimeout(timer)
  }
}
console.log('Temporary profiles:', home)
for (const file of ['.claude-plugin/plugin.json', '.claude-plugin/marketplace.json'])
  run('claude', 'plugin', 'validate', '--strict', file)
run('claude', 'plugin', 'marketplace', 'add', './')
run('claude', 'plugin', 'install', name)
const report = run('claude', 'plugin', 'details', name)
assert.ok(report.includes('Skills (' + skills.length + ')'))
assert.ok(skills.every((key) => report.includes(key)))
console.log('Claude Code', skills.length)
run('codex', 'plugin', 'marketplace', 'add', '.')
run('codex', 'plugin', 'add', name)
const actual = await listCodex()
assert.deepEqual(actual, skills)
assert.equal(existsSync(env.DESIGN_MASTER_HOME), false)
console.log('Codex', actual.length, 'No managed MCP installs')
