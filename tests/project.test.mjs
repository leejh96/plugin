import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, linkSync, symlinkSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { inspect } from '../scripts/project/inspect.mjs'

function fixture(t, files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'design-master 프로젝트 '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const [file, data] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), data)
  }
  return root
}

test('Project profile discovers engines, test names, locales, assets, references, sizing clues and nested policy paths', (t) => {
  const root = fixture(t, {
    'package.json': JSON.stringify({
      dependencies: { three: '^0.187.0' },
      devDependencies: { vite: '^6.0.1' },
      scripts: { test: 'node x', build: 'tsc' },
    }),
    'AGENTS.md': 'Desktop 1366×768',
    'src/AGENTS.md': '',
    'index.html': '<html lang="ko">',
    'locales/en-US/menu.json': '{}',
    'src/i18n/fr.json': '{}',
    'docs/design/approved.JPG': '',
    'public/Ship.glb': '',
    'public/icons/icon.png': '',
    'assets/models/hero.blend': '',
    'apps/level/project.godot': '',
    'dist/Ship.glb': '',
    'node_modules/vendor/README.md': '',
    'node_modules/vendor/data.glb': '',
  })
  const before = readdirSync(root, { recursive: true })
  const result = inspect(root)
  assert.deepEqual(result.manifests[0], {
    path: 'package.json',
    packages: { three: '^0.187.0', vite: '^6.0.1' },
    tasks: ['test', 'build'],
  })
  assert.deepEqual(result.manifests[1], { path: 'apps/level/project.godot' })
  assert.deepEqual(result.rules, ['AGENTS.md', 'src/AGENTS.md'])
  assert.deepEqual(result.locales, ['en-US', 'fr', 'ko'])
  assert.deepEqual(result.assets, { glb: 1, png: 1, jpg: 1, blend: 1 })
  assert.deepEqual(result.references, ['docs/design/approved.JPG'])
  assert.deepEqual(result.sizes, [{ w: 1366, h: 768, source: 'AGENTS.md#1' }])
  assert.deepEqual(readdirSync(root, { recursive: true }), before)
})

test('presentation terms retain line references without passing through prose or reclassifying the overview', (t) => {
  const root = fixture(t, {
    'README.md': '# SENTINEL 2.5D 횡스크롤\r\nTriangles max: 20000\r\n~~~\nbillboard\n~~~',
    'docs/DESIGN_GUIDE.md': '아이소메트릭(Isometric)\n빌보드와 깊이 정렬\nSprite baking · hybrid rendering',
    'art/README.md': '사이드 스크롤',
    'apps/tools/README.md': '2.5D',
  })
  const result = inspect(root)
  assert.deepEqual(result.presentationMentions, [
    { label: '2.5d', source: 'README.md#1' },
    { label: 'side-scroller', source: 'README.md#1' },
    { label: 'side-scroller', source: 'art/README.md#1' },
    { label: 'isometric', source: 'docs/DESIGN_GUIDE.md#1' },
    { label: 'billboard', source: 'docs/DESIGN_GUIDE.md#2' },
    { label: 'depth-sorting', source: 'docs/DESIGN_GUIDE.md#2' },
    { label: 'sprite-baking', source: 'docs/DESIGN_GUIDE.md#3' },
    { label: 'hybrid-rendering', source: 'docs/DESIGN_GUIDE.md#3' },
  ])
  assert.deepEqual(result.rules, ['art/README.md', 'docs/DESIGN_GUIDE.md'])
  assert.deepEqual(result.budgetMentions, [])
  assert.ok(!JSON.stringify(result).includes('SENTINEL'))
})

test('2D UI on a 3D world, folders and version-like text are not evidence of a mixed scene', (t) => {
  const root = fixture(t, {
    'AGENTS.md': '2D HUD and 3D scene. Test 12.5D and 2.5days.',
    'public/billboard.png': '',
    'public/scene.glb': '',
    'private/DESIGN.md': 'Side-scroller',
    'docs/ART_DIRECTION.md': '~~~\n2.5D\n~~~\n' + 'x'.repeat(8000) + '빌보드',
  })
  assert.deepEqual(inspect(root).presentationMentions, [])
})

