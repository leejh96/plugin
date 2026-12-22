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

test('profiles are opt-in, scoped to the chosen root and never echo content during discovery', (t) => {
  const filename = 'design-master.json'
  const data = JSON.stringify({ version: 1, project: 'internal', revision: 3, entries: [
    { id: 'a1', revision: 1, scope: '*', kind: 'preference', key: 'tone', value: 'private words', status: 'approved', source: 'private name' },
  ] })
  const root = fixture(t, { ['sub/' + filename]: data })
  assert.deepEqual(inspect(root).designProfile, { status: 'missing' })
  const report = inspect(join(root, 'sub'))
  assert.deepEqual(report.designProfile, { status: 'valid', revision: 3, entries: 1 })
  assert.doesNotMatch(JSON.stringify(report), /internal|private/)
  writeFileSync(join(root, filename), '{private')
  assert.deepEqual(inspect(root).designProfile, { status: 'invalid' })
  assert.doesNotMatch(JSON.stringify(inspect(root)), /private/)
})

test('Standalone HTML delivery can be discovered without reading its page content', (t) => {
  const root = fixture(t, { 'hud.HTML': '<body>private body</body>', 'reports/sample.html': '' })
  const profile = inspect(root)
  assert.deepEqual(profile.designSignals, [{ kind: 'platform', label: 'web', source: 'hud.HTML' }])
  assert.equal(profile.scan.bytes, 0)
})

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

test('Mixed workspace keeps platform and service evidence local to each app', (t) => {
  const root = fixture(t, {
    'apps/shop/package.json': JSON.stringify({ dependencies: { next: '15', '@mui/material': '6', recharts: '2' } }),
    'apps/shop/README.md': '# 장바구니\r\nLMS 예시는 제외\r\n~~~\nSaaS\n~~~\n2.5D',
    'apps/shop/tokens.json': '{"password":"SENTINEL"}',
    'apps/shop/DESIGN_SYSTEM.md': '브랜드 홈페이지',
    'apps/app/package.json': JSON.stringify({ dependencies: { 'react-native': '1', react: '19' } }),
    'apps/terminal/pyproject.toml': '[project.scripts]\nrun = "SENTINEL"',
    'apps/studio/src-tauri/Cargo.toml': '[dependencies]\ntauri = "2"',
    'apps/scene/ProjectSettings/ProjectVersion.txt': '',
    'apps/scene/Packages/manifest.json': '{"dependencies":{"com.unity.xr.openxr":"SENTINEL"}}',
    'apps/extension/manifest.json': '{"manifest_version":3,"permissions":["SENTINEL"]}',
  })
  const report = inspect(root)
  const markers = (kind) => report.designSignals
    .filter((s) => s.kind === kind)
    .map((s) => [s.label, s.source])
    .sort()
  assert.deepEqual(markers('platform'), [
    ['cli', 'apps/terminal/pyproject.toml'],
    ['desktop', 'apps/studio/src-tauri/Cargo.toml'],
    ['extension', 'apps/extension/manifest.json'],
    ['game', 'apps/scene/ProjectSettings/ProjectVersion.txt'],
    ['mobile', 'apps/app/package.json'],
    ['web', 'apps/shop/package.json'],
    ['xr', 'apps/scene/Packages/manifest.json'],
  ])
  assert.deepEqual(markers('service'), [
    ['commerce', 'apps/shop/README.md#1'],
    ['data-visualization', 'apps/shop/package.json'],
    ['education', 'apps/shop/README.md#2'],
    ['marketing', 'apps/shop/DESIGN_SYSTEM.md#1'],
  ])
  assert.deepEqual(markers('system'), [
    ['components', 'apps/shop/package.json'],
    ['design-system', 'apps/shop/DESIGN_SYSTEM.md'],
    ['tokens', 'apps/shop/tokens.json'],
  ])
  assert.deepEqual(report.presentationMentions, [])
  assert.ok(!JSON.stringify(report).includes('SENTINEL'))
})

