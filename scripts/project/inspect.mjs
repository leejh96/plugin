#!/usr/bin/env node
// Inventory design evidence only. Never import a target module or execute its scripts.
import { lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createSignals, dependencies } from './signals.mjs'
import { profileSummary } from './profile.mjs'

const ignore =
  /^(node_modules|vendor|build|dist|coverage|target|temp|tmp|library|deriveddatacache|saved|obj|bin|out|__pycache__|logs?|backups?|private)$/i
const sensitive =
  /(?:^|[._/-])(?:env|secrets?|credentials?|passwords?|auth|api[-_]?keys?|private[-_]?keys?|access[-_]?tokens?|client[-_]?secrets?)(?:[._/-]|$)|[\x00-\x1F\x7F\u202a-\u202e\u2066-\u2069]/i
const rule =
  /^(AGENTS|CLAUDE|CONTRACT|OWNERS|DESIGN(?:[-_]SYSTEM|[-_]GUIDE)?|UI[-_]RULES|STYLE[-_]GUIDE|ART[-_]DIRECTION|PERFORMANCE|BUDGETS?|ASSET[-_]GUIDELINES|PLAYTEST[-_]REPORT)\.md$/i
const asset =
  /^\.(png|jpe?g|webp|svg|gif|avif|ktx2|hdr|exr|dds|tga|psd|aseprite|glb|gltf|blend|fbx|obj|usd[cz]?|vrm|woff2?|ttf|otf|mp3|ogg|wav|flac|m4a|mp4|webm|glsl|wgsl)$/i
