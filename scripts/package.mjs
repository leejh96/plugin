import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zip } from './package-zip.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const filesIn = (dir, names) => names.split(' ').map((name) => dir + '/' + name)
// Release inputs are explicit. No repository walk, working profiles, VCS metadata or caches.
const hostFiles = [
  'install.cmd', '.mcp.json', '.agents/plugins/marketplace.json', '.codex-plugin/plugin.json',
  '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json',
  ...filesIn('scripts', 'check.mjs package.mjs package-zip.mjs'),
  ...filesIn('tests', 'package.test.mjs runtime.test.mjs hosts-smoke.mjs'),
]
const common = [
  ...filesIn('docs', 'COMPARE.md STUDIO.md TOKENS.md PATTERNS.md PARITY.md JUDGMENT.md'),
  ...filesIn('scripts/analysis', 'studio.mjs studio-report.mjs tokens.mjs patterns.mjs parity.mjs judgment.mjs'),
  ...filesIn('tests', 'studio.test.mjs studio-smoke.mjs tokens.test.mjs patterns.test.mjs parity.test.mjs judgment.test.mjs'),
  ...filesIn('docs', 'AUDIT.md PLATFORMS.md OUTCOMES.md'),
  ...filesIn('scripts/analysis', 'audit.mjs platforms.mjs outcomes.mjs'),
  ...filesIn('tests', 'audit.test.mjs audit-smoke.mjs platforms.test.mjs outcomes.test.mjs'),
  ...filesIn('docs', 'BASELINE.md PROFILE.md REPLAY.md FEEDBACK.md'),
  ...filesIn('scripts/project', 'baseline.mjs profile.mjs'),
  ...filesIn('scripts/analysis', 'feedback.mjs replay.mjs'),
  ...filesIn('tests', 'profile.test.mjs baseline.test.mjs replay.test.mjs feedback.test.mjs feedback-smoke.mjs'),
  ...filesIn('docs', 'BATCH.md DIRECTIONS.md INVENTORY.md'),
  ...filesIn('scripts/analysis', 'batch.mjs directions.mjs inventory.mjs manifest.mjs cli.mjs viewport.mjs'),
  ...filesIn('tests', 'batch.test.mjs directions.test.mjs'),
  'README.md', 'CHANGE_LOG.md', 'package.json',
  ...filesIn('docs', 'BLENDER-MCP.md BLENDER.md COPY.md DEVELOPMENT.md DOM.md PACKAGING.md REGIONS.md TESTING.md TOOLS.md'),
  ...filesIn('integrations/blender', 'index.mjs addon.py session.py requirements.txt'),
  ...filesIn('integrations/playwright', 'index.mjs package.json package-lock.json'),
  ...filesIn('scripts', 'capture.mjs dm.mjs launch-mcp.mjs mcp-client.mjs'),
  ...filesIn('scripts/project', 'inspect.mjs signals.mjs'),
  ...filesIn('scripts/analysis', 'compare.mjs continuity.mjs copy.mjs critique.mjs dom.mjs'),
  ...filesIn('scripts/analysis', 'frame-times.mjs grove.mjs metrics.mjs png.mjs regions.mjs report.mjs'),
  ...filesIn('scripts/blender', 'bake.py review.py smoke.mjs'),
  ...filesIn('scripts/hybrid', 'pack.mjs preview.html viewer.js'),
  ...filesIn('templates/design', 'art-direction.md concept-board.md reference-log.md'),
  'templates/project/brief.md', 'templates/reports/review.md',
  'skills/art-director/SKILL.md', 'skills/doctor/SKILL.md', 'skills/update/SKILL.md',
  ...filesIn('tests', 'analysis.test.mjs blender-mcp.test.mjs continuity.test.mjs copy.test.mjs critique.test.mjs'),
  ...filesIn('tests', 'dom.test.mjs frame-times.test.mjs grove.test.mjs hybrid.test.mjs project.test.mjs regions.test.mjs'),
  ...filesIn('tests', 'geometry.mjs hybrid-data.mjs bake-smoke.mjs browser-smoke.mjs critique-smoke.mjs'),
  ...filesIn('tests', 'hybrid-smoke.mjs product-smoke.mjs three-smoke.mjs'),
]