test('Weak renderer, generic manifest, API and multi-target stack do not force a UI platform', (t) => {
  const root = fixture(t, {
    'package.json': JSON.stringify({ dependencies: { react: '19', vite: '6', three: '0.18', express: '5' } }),
    'manifest.json': '{"name":"PWA","display":"standalone"}',
    'pubspec.yaml': 'dependencies:\n  flutter:\n    sdk: flutter # multi-platform',
    'src/checkout.ts': 'export const info = "SENTINEL"',
    'README.md': 'API server\n~~~\nchatbot\n~~~',
    'tests/ProjectVersion.txt': '',
    'dist/index.html': '',
  })
  const result = inspect(root).designSignals
  assert.ok(result.every((s) => s.kind === 'stack'))
  assert.deepEqual(result.map((s) => s.label).sort(), ['flutter', 'react', 'three', 'vite'])
  assert.deepEqual(inspect(fixture(t, { 'package.json': '{"dependencies":{"express":"5"}}' })).designSignals, [])
})

test('Native shells, IDE, browser, terminal and game engines report independent evidence', (t) => {
  const root = fixture(t, {
    'apple/Demo.xcodeproj/project.pbxproj': 'SDKROOT = iphoneos;\nSDKROOT = macosx;\nSDKROOT = xros;',
    'src/main/AndroidManifest.xml': '',
    'addon/package.json': '{"engines":{"vscode":"*"},"contributes":{"commands":["SENTINEL"]}}',
    'cli/package.json': '{"bin":{"command":"SENTINEL"}}',
    'app/package.json': '{"dependencies":{"electron":"1","@ai-sdk/react":"2","@react-three/xr":"6"}}',
    'demo/index.html': '',
    'test/project.godot': '',
    'world/scene.uproject': '',
    'README.md': 'SaaS 대시보드, 데이터 시각화\nAI assistant\n대시보드',
  })
  const report = inspect(root)
  assert.ok(!JSON.stringify(report).includes('SENTINEL'))
  const labels = report.designSignals.map((s) => s.label)
  for (const label of ['ios', 'macos', 'visionos', 'android', 'vscode', 'developer-tools', 'extension',
    'cli', 'electron', 'ai', '@react-three/xr', 'web', 'godot', 'unreal', 'saas', 'data-visualization'])
    assert.ok(labels.includes(label), label)
  assert.deepEqual(report.designSignals.filter((s) => s.label === 'dashboard'), [
    { kind: 'service', label: 'dashboard', source: 'README.md#1' },
  ])
})

test('Version-control checkout never hides the checkout flow source', (t) => {
  const root = fixture(t, {
    'README.md': 'git checkout develop\nGuest checkout and payment',
    'apps/dev/README.md': 'uses: actions/checkout@v4\ngit checkout page\ncheckout a branch',
    'apps/shop/README.md': 'Use actions/checkout@v4\nCheckout flow validation',
  })
  assert.deepEqual(inspect(root).designSignals, [
    { kind: 'service', label: 'commerce', source: 'README.md#2' },
    { kind: 'service', label: 'commerce', source: 'apps/shop/README.md#2' },
  ])
})

test('Cargo dependencies can have their own table and feature names are not dependencies', (t) => {
  const root = fixture(t, {
    'app/Cargo.toml': "[dependencies.clap]\nversion='4'\n[features]\ntauri = []",
    'other/Cargo.toml': '[features]\ntauri = []\nclap = []\n[package.metadata.dependencies]\nstructopt = "1"',
    'workspace/Cargo.toml': '[workspace.dependencies]\ntauri.workspace = true',
    'targeted/Cargo.toml': "[target.'cfg(windows)'.dependencies.tauri]\nversion = '2'",
  })
  const result = inspect(root).designSignals.filter((s) => s.kind === 'platform')
  assert.deepEqual(result, [
    { kind: 'platform', label: 'cli', source: 'app/Cargo.toml' },
    { kind: 'platform', label: 'desktop', source: 'targeted/Cargo.toml' },
    { kind: 'platform', label: 'desktop', source: 'workspace/Cargo.toml' },
  ])
})