const budgetLabel =
  /(draw[ -]?calls?|드로[ ]?콜|triangles?|삼각형|texture(?:s?| size| edge)|텍스처(?: 한 변)?)\s*(?:(?:max\.?|limit|budget)\s*)?(?:\||:|<=|≤)?\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,9})(만|[kK])?(?=\s*(?:이하|미만|px\b|\||$|[,.;]|\(한 변|한 변))/gi
const maxBytes = 16 * 1024 * 1024
const maxEntries = 25000
const listLimit = 36

// Record explicit vocabulary only. A 3D game can use 2D menus, and a mention
// may describe a rejected approach. The source line is needed to decide.
const presentationTerms = [
  ['2.5d', /\b2\.5\s*(?:d\b|차원)/i],
  ['isometric', /아이소메트릭|등각\s*(?:투영|뷰|시점|타일)|\bisometric\b/i],
  ['billboard', /빌보드|\bbillboard(?:s|ing)?\b/i],
  ['side-scroller', /(?:횡|사이드)\s*스크롤|\bside[ -]?scroll(?:ers?|ing)?\b/i],
  ['depth-sorting', /깊이\s*정렬|\bdepth[ -]?sort(?:ing)?\b/i],
  ['sprite-baking', /스프라이트\s*(?:베이크|베이킹|굽기)|\bsprite[ -]?bak(?:e|ing)\b/i],
  ['hybrid-rendering', /(?:혼합|하이브리드)\s*렌더링|\bhybrid[ -]?rendering\b/i],
]

// A model README can describe both exported data and advice. Only collect labelled
// ranges on guidance lines; never pass these through scene-level conflict checks.
const modelGuide = /(?:^|\/)(?:models?|meshes|skins|assets|art|3d)\/(?:[^/]+\/)*README\.md$/i
const triangleRange =
  /(?:^|[,;:|])\s*([\p{L}\d][\p{L}\d _.()-]{0,35}?)\s*(?::|\||\s)\s*(\d{1,3}(?:,\d{3})+|\d{1,9})\s*[~–—-]\s*(\d{1,3}(?:,\d{3})+|\d{1,9})\s*(?:tris?\b|triangles?\b|삼각형)/giu

function readAssetGuidance(line, source, report) {
  if (!/권장|추천|예산|\b(?:recommended|target|budget)s?\b/i.test(line)) return
  const clean = line.replace(/[\x60*]/g, '').replace(/^\s*[-+]\s+/, '')
  for (const [, assetName, a, b] of clean.matchAll(triangleRange)) {
    if (sensitive.test(assetName.replaceAll(' ', '-'))) continue
    const min = Number(a.replaceAll(',', ''))
    const max = Number(b.replaceAll(',', ''))
    if (min > 0 && min <= max)
      report.assetGuidance.push({
        scope: 'asset',
        asset: assetName.trim(),
        metric: 'triangles',
        min,
        max,
        source,
      })
  }
}

function readManifest(s, path, report, signals) {
  let json
  try {
    json = JSON.parse(s)
  } catch {
    report.warnings.push({ path, reason: 'malformed-manifest' })
    return
  }
  const packages = {}
  for (const dep of dependencies) {
    const v = json?.dependencies?.[dep] ?? json?.devDependencies?.[dep] ?? json?.peerDependencies?.[dep]
    if (v != null)
      packages[dep] = typeof v === 'string' && /^[~^<>=* |\dv.x-]{1,40}$/.test(v) ? v : 'unversioned'
  }
  const tasks = ['dev', 'start', 'preview', 'lint', 'typecheck', 'check', 'test', 'build'].filter(
    (k) => typeof json?.scripts?.[k] === 'string',
  )
  report.manifests.push({ path, packages, tasks })
  signals.readPackage(path, json, packages)
}

function readBudgetRow(line, source, report) {
  const row = line.match(/^\s*\|\s*(텍스처|textures?|실시간 그림자|real[- ]time shadows?)\s*\|([^|]+)\|/i)
  if (!row) return
  const [, label, text] = row
  const add = (metric, match) => {
    if (match) report.budgetMentions.push({ metric, value: Number(match[1]), source })
  }
  if (/텍스처|texture/i.test(label)) {
    add('textureEdgePx', text.match(/^\s*(?:한 변|edge)\s*([1-9]\d{0,6})\s*px\b/i))
    add('textureTotalMB', text.match(/(?:장면 합계|scene total)\s*(\d{1,6}(?:\.\d+)?)\s*MB\b/i))
  } else {
    add('shadowLights', text.match(/^\s*광원\s*(\d{1,4})\s*개/) ?? text.match(/^\s*(\d{1,4})\s*lights?\b/i))
  }
}

function readDoc(s, path, report, kind, signals) {
  let fence = false
  for (const [i, line] of s.split(/\r?\n/).entries()) {
    if (/^\s*(?:~~~|\x60\x60\x60)/.test(line)) fence = !fence
    if (fence || !line || line.length > 8000) continue
    if (kind !== 'model') signals.readLine(line, path, i + 1)
    if (kind === 'workspace-app') continue
    const source = path + '#' + (i + 1)
    for (const [label, pattern] of presentationTerms) {
      if (report.presentationMentions.length > listLimit) break
      if (pattern.test(line)) report.presentationMentions.push({ label, source })
    }
    if (kind === 'overview') continue
    if (kind === 'model') {
      readAssetGuidance(line, source, report)
      continue
    }
    for (const m of line.matchAll(/\b([3-9]\d{2}|[1-8]\d{3})\s*[×x]\s*([3-9]\d{2}|[1-8]\d{3})\b/g)) {
      if (report.sizes.length < 20 && !report.sizes.some((r) => r.w === +m[1] && r.h === +m[2]))
        report.sizes.push({ w: +m[1], h: +m[2], source })
    }
    if (/(?:주\s*(?:버튼|행동)|primary\s+(?:button|action)|\.cta\b)/i.test(line)) {
      for (const [label, pattern] of [
        ['mint', /민트|\bmint\b/i],
        ['amber', /호박색|(?<!-)\bamber\b/i],
      ]) {
        if (pattern.test(line)) report.primaryColorMentions.push({ label, source })
      }
    }
    if (
      /playtest/i.test(path) ||
      !(/\b(?:max|limit|budget)\b|이하|(?:<=|≤)|^\s*\|/i.test(line) || /budgets?\.md$/i.test(path))
    )
      continue
    readBudgetRow(line, source, report)
    for (const [, key, n, unit] of line.matchAll(budgetLabel)) {
      const metric = /드로|draw/i.test(key)
        ? 'drawCalls'
        : /삼각|triang/i.test(key)
          ? 'triangles'
          : 'textureEdgePx'
      const value = Number(n.replaceAll(',', '')) * (unit === '만' ? 10000 : unit ? 1000 : 1)
      if (value > 0) report.budgetMentions.push({ metric, value, source })
    }
  }
}

function readCss(s, path, report) {
  // Report candidates only. Selectors, media conditions and the cascade need the runtime.
  const clean = s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  const byName = new Map()
  for (const [i, line] of clean.split('\n').entries()) {
    for (const [, name, value] of line.matchAll(
      /(--[a-z][a-z0-9_-]{0,55})\s*:\s*(#[a-f0-9]{3,8}|rgba?\([\d\s.,%/]{2,60}\)|var\(--[a-z][a-z0-9_-]{0,55}\))(?=\s*(?:[;}!]|$))/gi,
    )) {
      if (sensitive.test(name) || sensitive.test(value)) continue
      if (!byName.has(name)) byName.set(name, [])
      const defs = byName.get(name)
      if (defs.length < 4 && !defs.some((d) => d.value === value)) defs.push({ value, line: i + 1 })
    }
  }
  const mentions = [...byName].map(([name, defs]) => ({ name, defs }))
  const priority = (m) =>
    (m.defs.length > 1 ? 2 : 0) +
    (/primary|accent|amber|text|panel|danger|background|cta/.test(m.name) ? 1 : 0)
  if (mentions.length)
    report.styles.push({
      path,
      count: mentions.length,
      sample: mentions.sort((a, b) => priority(b) - priority(a)).slice(0, 10),
    })
}

export function inspect(directory) {
  const root = realpathSync(directory)
  if (!statSync(root).isDirectory()) throw new Error('Expected a directory')
  const report = {
    designProfile: profileSummary(directory),
    manifests: [],
    designSignals: [],
    rules: [],
    styles: [],
    tokenFiles: [],
    locales: [],
    assets: {},
    references: [],
    sizes: [],
    presentationMentions: [],
    budgetMentions: [],
    assetGuidance: [],
    primaryColorMentions: [],
    check: [],
    warnings: [],
    scan: { entries: 0, bytes: 0, skippedLinks: 0, limits: [] },
  }
  const limited = (reason) => {
    if (!report.scan.limits.includes(reason)) report.scan.limits.push(reason)
  }
  const signals = createSignals(report, listLimit, limited)
  const supplemental = []
  function readFile(path, consume) {
    const file = resolve(root, path)
    let content
    try {
      const stat = lstatSync(file)
      if (!stat.isFile() || stat.nlink > 1) {
        report.scan.skippedLinks++
        return
      }
      if (stat.size > 1024 * 1024 || report.scan.bytes + stat.size > maxBytes) {
        limited('bytes')
        return
      }
      content = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
      report.scan.bytes += stat.size
    } catch {
      report.warnings.push({ path, reason: 'unreadable-file' })
      return
    }
    consume(content)
  }
  const queue = ['']
  while (queue.length && report.scan.entries < maxEntries) {
    const dir = queue.shift()
    let children
    try {
      children = readdirSync(resolve(root, dir), { withFileTypes: true }).sort((a, b) =>
        a.name.localeCompare(b.name, 'en'),
      )
    } catch (error) {
      if (!dir) throw error
      report.warnings.push({ path: dir, reason: 'unreadable-directory' })
      continue
    }
    for (const entry of children) {
      if (++report.scan.entries > maxEntries) {
        limited('entries')
        break
      }
      const { name } = entry
      if ((name.startsWith('.') && name !== '.game-art') || sensitive.test(name) || name.length > 160)
        continue
      const path = dir ? dir + '/' + name : name
      if (entry.isSymbolicLink()) {
        report.scan.skippedLinks++
        continue
      }
      if (entry.isDirectory()) {
        if (ignore.test(name)) continue
        if (path.split('/').length > 12) limited('depth')
        else queue.push(path)
        continue
      }
      if (!entry.isFile()) continue
      const ext = extname(name).toLowerCase()
      if (asset.test(ext)) {
        const key = ext.slice(1)
        report.assets[key] = (report.assets[key] || 0) + 1
        if (
          /^(?:png|jpe?g|webp|gif|avif)$/.test(key) &&
          /(?:^|\/)(?:art|design|references?|screenshots?|concepts?)(?:\/|$)/i.test(path)
        )
          report.references.push(path)
        continue
      }
      if (/(?:^|\/)(i18n|locales?|translations?|l10n)(?:\/|$)/i.test(path)) {
        const locale =
          ('/' + path).match(
            /\/(?:i18n|locales?|translations?|l10n)\/([a-z]{2}(?:[-_][a-z]{2,4})?)(?:\/|\.)/i,
          ) ?? ('/' + path).match(/\/([a-z]{2}(?:[-_][a-z]{2,4})?)\.(?:json|po|ya?ml|[jt]s)$/i)
        if (locale) report.locales.push(locale[1])
      }
      if (
        /^(project\.godot|ProjectVersion\.txt|[^/]+\.uproject|Cargo\.toml|pyproject\.toml|pubspec\.yaml|manifest\.json)$/i.test(
          name,
        )
      )
        report.manifests.push({ path })
      const tokenFile = /^(?:.*[-_.])?(?:tokens?|palette|themes?|typography|variables|colors?)\.(?:css|less|s[ac]ss|[jt]s|json)$/i.test(
        name,
      )
      if (tokenFile) report.tokenFiles.push(path)
      signals.readPath(path, name, tokenFile)
      const model = modelGuide.test(path)
      if (
        /^(?:Cargo\.toml|pyproject\.toml|pubspec\.yaml|manifest\.json|project\.pbxproj)$/.test(name) ||
        (!model && /^(?:apps|packages)\/[^/]+\/README\.md$/i.test(path))
      )
        supplemental.push(path)
      const isGuide = rule.test(name) || model
      const isOverview = /^README\.md$/i.test(path)
      if (isGuide) report.rules.push(path)
      const css = /\.(css|scss|sass|less)$/i.test(name) && !/\.min\./i.test(name)
      if (!isGuide && !isOverview && name !== 'package.json' && name !== 'index.html' && !css) continue
      readFile(path, (s) => {
        if (isGuide || isOverview) readDoc(s, path, report, isOverview ? 'overview' : model ? 'model' : 'rule', signals)
        if (name === 'package.json') readManifest(s, path, report, signals)
        if (name === 'index.html') {
          const lang = s.match(/<html\b[^>]{0,512}\blang=["']([a-z]{2}(?:-[a-z]{2,4})?)["']/i)
          if (lang) report.locales.push(lang[1])
        }
        if (css) readCss(s, path, report)
      })
    }
  }
  if (queue.length) limited('entries')
  // Preserve the existing game/document scan's priority within the byte budget.
  for (const path of supplemental) {
    readFile(path, (s) => {
      if (/\/README\.md$/i.test(path)) readDoc(s, path, report, 'workspace-app', signals)
      else signals.readExtra(path, s)
    })
  }
  report.locales = [...new Set(report.locales)].sort()
  for (const metric of new Set(report.budgetMentions.map((m) => m.metric))) {
    const values = new Set(report.budgetMentions.filter((m) => m.metric === metric).map((m) => m.value))
    if (values.size > 1)
      report.check.push({ reason: 'different-budget-mentions', metric, values: [...values].slice(0, 8) })
  }
  if (new Set(report.primaryColorMentions.map((m) => m.label)).size > 1)
    report.check.push({ reason: 'multiple-primary-color-mentions' })
  if (report.styles.some((file) => file.sample.some((v) => v.defs.length > 1)))
    report.check.push({ reason: 'verify-css-cascade' })
  for (const key of [
    'styles',
    'rules',
    'manifests',
    'references',
    'tokenFiles',
    'presentationMentions',
    'budgetMentions',
    'assetGuidance',
    'primaryColorMentions',
    'warnings',
    'locales',
  ]) {
    const cap = key === 'styles' ? 6 : key === 'rules' ? 72 : listLimit
    if (report[key].length > cap) {
      report[key].length = cap
      limited(key)
    }
  }
  return report
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3 || ['-h', '--help'].includes(process.argv[2])) {
    console.error('Usage: node scripts/project/inspect.mjs <project-directory>')
    if (process.argv.length !== 3) process.exitCode = 2
  } else {
    try {
      console.log(JSON.stringify(inspect(process.argv[2]), null, 2))
    } catch {
      console.error('Cannot inspect project. Choose a readable directory.')
      process.exitCode = 1
    }
  }
}
