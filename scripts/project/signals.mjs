// A marker describes one source, never the whole workspace. Keep labels fixed
// so dependency URLs, command lines, extension permissions and prose stay local.
const roles = [
  ['platform', 'web', ['next', 'nuxt', 'react-dom', 'vue', 'svelte', 'astro', '@angular/platform-browser', '@sveltejs/kit']],
  ['platform', 'mobile', ['expo', 'react-native', '@capacitor/android', '@capacitor/ios']],
  ['platform', 'desktop', ['electron', '@tauri-apps/api', '@tauri-apps/cli', 'react-native-windows', 'react-native-macos']],
  ['platform', 'extension', ['wxt', 'plasmo', 'webextension-polyfill']],
  ['platform', 'cli', ['commander', 'yargs', '@oclif/core', 'ink']],
  ['platform', 'game', ['phaser', 'playcanvas', 'kaboom', 'kaplay']],
  ['platform', 'xr', ['aframe', '@react-three/xr', '@pmndrs/xr']],
  ['service', 'data-visualization', ['d3', 'echarts', 'chart.js', 'recharts', 'vega-lite']],
  ['service', 'ai', ['@ai-sdk/react', '@ai-sdk/vue', '@assistant-ui/react']],
  ['system', 'components', ['@mui/material', '@chakra-ui/react', 'antd', '@radix-ui/themes', 'storybook']],
  ['system', 'tokens', ['style-dictionary']],
]

// A renderer, bundler or React runtime by itself doesn't imply gameplay or DOM.
export const dependencies = [
  'three', '@react-three/fiber', 'react', 'vite', 'typescript', 'pixi.js',
  '@babylonjs/core', 'babylonjs', '@playwright/test', 'playwright', 'tailwindcss',
  ...roles.flatMap(([, , names]) => names),
]

const terms = [
  ['dashboard', /대시보드|관리자\s*(?:페이지|화면)|백오피스|\b(?:dashboards?|back[ -]?office|admin panel|ERP|CMS)\b/i],
  ['saas', /\bSaaS\b|구독형\s*서비스/i],
  ['commerce', /쇼핑몰|장바구니|전자상거래|\b(?:e-?commerce|storefront|shopping cart|(?:guest|express|secure|payment|cart) checkout|checkout[ -](?:flow|page|screen|form|process|payment|button))\b/i],
  ['education', /학습\s*(?:관리|플랫폼|진도)|수강|\b(?:LMS|learning management|e-learning|courseware)\b/i],
  ['ai', /챗봇|대화형\s*AI|\b(?:AI assistant|chatbot|chat interface)\b/i],
  ['developer-tools', /개발자\s*(?:도구|콘솔)|\b(?:developer tools?|devtools|API docs|API reference)\b/i],
  ['data-visualization', /데이터\s*시각화|\bdata visuali[zs]ation\b/i],
  ['marketing', /랜딩\s*페이지|브랜드\s*(?:사이트|홈페이지)|\b(?:landing page|marketing site|portfolio)\b/i],
]

