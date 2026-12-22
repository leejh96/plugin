import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from '../scripts/package.mjs'
import { crc } from '../scripts/analysis/png.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const pkg = JSON.parse(readFileSync(join(root, 'package.json')))

function unpack(bytes) {
  const entries = new Map()
  const end = bytes.length - 22
  assert.equal(bytes.readUInt32LE(end), 0x06054b50)
  let at = bytes.readUInt32LE(end + 16)
  assert.equal(at + bytes.readUInt32LE(end + 12), end)
  while (at < end) {
    assert.equal(bytes.readUInt32LE(at), 0x02014b50)
    const size = bytes.readUInt32LE(at + 24)
    const n = bytes.readUInt16LE(at + 28)
    const name = bytes.toString('utf8', at + 46, at + 46 + n)
    const local = bytes.readUInt32LE(at + 42)
    assert.equal(bytes.readUInt32LE(local), 0x04034b50)
    assert.equal(bytes.readUInt16LE(local + 8), 0)
    assert.equal(bytes.toString('utf8', local + 30, local + 30 + n), name)
    const data = bytes.subarray(local + 30 + n, local + 30 + n + size)
    assert.equal(crc(data), bytes.readUInt32LE(at + 16))
    assert.equal(bytes.readUInt32LE(local + 14), crc(data))
    assert.ok(!entries.has(name))
    assert.doesNotMatch(name, /(^\/|\.\.|\\|\.git|backup|\.bak|node_modules|^out\/|^examples\/|\.env|config\.toml)/)
    entries.set(name, data)
    at += 46 + n
  }
  assert.equal(at, end)
  assert.equal(entries.size, bytes.readUInt16LE(end + 10))
  return entries
}

test('host archives reproducibly ship the same skills, tools and source knowledge with portable manifests', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dm release-'))
  const first = join(dir, 'first'), second = join(dir, 'second')
  t.after(() => {
    for (const out of [first, second]) {
      if (!existsSync(out)) continue
      for (const name of readdirSync(out)) unlinkSync(join(out, name))
      rmdirSync(out)
    }
    rmdirSync(dir)
  })
  const sums = build(first)
  assert.equal(build(second), sums)
  assert.throws(() => build(first), { code: 'EEXIST' })
  assert.equal(readFileSync(join(first, 'SHA256SUMS.txt'), 'utf8'), sums)
  function read(host) {
    const name = 'design-master-' + host + pkg.version + '.zip'
    const bytes = readFileSync(join(first, name))
    assert.ok(sums.includes(createHash('sha256').update(bytes).digest('hex') + '  ' + name + '\n'))
    return unpack(bytes)
  }
  const main = read(''), agy = read('antigravity-')
  assert.ok(main.has('.agents/plugins/marketplace.json') && main.has('install.cmd') && main.has('.mcp.json'))
  assert.ok(!main.has('plugin.json') && !main.has('mcp_config.json'))
  assert.ok(!agy.has('install.cmd') && !agy.has('.mcp.json') && !agy.has('.codex-plugin/plugin.json'))
  assert.equal(JSON.parse(agy.get('plugin.json')).version, pkg.version)
  const { mcpServers } = JSON.parse(agy.get('mcp_config.json'))
  assert.deepEqual(Object.keys(mcpServers), ['blender', 'playwright'])
  for (const [kind, server] of Object.entries(mcpServers)) {
    assert.equal(server.command, 'node')
    assert.equal(server.cwd, '${PLUGIN_ROOT}')
    assert.deepEqual(server.args, ['./scripts/launch-mcp.mjs', kind])
    assert.ok(agy.has(server.args[0].slice(2)))
  }
  const skills = readdirSync(join(root, 'skills')).map((dir) => 'skills/' + dir + '/SKILL.md').sort()
  assert.deepEqual([...main.keys()].filter((k) => k.startsWith('skills/')), skills)
  for (const [name, data] of main) {
    assert.ok(data.equals(readFileSync(join(root, name))), 'Source changed during release: ' + name)
    if (/^(skills|knowledge|templates|integrations|docs|scripts)\//.test(name) && !/^scripts\/(package|check)/.test(name))
      assert.ok(agy.get(name)?.equals(data), name)
  }
  for (const folder of ['scripts', 'knowledge', 'tests', 'docs', 'templates']) {
    const entries = readdirSync(join(root, folder), { recursive: true })
    for (const path of entries) {
      const name = folder + '/' + path.replaceAll('\\', '/')
      if (/\.(md|mjs|py|js|html)$/.test(name) && !name.includes('/node_modules/'))
        assert.ok(main.has(name), 'Release does not include ' + name)
    }
  }
})