function links(name, bytes) {
  if (!name.endsWith('.md')) return []
  const targets = []
  for (const [, href] of bytes.toString().matchAll(/\]\(([^()\s]+)\)/g)) {
    const ref = href.split('#')[0]
    if (ref && !/^https?:\/\//.test(ref))
      targets.push(posix.join(posix.dirname(name), decodeURIComponent(ref)))
  }
  return targets
}

function readRelease(root) {
  const files = new Map()
  const queue = new Set([...common, ...hostFiles])
  for (const name of queue) {
    const path = join(root, name)
    const stat = lstatSync(path)
    if (realpathSync(path) !== path || !stat.isFile() || stat.nlink !== 1 || stat.size > 2 ** 20)
      throw Error('Unexpected release file: ' + name)
    const bytes = readFileSync(path)
    files.set(name, bytes)
    // Skills and knowledge are discovered through the same links that readers follow.
    for (const ref of links(name, bytes)) {
      if (/^(skills\/[a-z0-9-]+\/SKILL|knowledge\/(?:[a-z0-9][a-z0-9.-]*\/)*[a-z0-9-]+)\.md$/.test(ref))
        queue.add(ref)
    }
  }
  return files
}

const json = (value) => Buffer.from(JSON.stringify(value, null, 2) + '\n')

function adaptAntigravity(files) {
  const adapted = new Map(files)
  for (const file of hostFiles) adapted.delete(file)
  const pkg = JSON.parse(files.get('package.json'))
  const { displayName, defaultPrompt } = JSON.parse(files.get('.codex-plugin/plugin.json')).interface
  const { name, description, author, version } = JSON.parse(files.get('.claude-plugin/plugin.json'))
  adapted.set('plugin.json', json({
    name, displayName, version, description, author,
    repository: 'https://github.com/leejh96/plugin', suggestedPrompts: defaultPrompt,
  }))
  const mcpServers = {}
  for (const target of ['blender', 'playwright'])
    mcpServers[target] = { command: 'node', args: ['./scripts/launch-mcp.mjs', target], cwd: '${PLUGIN_ROOT}' }
  adapted.set('mcp_config.json', json({ mcpServers }))
  delete pkg.scripts.package
  delete pkg.scripts.check
  delete pkg.scripts['test:hosts']
  pkg.scripts.test = pkg.scripts.test.split(' ').filter((arg) => !hostFiles.includes(arg)).join(' ')
  adapted.set('package.json', json(pkg))
  return adapted
}

function checkLinks(files) {
  for (const [name, bytes] of files)
    for (const ref of links(name, bytes))
      if (!files.has(ref)) throw Error('Not in package: ' + name + ' → ' + ref)
  for (const command of Object.values(JSON.parse(files.get('package.json')).scripts))
    for (const arg of command.split(' '))
      if (arg.endsWith('.mjs') && !files.has(arg)) throw Error('Missing command: ' + arg)
}

export function build(directory) {
  const files = readRelease(root)
  const { version } = JSON.parse(files.get('package.json'))
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Expected release version')
  for (const manifest of ['.codex-plugin/plugin.json', '.claude-plugin/plugin.json'])
    if (JSON.parse(files.get(manifest)).version !== version) throw Error('Version mismatch in ' + manifest)
  if (JSON.parse(files.get('.claude-plugin/marketplace.json')).plugins[0].version !== version)
    throw Error('Marketplace version mismatch')
  const agy = adaptAntigravity(files)
  checkLinks(files)
  checkLinks(agy)
  const archives = [
    ['design-master-' + version + '.zip', zip(files)],
    ['design-master-antigravity-' + version + '.zip', zip(agy)],
  ]
  const out = resolve(directory)
  mkdirSync(dirname(out), { recursive: true })
  mkdirSync(out)
  const sums = archives.map(([filename, bytes]) => {
    writeFileSync(join(out, filename), bytes, { flag: 'wx' })
    return createHash('sha256').update(bytes).digest('hex') + '  ' + filename + '\n'
  }).join('')
  writeFileSync(join(out, 'SHA256SUMS.txt'), sums, { flag: 'wx' })
  return sums
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    if (process.argv.length !== 3 || !process.argv[2] || process.argv[2].startsWith('-'))
      throw Error('Usage: node scripts/package.mjs NEW_DIR')
    process.stdout.write(build(process.argv[2]))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
