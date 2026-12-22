import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative, resolve, dirname, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// Several entry points and the final link walk read the same documents.
const cache = new Map()
function text(file) {
  const path = join(root, file)
  if (!cache.has(path)) cache.set(path, readFileSync(path, 'utf8'))
  return cache.get(path)
}
const json = (f) => JSON.parse(text(f))
const pkg = json('package.json')
for (const host of ['codex', 'claude']) {
  const plugin = json('.' + host + '-plugin/plugin.json')
  for (const field of ['name', 'version', 'description']) assert.equal(plugin[field], pkg[field])
  assert.ok(!plugin.hooks, host + ' must not trigger a startup install')
  if (host === 'codex') assert.equal(plugin.mcpServers, './.mcp.json')
  const store = json(
    host === 'codex' ? '.agents/plugins/marketplace.json' : '.claude-plugin/marketplace.json',
  )
  assert.equal(store.plugins[0].name, pkg.name)
  assert.equal(store.name, 'design-master-local')
  assert.equal(store.plugins[0].source.path ?? store.plugins[0].source, './')
}
const { mcpServers } = json('.mcp.json')
assert.deepEqual(Object.keys(mcpServers).sort(), ['design-master-blender', 'design-master-playwright'])
for (const [name, entry] of Object.entries(mcpServers)) {
  assert.equal(entry.command, 'node')
  assert.equal(entry.cwd, '.')
  assert.deepEqual(entry.args, ['./scripts/launch-mcp.mjs', name.slice('design-master-'.length)])
  assert.ok(statSync(join(root, entry.args[0])).isFile())
  assert.equal(entry.default_tools_approval_mode, 'prompt')
  assert.equal(entry.required, false)
}
for (const file of ['mcp.json', 'hooks/hooks.json'])
  assert.ok(!existsSync(join(root, file)), file)
assert.equal(json('.claude-plugin/marketplace.json').plugins[0].version, pkg.version)
// Preview and QA tools must operate on user input without bundled artwork.
for (const item of ['examples', 'templates/design/ice-brief.html'])
  assert.ok(!existsSync(join(root, item)), item + ' must stay out of the plugin')
for (const item of [
  'scripts/hybrid/preview.html',
  'scripts/hybrid/viewer.js',
  'scripts/analysis/grove.mjs',
  'scripts/analysis/frame-times.mjs',
  'scripts/analysis/continuity.mjs',
  'scripts/analysis/critique.mjs',
  'knowledge/art-styles/critique.md',
  'knowledge/performance.md',
  'knowledge/3d/viewer-qa.md',
])
  assert.ok(statSync(join(root, item)).isFile(), item + ' missing')
const names = readdirSync(join(root, 'skills')).filter((f) => statSync(join(root, 'skills', f)).isDirectory())
const productSkills = [
  'ai-product-design', 'brand-design', 'commerce-design', 'copy-review', 'dashboard-design',
  'data-visualization', 'design-system', 'desktop-design', 'developer-tools-design',
  'education-design', 'extension-design', 'interactive-web', 'mobile-design', 'precision-edit',
  'product-ux', 'spatial-design', 'typography', 'visual-polish', 'web-design', 'existing-design', 'user-feedback', 'product-review',
]
assert.ok(names.length >= 48 + productSkills.length)
for (const skill of productSkills) {
  assert.ok(names.includes(skill), skill + ' missing')
  const entry = 'skills/' + skill + '/SKILL.md'
  assert.ok(text(entry).includes('](../../knowledge/ui/copy.md)'), entry + ' missing copy review')
}
assert.ok(text('README.md').includes('**' + pkg.version + '**'))
assert.ok(text('README.md').includes(names.length + '개 스킬'))
for (const skill of [
  '2-5d-design',
  'isometric-design',
  'billboard-design',
  'depth-sorting',
  'hybrid-rendering',
  'sprite-baking',
  'side-scroller-design',
])
  assert.ok(names.includes(skill), skill + ' missing')
