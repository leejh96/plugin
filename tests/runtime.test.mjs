import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { withMcp } from '../scripts/mcp-client.mjs'
import { plan } from '../scripts/capture.mjs'
import { inspect, launch, install, candidates } from '../integrations/playwright/index.mjs'

const url = 'http://127.0.0.1:5100/?scene=lab'
function temporary(t) {
  const tmp = mkdtempSync(join(tmpdir(), 'dm-runtime-'))
  t.after(() => rmSync(tmp, { recursive: true }))
  return join(tmp, '임시 설정')
}
test('registered MCP launchers fail without installing missing dependencies', (t) => {
  const home = temporary(t)
  const { mcpServers } = JSON.parse(readFileSync('.mcp.json', 'utf8'))
  for (const { args } of Object.values(mcpServers)) {
    const res = spawnSync(process.execPath, args, {
      encoding: 'utf8', timeout: 10000, env: { ...process.env, DESIGN_MASTER_HOME: home },
    })
    assert.equal(res.status, 1)
    assert.match(res.stderr, /setup (playwright|blender)/)
    assert.equal(res.stdout, '')
    assert.ok(!existsSync(home))
  }
})

test('no installs at startup, on denied setup or with malformed arguments', (t) => {
  const home = temporary(t)
  for (const [command, exit] of [
    ['doctor', 0],
    ['setup blender', 0],
    ['update playwright', 0],
    ['setup playwright', 0],
    ['setup playwright --y', 1],
    ['config playwright', 1],
    ['setup unknown --yes', 1],
    ['probe blender', 1],
    ['scene blender file.py path', 1],
  ]) {
    const res = spawnSync(process.execPath, ['scripts/dm.mjs', ...command.split(' ')], {
      encoding: 'utf8',
      env: { ...process.env, DESIGN_MASTER_HOME: home, BLENDER_PATH: 'missing', DM_BROWSER: 'missing' },
    })
    assert.equal(res.status, exit, command + ' ' + res.stderr)
    assert.ok(!existsSync(home))
  }
})
function preview(home, command, overrides) {
  const res = spawnSync(process.execPath, ['scripts/dm.mjs', ...command.split(' ')], {
    encoding: 'utf8',
    env: { ...process.env, DESIGN_MASTER_HOME: home, ...overrides },
  })
  assert.equal(res.status, 0, res.stderr)
  return JSON.parse(res.stdout)
}

test('missing overrides block installation plans without requesting consent', (t) => {
  const home = temporary(t)
  for (const [target, key] of [
    ['blender', 'BLENDER_PATH'],
    ['playwright', 'DM_BROWSER'],
  ]) {
    const plan = preview(home, 'setup ' + target, { [key]: join(home, 'missing') })
    assert.equal(plan.blocked, true)
    assert.equal(plan.requiresConsent, false)
    assert.ok(plan.plan.includes(key))
    assert.ok(!existsSync(home))
  }
})

test('update names only other managed cache candidates and reuses a browser path', (t) => {
  const home = temporary(t)
  const prior = '0.0.80-000000000000'
  for (const dir of [prior, 'pending-0000', 'other'])
    mkdirSync(join(home, 'browser', dir), { recursive: true })
  const plan = preview(home, 'update playwright', { DM_BROWSER: process.execPath })
  assert.deepEqual(plan.state.otherCaches, [prior])
  assert.equal(plan.requiresConsent, true)
  assert.match(plan.plan, /기존 브라우저/)
  assert.doesNotMatch(plan.plan, /Chromium/)
  assert.equal(existsSync(plan.state.root), false)
})