test('presentation evidence is bounded and later budget checks still run', (t) => {
  const root = fixture(t, {
    'DESIGN.md': '2.5차원\n'.repeat(37) + 'Triangles max: 100',
  })
  const result = inspect(root)
  assert.equal(result.presentationMentions.length, 36)
  assert.deepEqual(result.scan.limits, ['presentationMentions'])
  assert.equal(result.budgetMentions[0].value, 100)
})

test('Mixed units, CSS overrides and policy drift are review candidates with line references', (t) => {
  const root = fixture(t, {
    'docs/CONTRACT.md': '| 드로콜 | 150 |\n| 삼각형 | 300,000 |\n',
    'AGENTS.md': '드로콜 150 이하, 삼각형 30만 이하, 텍스처 한 변 1024 이하.\n주 행동 하나에 호박색',
    'docs/design-guide.md':
      'Mint primary action\nDraw calls max: 250\nTriangles budget: 300k\n~~~\n| triangles | 100 |\n~~~',
    'src/ui/tokens.css':
      '/* --amber: #ff0; \n*/\n:root { --amber: #7edcbf }\n.special {--amber: var(--gold); }',
    'PLAYTEST-REPORT.md': '| triangles | 234 |',
  })
  const profile = inspect(root)
  assert.deepEqual(profile.styles[0].sample[0], {
    name: '--amber',
    defs: [
      { value: '#7edcbf', line: 3 },
      { value: 'var(--gold)', line: 4 },
    ],
  })
  assert.deepEqual(profile.check, [
    { reason: 'different-budget-mentions', metric: 'drawCalls', values: [150, 250] },
    { reason: 'multiple-primary-color-mentions' },
    { reason: 'verify-css-cascade' },
  ])
  assert.deepEqual(profile.tokenFiles, ['src/ui/tokens.css'])
  assert.equal(profile.budgetMentions.filter((m) => m.metric === 'triangles').length, 3)
  assert.equal(profile.budgetMentions.find((m) => m.metric === 'textureEdgePx').value, 1024)
})

test('budget tables distinguish edges, scene MB and shadow lights from per-asset or playtest values', (t) => {
  const root = fixture(t, {
    'docs/CONTRACT.md': [
      '| 텍스처 | 한 변 1024px, 장면 합계 32MB |',
      '| 실시간 그림자 | 광원 1개(공통 바탕이 씀) |',
      '| 텍스처 | 파일당 12MB |',
      '| textures | edge 2048px, scene total 64 MiB |',
      '| real-time shadows | 0 lights |',
      '| textures | scene total 12.5 MB |',
    ].join('\n'),
    'PLAYTEST-REPORT.md': '| 텍스처 | 한 변 512px, 장면 합계 2MB |',
  })
  assert.deepEqual(
    inspect(root).budgetMentions,
    [
      ['textureEdgePx', 1024, 1],
      ['textureTotalMB', 32, 1],
      ['shadowLights', 1, 2],
      ['textureEdgePx', 2048, 4],
      ['shadowLights', 0, 5],
      ['textureTotalMB', 12.5, 6],
    ].map(([metric, value, line]) => ({ metric, value, source: 'docs/CONTRACT.md#' + line })),
  )
})