test('Xcode supported platforms and Flutter inline SDK maps are bounded to their settings', (t) => {
  const root = fixture(t, {
    'apple/A.xcodeproj/project.pbxproj': 'SDKROOT = auto; SUPPORTED_PLATFORMS = "iphoneos iphonesimulator";',
    'apple/B.xcodeproj/project.pbxproj': '// SUPPORTED_PLATFORMS = "xros";\nPRODUCT_NAME = "macosx";',
    'apple/C.xcodeproj/project.pbxproj': 'SDKROOT = "macosx";',
    'app/pubspec.yaml': 'dependencies:\n  flutter: {sdk: flutter}',
    'docs/pubspec.yaml': '# flutter: {sdk: flutter}',
  })
  assert.deepEqual(inspect(root).designSignals, [
    { kind: 'stack', label: 'flutter', source: 'app/pubspec.yaml' },
    { kind: 'platform', label: 'mobile', source: 'apple/A.xcodeproj/project.pbxproj' },
    { kind: 'stack', label: 'ios', source: 'apple/A.xcodeproj/project.pbxproj' },
    { kind: 'platform', label: 'desktop', source: 'apple/C.xcodeproj/project.pbxproj' },
    { kind: 'stack', label: 'macos', source: 'apple/C.xcodeproj/project.pbxproj' },
  ])
})

test('Distinct platform evidence survives an excess of repeated web entrypoints', (t) => {
  const files = {
    'late/ios/LaunchScreen.storyboard': '',
    'late/game/project.godot': '',
    'late/noise/index.html': '',
    'late/tool/pyproject.toml': '[project.scripts]',
    'late/viewer/manifest.json': '{"manifest_version":3}',
  }
  for (let i = 0; i < 48; i++) files['web' + i + '/index.html'] = ''
  const report = inspect(fixture(t, files))
  const platforms = report.designSignals.filter((s) => s.kind === 'platform')
  assert.equal(platforms.length, 36)
  assert.deepEqual([...new Set(platforms.map((s) => s.label))].sort(), ['cli', 'extension', 'game', 'mobile', 'web'])
  assert.equal(platforms[0].source, 'web0/index.html')
  assert.deepEqual(report.scan.limits, ['designSignals'])
})

test('Signal limits never displace other kinds or existing game budget evidence', (t) => {
  const files = {
    'DESIGN.md': 'Triangles max: 99',
    'apps/product/package.json': '{"dependencies":{"next":"15"}}',
    'huge/pubspec.yaml': 'sdk: flutter\n' + ' '.repeat(1024 * 1024),
    'bad/manifest.json': '{',
  }
  for (let i = 0; i < 37; i++) files['apps/' + i + '/README.md'] = 'LMS\nLMS'
  const report = inspect(fixture(t, files))
  assert.equal(report.designSignals.filter((s) => s.kind === 'service').length, 36)
  assert.ok(report.designSignals.some((s) => s.label === 'web'))
  assert.ok(!report.designSignals.some((s) => s.label === 'flutter'))
  assert.deepEqual(report.scan.limits.sort(), ['bytes', 'designSignals'])
  assert.deepEqual(report.warnings, [{ path: 'bad/manifest.json', reason: 'malformed-manifest' }])
  assert.equal(report.budgetMentions[0].value, 99)
})

test('Supplemental manifests share the byte cap without starving game rules or reading model docs twice', (t) => {
  const guide = 'LMS\nRecommended: plant 100-200 tris'
  const model = inspect(fixture(t, { 'apps/assets/README.md': guide }))
  assert.equal(model.scan.bytes, Buffer.byteLength(guide))
  assert.deepEqual(model.designSignals, [])
  assert.equal(model.assetGuidance[0].asset, 'plant')

  const files = {
    'manifest.json': '{"manifest_version":3}',
    'world/AGENTS.md': 'Triangles max: 500',
  }
  // Saturate the old scan with cheap language-only input and leave room for the rule.
  const reserve = Buffer.byteLength(files['world/AGENTS.md'])
  for (let i = 0; i < 16; i++) files['app' + i + '/index.html'] = 'x'.repeat(1024 * 1024 - (i ? 0 : reserve))
  const result = inspect(fixture(t, files))
  assert.equal(result.scan.bytes, 16 * 1024 * 1024)
  assert.deepEqual(result.scan.limits, ['bytes'])
  assert.equal(result.budgetMentions[0].value, 500)
  assert.ok(!result.designSignals.some((s) => s.label === 'extension'))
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
