import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { detectBlender, inspect, launch, install } from '../integrations/blender/index.mjs'
import { withMcp } from '../scripts/mcp-client.mjs'

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dm-blender-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('Blender discovery has no setup side effects and refuses incomplete installations', async (t) => {
  const home = await temporary(t)
  const state = await inspect(home)
  assert.equal(state.ready, false)
  await assert.rejects(launch(home))
  assert.deepEqual(await readdir(home), [])
  await mkdir(state.root)
  await writeFile(join(state.root, 'ready'), 'damaged')
  await assert.rejects(launch(home))
  await assert.rejects(install(home))
  assert.deepEqual(await readdir(state.root), ['ready'])
  assert.ok((await detectBlender({ env: { BLENDER_PATH: './unknown' } })).error)
})

test('finds supported Windows and macOS bundled Pythons in custom app directories', async (t) => {
  const dir = await temporary(t)
  for (const [platform, file, bin] of [
    ['win32', 'blender.exe', '5.3/python/bin/python.exe'],
    [
      'darwin',
      'Blender.app/Contents/MacOS/Blender',
      'Blender.app/Contents/Resources/5.1/python/bin/python3.13',
    ],
  ]) {
    const exe = join(dir, file)
    await mkdir(join(exe, '..'), { recursive: true })
    await writeFile(exe, '')
    const env = { BLENDER_PATH: exe }
    assert.ok((await detectBlender({ platform, env })).error)
    await mkdir(join(dir, bin, '..'), { recursive: true })
    await writeFile(join(dir, bin), '')
    const result = await detectBlender({ platform, env })
    assert.ok(result.python && result.version.startsWith('5.'))
  }
})

// Explicit opt-in for an already installed, isolated MCP. Ordinary CI does not download or launch Blender.
test(
  'Blender Lab live stdio, private scene mutation and clean restart',
  { skip: !process.env.DM_TEST_BLENDER_HOME, timeout: 120000 },
  async () => {
    const home = resolve(process.env.DM_TEST_BLENDER_HOME)
    assert.equal((await inspect(home)).ready, true)
    const recipe = await launch(home)
    const probeName = 'Design Master MCP Probe'
    await withMcp(recipe, async ({ list, call }) => {
      const names = (await list()).map((item) => item.name)
      assert.ok(names.includes('execute_blender_code'))
      assert.ok(names.includes('get_objects_summary'))
      const probe = await call('execute_blender_code', {
        code: "import bpy\nbpy.context.object.name = 'Design Master MCP Probe'\nresult = {'name':bpy.context.object.name, 'version':bpy.app.version_string}",
      })
      assert.match(JSON.stringify(probe), /Design Master MCP Probe/)
      assert.ok(JSON.stringify(await call('get_objects_summary')).includes(probeName))
    })
    await withMcp(recipe, async ({ call }) => {
      const result = JSON.stringify(await call('get_objects_summary'))
      assert.match(result, /Cube/)
      assert.ok(!result.includes(probeName))
    })
    assert.equal((await inspect(home)).ready, true)
  },
)