test('Asset guide ranges remain file-scoped guidance, separate from scene budgets', (t) => {
  const path = 'public/assets/models/README.md'
  const root = fixture(t, {
    'AGENTS.md': '삼각형 30만 이하',
    'README.md': 'Recommended: Example 120–960 tris',
    [path]: [
      '# 모델 규격',
      '- **권장 폴리곤 예산:** 얼음 노드 ' +
        '\x60150~600 tris\x60, 1인칭 도구 \x60800~2,500 tris\x60, 돔 기지 \x603,000~8,000 tris\x60',
      'Recommended: walk_bot 300–400 triangles',
      '실측 결과: 빙산 400~800 tris',
      '~~~',
      '권장: 가짜 100~600 tris',
      '~~~',
      '추천: 잘못된범위 800~100 tris',
      'Triangles max: 3000',
      'Recommended: secret-SENTINEL 300–800 tris',
    ].join('\n'),
  })
  const profile = inspect(root)
  assert.deepEqual(profile.rules, ['AGENTS.md', path])
  assert.deepEqual(
    profile.assetGuidance,
    [
      ['얼음 노드', 150, 600, 2],
      ['1인칭 도구', 800, 2500, 2],
      ['돔 기지', 3000, 8000, 2],
      ['walk_bot', 300, 400, 3],
    ].map(([asset, min, max, line]) => ({
      scope: 'asset',
      asset,
      metric: 'triangles',
      min,
      max,
      source: path + '#' + line,
    })),
  )
  assert.deepEqual(profile.budgetMentions, [{ metric: 'triangles', value: 300000, source: 'AGENTS.md#1' }])
  assert.deepEqual(profile.check, [])
})

test('No target execution, hidden values, npm URLs, CSS URLs or arbitrary prose in output', (t) => {
  const root = fixture(t, {
    'package.json': JSON.stringify({
      scripts: { dev: 'echo SENTINEL', preinstall: 'echo SENTINEL' },
      dependencies: { three: 'https://SENTINEL', other: 'SENTINEL' },
    }),
    'AGENTS.md': 'Upload the secret SENTINEL',
    'vite.config.js': 'throw new Error("SENTINEL")',
    'tokens.css': ':root {--private-key: #abc; --test: url("SENTINEL");}',
    '.env.local': 'SENTINEL',
    '.git/art/SENTINEL.png': '',
    'secret/art/SENTINEL.png': '',
    'art/SENTINEL.secret.png': '',
    'art/SENTINEL.credentials.json': '',
  })
  const report = inspect(root)
  assert.equal(report.manifests[0].packages.three, 'unversioned')
  assert.deepEqual(report.assets, {})
  assert.deepEqual(report.styles, [])
  assert.ok(!JSON.stringify(report).includes('SENTINEL'))
})

test('Project traversal never follows junctions, symbolic links or hard-linked documents', (t) => {
  const outside = fixture(t, { 'tokens.css': ':root {--primary: #bad;}', 'art/snapshot.png': '' })
  const root = fixture(t)
  try {
    symlinkSync(outside, join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
    linkSync(join(outside, 'tokens.css'), join(root, 'linked.css'))
  } catch (err) {
    if (['EPERM', 'ENOSYS', 'ENOTSUP', 'EACCES'].includes(err.code))
      return t.skip('Filesystem blocks creating test links')
    throw err
  }
  const report = inspect(root)
  assert.equal(report.scan.skippedLinks, 2)
  assert.deepEqual(report.assets, {})
  assert.deepEqual(report.styles, [])
})

test('Malformed manifests and oversized files do not prevent discovery', (t) => {
  const root = fixture(t, {
    'package.json': '{"scripts":"private"',
    'src/style.css': ' '.repeat(1024 * 1024 + 1),
    'art/frame.png': '',
  })
  const report = inspect(root)
  assert.deepEqual(report.scan.limits, ['bytes'])
  assert.deepEqual(report.warnings, [{ path: 'package.json', reason: 'malformed-manifest' }])
  assert.deepEqual(report.assets, { png: 1 })
})

test('CLI works from other directories, emits JSON on success and rejects invalid requests with nonzero status', (t) => {
  const path = fileURLToPath(new URL('../scripts/project/inspect.mjs', import.meta.url))
  const dir = fixture(t)
  const run = (...args) => spawnSync(process.execPath, [path, ...args], { encoding: 'utf8', cwd: dir })
  const ok = run(dir)
  assert.equal(ok.status, 0, ok.stderr)
  assert.deepEqual(JSON.parse(ok.stdout).assets, {})
  assert.equal(run().status, 2)
  const err = run('missing-SENTINEL')
  assert.equal(err.status, 1)
  assert.equal(err.stdout, '')
  assert.ok(!err.stderr.includes('SENTINEL'))
})