for (const page of ['ui/components', 'ui/finish', 'product/platforms', 'services/scenarios']) {
  const path = 'knowledge/' + page + '.md'
  assert.ok(text('skills/product-review/SKILL.md').includes('](../../' + path + ')'), 'Missing review route ' + page)
}
const director = text('skills/art-director/SKILL.md')
// A user can enter through any design skill without first loading the art director.
const designSkills = names.filter((skill) => !['doctor', 'setup', 'update'].includes(skill))
assert.ok(designSkills.length >= 45)
assert.ok(text('README.md').includes(designSkills.length + '개 디자인 스킬'), 'README design skill count mismatch')
assert.ok(text('README.md').includes('design-master-antigravity-' + pkg.version + '.zip'))
assert.ok(text('README.md').includes('design-master-' + pkg.version + '.zip'))
for (const skill of designSkills) {
  const entry = 'skills/' + skill + '/SKILL.md'
  assert.ok(text(entry).includes('](../../knowledge/review.md)'), entry + ' missing common review guidance')
}
// A user can enter through any UI skill without first loading the art director.
for (const skill of [
  'art-director',
  'concept-art',
  'style-guide',
  'game-feel',
  'game-ui-design',
  'game-ux-design',
  'hud-design',
  'onboarding-design',
  'ui-motion',
  'accessibility',
  'icon-design',
  'design-review',
  'visual-comparison',
]) {
  const entry = 'skills/' + skill + '/SKILL.md'
  assert.ok(text(entry).includes('](../../knowledge/ui/copy.md)'), entry + ' missing UI copy guidance')
  assert.ok(text(entry).includes('](../../knowledge/ui/visual.md)'), entry + ' missing UI visual guidance')
}
for (const skill of ['art-director', 'character-design', 'asset-validation', 'design-review', 'visual-comparison']) {
  const entry = 'skills/' + skill + '/SKILL.md'
  assert.ok(text(entry).includes('](../../knowledge/3d/character-surface.md)'), entry + ' missing character QA')
}
for (const skill of [
  'art-director',
  'style-guide',
  'environment-design',
  'foliage-design',
  'level-art',
  'camera-design',
  'material-design',
  'shader-design',
  'animation-design',
  'lighting-design',
  'vfx-design',
  'art-optimization',
  'design-review',
  'visual-comparison',
]) {
  const entry = 'skills/' + skill + '/SKILL.md'
  assert.ok(text(entry).includes('](../../knowledge/3d/living-environment.md)'), entry + ' missing environment QA')
}
assert.ok(text('knowledge/review.md').includes('](performance.md)'), 'knowledge/review.md missing performance link')
assert.ok(
  text('templates/reports/review.md').includes('](../../knowledge/performance.md)'),
  'templates/reports/review.md missing performance link',
)
for (const skill of [
  'art-optimization',
  'game-ui-design',
  'game-ux-design',
  'hud-design',
  'ui-motion',
  'game-feel',
  'design-review',
]) {
  const entry = 'skills/' + skill + '/SKILL.md'
  assert.ok(text(entry).includes('](../../knowledge/performance.md)'), entry + ' missing performance QA link')
}
assert.ok(text('knowledge/performance.md').includes('](3d/viewer-qa.md)'), 'knowledge/performance.md missing viewer QA link')
assert.ok(
  text('templates/reports/review.md').includes('](../../knowledge/3d/viewer-qa.md)'),
  'templates/reports/review.md missing viewer QA link',
)
for (const skill of ['character-design', 'asset-validation', 'visual-comparison', 'design-review', 'art-optimization']) {
  const entry = 'skills/' + skill + '/SKILL.md'
  assert.ok(text(entry).includes('](../../knowledge/3d/viewer-qa.md)'), entry + ' missing viewer QA link')
}
assert.ok(text('knowledge/art-styles/critique.md').includes('](../review.md)'), 'critique.md missing common review link')
assert.ok(text('knowledge/art-styles/critique.md').includes('](../ui/visual.md)'), 'critique.md missing UI visual link')
assert.ok(
  text('knowledge/art-styles/critique.md').includes('](../../scripts/analysis/critique.mjs)'),
  'critique.md missing blind critique tool link',
)
assert.ok(
  text('templates/reports/review.md').includes('](../../knowledge/art-styles/critique.md)'),
  'templates/reports/review.md missing aesthetic critique link',
)
assert.ok(
  text('templates/reports/review.md').includes('](../../knowledge/3d/character-match.md)'),
  'templates/reports/review.md missing character match link',
)
assert.ok(
  text('templates/reports/review.md').includes('](../../scripts/analysis/critique.mjs)'),
  'templates/reports/review.md missing blind critique tool link',
)
for (const skill of ['art-director', 'concept-art', 'style-guide', 'design-review', 'visual-comparison']) {
  const entry = 'skills/' + skill + '/SKILL.md'
  assert.ok(text(entry).includes('](../../knowledge/art-styles/critique.md)'), entry + ' missing aesthetic critique link')
}
for (const skill of ['art-director', 'character-design', 'material-design', 'design-review', 'visual-comparison']) {
  const entry = 'skills/' + skill + '/SKILL.md'
  assert.ok(text(entry).includes('](../../knowledge/3d/character-match.md)'), entry + ' missing character match link')
}
assert.ok(
  text('skills/visual-comparison/SKILL.md').includes('](../../scripts/analysis/critique.mjs)'),
  'skills/visual-comparison/SKILL.md missing blind critique tool link',
)
let links = 0,
  docs = 0
function walk(dir) {
  for (const item of readdirSync(join(root, dir), { withFileTypes: true })) {
    const file = join(dir, item.name)
    if (item.isDirectory() && !['node_modules', 'out', '.git', '.playwright-mcp'].includes(item.name))
      walk(file)
    if (!item.isFile() || extname(item.name) !== '.md') continue
    docs++
    const str = text(file)
    assert.ok(!str.includes('\uFFFD'), file)
    for (const m of str.matchAll(/\]\(([^()\s]+)\)/g)) {
      const ref = m[1].split('#')[0]
      if (!ref || /^https?:\/\//.test(ref)) continue
      const absolute = resolve(root, dirname(file), decodeURIComponent(ref))
      assert.ok(
        !relative(root, absolute).startsWith('..') && existsSync(absolute) && statSync(absolute).isFile(),
        file + ' → ' + ref,
      )
      links++
    }
  }
}
for (const folder of names) {
  const path = 'skills/' + folder + '/SKILL.md'
  const content = text(path).replaceAll('\r\n', '\n')
  const front = /^---\nname: ([a-z0-9-]+)\ndescription: "(.+)"\n---\n/.exec(content)
  assert.equal(front?.[1], folder, path)
  assert.ok(front[2].length < 1024 && front[2].length > 20, path)
  if (folder !== 'art-director' && !['doctor', 'update'].includes(folder))
    assert.ok(director.includes('../' + folder + '/SKILL.md'), folder + ' unreachable')
}
walk('.')
console.log(names.length + ' skills, ' + docs + ' documents, ' + links + ' local links')