export function createSignals(report, limit, limited) {
  // Independent caps prevent a verbose guide or UI kit from hiding a platform.
  const seen = new Map()
  const platforms = new Set()
  const repeatedPlatforms = []
  function add(kind, label, path, line) {
    if (!seen.has(kind)) seen.set(kind, new Set())
    const keys = seen.get(kind)
    const key = label + ':' + path
    if (keys.has(key)) return
    let slot = report.designSignals.length
    if (keys.size >= limit) {
      limited('designSignals')
      // Keep one source per platform even if many earlier HTML pages filled the cap.
      if (kind !== 'platform' || platforms.has(label) || !repeatedPlatforms.length) return
      slot = repeatedPlatforms.pop()
      const prior = report.designSignals[slot]
      keys.delete(prior.label + ':' + prior.source)
    }
    if (kind === 'platform') {
      if (platforms.has(label)) repeatedPlatforms.push(slot)
      platforms.add(label)
    }
    keys.add(key)
    report.designSignals[slot] = { kind, label, source: line ? path + '#' + line : path }
  }
  function framework(path, platform, label) {
    add('platform', platform, path)
    add('stack', label, path)
  }
  function readPackage(path, json, packages) {
    for (const name of Object.keys(packages)) add('stack', name, path)
    for (const [kind, label, names] of roles) {
      if (names.some((name) => Object.hasOwn(packages, name))) add(kind, label, path)
    }
    const bin = json?.bin
    const commands = bin && typeof bin === 'object' && !Array.isArray(bin) ? Object.values(bin) : [bin]
    if (commands.some((v) => typeof v === 'string' && v)) add('platform', 'cli', path)
    if (typeof json?.engines?.vscode === 'string' && (json.contributes || json.activationEvents)) {
      framework(path, 'extension', 'vscode')
      add('service', 'developer-tools', path)
    }
  }
  function readLine(line, path, number) {
    const prose = line.replace(/\b(?:git\s+|actions\/)checkout\b/gi, '')
    for (const [label, pattern] of terms) {
      if (pattern.test(prose)) add('service', label, path, number)
    }
  }
  function readCargo(path, text) {
    // Only simple dependency declarations. [features] names also look like assignments.
    let inDependencies = false
    for (const line of text.split(/\r?\n/)) {
      const row = line.trimStart()
      let dep
      if (row.startsWith('[')) {
        const table = row.match(/^\[(?:workspace\.|target\..+\.)?(?:dev-|build-)?dependencies(?:\.([\w-]+))?\]/)
        dep = table?.[1]
        inDependencies = Boolean(table && !dep)
      } else if (inDependencies) {
        dep = row.match(/^([\w-]+)\s*[=.]/)?.[1]
      }
      if (dep === 'tauri') framework(path, 'desktop', 'tauri')
      if (dep === 'clap' || dep === 'structopt') add('platform', 'cli', path)
    }
  }
  function readPath(path, name, tokenFile) {
    if (/\.html?$/i.test(name) && (name === 'index.html' || !path.includes('/'))) add('platform', 'web', path)
    if (name === 'project.godot') framework(path, 'game', 'godot')
    if (/\.uproject$/i.test(name)) framework(path, 'game', 'unreal')
    if (/(?:^|\/)ProjectSettings\/ProjectVersion\.txt$/i.test(path)) framework(path, 'game', 'unity')
    if (name === 'AndroidManifest.xml') framework(path, 'mobile', 'android')
    if (name === 'tauri.conf.json') framework(path, 'desktop', 'tauri')
    if (name === 'LaunchScreen.storyboard') framework(path, 'mobile', 'ios')
    if (/^DESIGN[-_]SYSTEM\.md$/i.test(name)) add('system', 'design-system', path)
    if (tokenFile) add('system', 'tokens', path)
    if (name === 'components.json' || /\.stories\.[jt]sx?$/.test(name)) add('system', 'components', path)
  }
  function readExtra(path, text) {
    if (path.endsWith('manifest.json')) {
      let manifest
      try {
        manifest = JSON.parse(text)
      } catch {
        report.warnings.push({ path, reason: 'malformed-manifest' })
        return
      }
      if ([2, 3].includes(manifest?.manifest_version)) framework(path, 'extension', 'webextension')
      if (
        /(?:^|\/)Packages\/manifest\.json$/i.test(path) &&
        typeof manifest?.dependencies === 'object' &&
        Object.keys(manifest.dependencies ?? {}).some((key) => key.startsWith('com.unity.xr.'))
      ) {
        framework(path, 'xr', 'unity-xr')
      }
    } else if (path.endsWith('project.pbxproj')) {
      const setting = /(?:^|;)[ \t]*(?:SDKROOT|SUPPORTED_PLATFORMS)[ \t]*=[ \t]*([^;\r\n]+)(?=;)/gm
      for (const [, value] of text.matchAll(setting)) {
        const platforms = value.split(/[\s"]+/)
        if (platforms.includes('iphoneos') || platforms.includes('iphonesimulator')) framework(path, 'mobile', 'ios')
        if (platforms.includes('macosx')) framework(path, 'desktop', 'macos')
        if (platforms.includes('xros') || platforms.includes('xrsimulator')) framework(path, 'xr', 'visionos')
      }
    } else if (path.endsWith('pubspec.yaml')) {
      if (
        /^[ \t]*sdk:[ \t]*flutter[ \t]*(?:#.*)?$/m.test(text) ||
        /^[ \t]*flutter:[ \t]*\{[ \t]*sdk:[ \t]*flutter[ \t]*\}/m.test(text)
      )
        add('stack', 'flutter', path)
      if (/^[ \t]+flame:/m.test(text)) framework(path, 'game', 'flame')
    } else if (path.endsWith('Cargo.toml')) {
      readCargo(path, text)
    } else if (path.endsWith('pyproject.toml') && /^[ \t]*\[(?:project|tool\.poetry)\.scripts\]/m.test(text)) {
      add('platform', 'cli', path)
    }
  }
  return { readPackage, readLine, readPath, readExtra }
}
