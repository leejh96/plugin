#!/usr/bin/env node
import { resolve, join, isAbsolute, dirname, basename } from 'node:path'
import { homedir } from 'node:os'
import { readFile, mkdtemp, mkdir, writeFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { withMcp } from './mcp-client.mjs'
import { readManifest } from './analysis/manifest.mjs'
import { plan, capture } from './capture.mjs'
import * as playwright from '../integrations/playwright/index.mjs'
import * as blender from '../integrations/blender/index.mjs'

const home = process.env.DESIGN_MASTER_HOME || join(homedir(), '.design-master')
const integrations = { blender, playwright }
const [action, kind, ...args] = process.argv.slice(2)
const print = (value) => console.log(JSON.stringify(value, null, 2))
const help = [
  'node scripts/dm.mjs doctor [playwright|blender]',
  'node scripts/dm.mjs setup|update <playwright|blender> [--yes]',
  'node scripts/dm.mjs install-app blender [--yes]',
  'node scripts/dm.mjs probe|config <playwright|blender>',
  'node scripts/dm.mjs capture <localhost-url> <new-directory> [1366x768] [steps.json]',
  'node scripts/dm.mjs scene blender <trusted.py> <new-directory> --execute',
].join('\n')

// Folder names alone indicate neither a healthy installation nor an active server.
async function otherCaches(root, kind) {
  const pattern =
    kind === 'blender' ? /^blender-v\d+\.\d+\.\d+-[a-f0-9]{12}$/ : /^\d+\.\d+\.\d+-[a-f0-9]{12}$/
  const entries = await readdir(dirname(root), { withFileTypes: true }).catch((err) => {
    if (err.code !== 'ENOENT') throw err
    return []
  })
  return entries
    .filter((entry) => entry.isDirectory() && entry.name !== basename(root) && pattern.test(entry.name))
    .map((entry) => entry.name)
    .sort()
}

async function main() {
  if (!action || action === '--help') return console.log(help)
  if (!isAbsolute(home)) throw Error('DESIGN_MASTER_HOME must be absolute')
  if (+process.versions.node.split('.')[0] < 20) throw Error('Node.js 20+ required')
  if (action === 'capture') {
    if (!kind || args.length < 1 || args.length > 3) throw Error(help)
    const [out, size, file] = args
    const job = plan(kind, size, file ? readManifest(file, 256 * 1024) : [])
    const report = await capture(await playwright.launch(home), job, out)
    return print({
      path: resolve(out),
      views: report.images.map((i) => i.filename),
      console: report.errors.slice(0, 450),
    })
  }
  if (kind && !Object.hasOwn(integrations, kind)) throw Error(help)
  if (action === 'doctor' && !args.length) {
    const status = { node: process.version, platform: process.platform, architecture: process.arch, home }
    for (const key of kind ? [kind] : Object.keys(integrations))
      status[key] = await integrations[key].inspect(home)
    return print(status)
  }
  const target = integrations[kind]
  if (!target) throw Error(help)
  if (['setup', 'update', 'install-app'].includes(action)) {
    if (args.length > 1 || (args.length === 1 && args[0] !== '--yes')) throw Error(help)
    const state = await target.inspect(home)
    if (action === 'install-app') {
      if (kind !== 'blender') throw Error(help)
      if (process.platform === 'darwin' && process.arch !== 'arm64')
        throw Error('Blender 5에는 Apple Silicon 네이티브 환경이 필요합니다.')
      if (state.blender) {
        if (state.error) throw Error(state.error)
        return print(state)
      }
      if (process.env.BLENDER_PATH) throw Error('BLENDER_PATH 경로를 먼저 확인하세요.')
      const spec =
        process.platform === 'win32'
          ? ['winget', ['install', '--id', 'BlenderFoundation.Blender', '--exact', '--source', 'winget']]
          : process.platform === 'darwin'
            ? ['brew', ['install', '--cask', 'blender']]
            : null
      if (!spec) throw Error(state.error)
      if (!args.length) return print({ plan: spec, systemChange: true, requiresConsent: true })
      const res = spawnSync(...spec, { stdio: 'inherit', windowsHide: true })
      if (res.error || res.status !== 0)
        throw Error('Blender 설치 확인 필요. https://www.blender.org/download/')
      const installed = await target.inspect(home)
      if (!installed.python) throw Error(installed.error)
      return print(installed)
    }
    if (action === 'update') state.otherCaches = await otherCaches(state.root, kind)
    if (state.ready) return print(state)
    if (state.error) {
      if (args.length) throw Error(state.error)
      return print({ blocked: true, plan: state.error, requiresConsent: false, state })
    }
    if (!args.length)
      return print({
        plan:
          kind === 'playwright'
            ? state.action
            : 'Blender Lab 릴리스와 해시 고정 Python 패키지 설치. 별도 Blender 세션 사용',
        requiresConsent: true,
        state,
      })
    const after = await target.install(home)
    if (!after.ready) throw Error('Installation incomplete')
    if (action === 'update') after.otherCaches = await otherCaches(after.root, kind)
    return print(after)
  }
  if (action === 'scene' && kind === 'blender' && args.length === 3 && args[2] === '--execute') {
    const code = await readFile(args[0], 'utf8')
    const cwd = resolve(args[1])
    const recipe = await target.launch(home)
    await mkdir(cwd, { recursive: false })
    const result = await withMcp(
      recipe,
      async ({ call }) =>
        call('execute_blender_code', { code: 'import os\nos.chdir(' + JSON.stringify(cwd) + ')\n' + code }),
      { cwd, timeout: 180000 },
    )
    await writeFile(join(cwd, 'response.json'), JSON.stringify(result, null, 2), { flag: 'wx' })
    return print({
      cwd,
      result: result.content?.filter((x) => x.type === 'text').map((x) => x.text.slice(0, 900)),
    })
  }
  if (args.length || !['config', 'probe'].includes(action)) throw Error(help)
  const recipe = await target.launch(home)
  if (action === 'config')
    return print({ mcpServers: { ['design-master-' + kind]: { type: 'stdio', ...recipe } } })
  const cwd = await mkdtemp(join(tmpdir(), 'dm-probe-'))
  await withMcp(
    recipe,
    async ({ list, call, server }) => {
      const tools = await list()
      const name = kind === 'blender' ? 'execute_blender_code' : 'browser_navigate'
      if (!tools.some((t) => t.name === name)) throw Error('Missing tool ' + name)
      const result = await call(
        name,
        kind === 'blender'
          ? { code: "import bpy\nresult = {'version': bpy.app.version_string}" }
          : { url: 'about:blank' },
      )
      print({
        server,
        tools: tools.map((t) => t.name),
        probe: result.content.filter((x) => x.type === 'text').map((x) => x.text.slice(0, 300)),
      })
    },
    { cwd },
  )
}

main().catch((err) => {
  console.error(err.message)
  process.exitCode = 1
})