test('damaged install preserved without npm or browser invocation', async (t) => {
  const home = temporary(t)
  const state = await inspect(home)
  assert.equal(state.ready, false)
  mkdirSync(state.root, { recursive: true })
  const receipt = join(state.root, 'ready')
  writeFileSync(receipt, 'other')
  const plan = preview(home, 'update playwright', { DM_BROWSER: process.execPath })
  assert.equal(plan.blocked, true)
  assert.equal(plan.requiresConsent, false)
  assert.match(plan.plan, /손상/)
  assert.equal(plan.state.error, plan.plan)
  await assert.rejects(launch(home))
  await assert.rejects(install(home))
  assert.equal(readFileSync(receipt, 'utf8'), 'other')
})
test('macOS and Windows locations, override takes precedence', () => {
  assert.ok(candidates('darwin', { HOME: '/Users/test' }).some((p) => p.includes('Contents')))
  assert.ok(candidates('win32', { ProgramFiles: 'custom' }).some((p) => p.endsWith('msedge.exe')))
  assert.deepEqual(candidates('win32', { DM_BROWSER: 'path with spaces' }), ['path with spaces'])
})
test('playbook validated before starting MCP', () => {
  for (const bad of [
    'file:///etc',
    'https://example.org',
    'https://localhost.evil.test',
    'http://a@localhost',
    'data:,ok',
    'chrome://settings',
  ])
    assert.throws(() => plan(bad))
  for (const step of [
    { shot: '../a' },
    { shot: 'final' },
    { shot: 'a/b' },
    { click: [1, 768] },
    { wait: 0 },
    { select: '' },
    { js: 'bad' },
    { wait: 1, key: 'a' },
  ])
    assert.throws(() => plan(url, '1366x768', [step]))
  assert.throws(() => plan(url, '88x64'))
  assert.throws(() => plan(url, '1366x768', [{ shot: 'a' }, { shot: 'a' }]))
  assert.equal(
    plan(url, '1366x768', [
      { click: [1365, 767] },
      { key: 'Escape' },
      { select: '#start' },
      { shot: 'before' },
      { wait: 1 },
      { expect: 'Game' },
    ]).width,
    1366,
  )
  assert.ok(plan('http://[::1]:4400').url)
})
function rpc(src) {
  const script =
    "const answer=(id,result)=>console.log(JSON.stringify({jsonrpc:'2.0',id,result}));require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const {id,method,params}=JSON.parse(line); if(!id)return;" +
    src +
    '})'
  return { command: process.execPath, args: ['-e', script] }
}
test('MCP handshake matches the installed package', async () => {
  const { name, version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
  const recipe = rpc("if(method==='initialize'){global.info=params.clientInfo;return answer(id,{protocolVersion:'2025-11-25',capabilities:{tools:{}}})}answer(id,{tools:[global.info]})")
  await withMcp(recipe, async client => assert.deepEqual(await client.list(), [{ name, version }]))
})

const greeting =
  "if(method==='initialize')return answer(id,{protocolVersion:'2025-11-25',capabilities:{tools:{}}});"
test('handles pagination and propagates Blender failures even when isError is false', async () => {
  const recipe = rpc(
    greeting +
      "if(method==='tools/list') return answer(id,params.cursor?{tools:[2]}:{tools:[1],nextCursor:'2'});answer(id,{isError:false,content:[{type:'text',text:JSON.stringify({status:'error',message:'broken scene'})}]})",
  )
  await withMcp(recipe, async (client) => {
    assert.deepEqual(await client.list(), [1, 2])
    await assert.rejects(client.call('execute_blender_code'), /broken scene/)
  })
})
test('server exit, protocol mismatch, malformed data and timeouts fail without hang', async () => {
  for (const [src, err] of [
    ['process.exit(2)', /exited/],
    ["answer(id,{protocolVersion:'no'})", /not supported/],
    ["console.log('oops')", /JSON/],
    ['', /timeout/],
  ])
    await assert.rejects(
      withMcp(rpc(src), () => {}, { timeout: 1500 }),
      err,
    )
})
test('a missing MCP command returns a useful error', async () => {
  await assert.rejects(
    withMcp({ command: resolve('not-present-in-this-plugin'), args: [] }, () => {}),
    /ENOENT/,
  )
})
