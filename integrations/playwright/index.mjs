import { join, dirname, isAbsolute } from 'node:path'
import { existsSync, readFileSync, statSync, lstatSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, rename, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const base = dirname(fileURLToPath(import.meta.url))
const lock = readFileSync(join(base, 'package-lock.json'))
const digest = createHash('sha256').update(lock).digest('hex')
const packages = JSON.parse(lock).packages
const version = packages['node_modules/@playwright/mcp'].version
const target = (home) => join(home, 'browser', version + '-' + digest.slice(0, 12))
const cli = (root) => join(root, 'node_modules', '@playwright', 'mcp', 'cli.js')
const isFile = (path) => path && statSync(path, { throwIfNoEntry: false })?.isFile()

export function candidates(platform, env) {
  if (env.DM_BROWSER) return [env.DM_BROWSER]
  if (platform === 'darwin')
    return ['Google Chrome', 'Microsoft Edge', 'Chromium'].flatMap((name) =>
      ['/Applications', join(env.HOME || '/', 'Applications')].map((dir) =>
        join(dir, name + '.app', 'Contents', 'MacOS', name),
      ),
    )
  if (platform === 'win32')
    return ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe'].flatMap((bin) =>
      [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA]
        .filter(Boolean)
        .map((root) => join(root, bin)),
    )
  return ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']
}

function valid(root) {
  try {
    if (readFileSync(join(root, 'ready'), 'utf8') !== digest || !isFile(cli(root))) return false
    for (const path of ['playwright/cli.js', 'playwright/index.js', 'playwright-core/index.js'])
      if (!isFile(join(root, 'node_modules', path))) return false
    return Object.entries(packages).every(
      ([name, p]) =>
        !name ||
        p.optional ||
        JSON.parse(readFileSync(join(root, name, 'package.json'), 'utf8')).version === p.version,
    )
  } catch {
    return false
  }
}

function browser(root, installed) {
  const system = candidates(process.platform, process.env).find((p) => isAbsolute(p) && isFile(p))
  if (system || process.env.DM_BROWSER || !installed) return system
  try {
    const path = createRequire(join(root, 'package.json'))('playwright').chromium.executablePath()
    return isFile(path) ? path : undefined
  } catch {
    return undefined
  }
}

export async function inspect(home) {
  const root = target(home)
  const cache = lstatSync(root, { throwIfNoEntry: false })
  const installed = !!cache?.isDirectory() && valid(root)
  const binary = browser(root, installed)
  const error =
    process.env.DM_BROWSER && !binary
      ? 'DM_BROWSER에 존재하는 브라우저 실행 파일의 절대 경로를 지정하세요.'
      : cache && !installed
        ? 'Playwright MCP 캐시 손상 또는 경로 충돌. 원본을 보존하고 DESIGN_MASTER_HOME에 새 절대 경로를 지정하세요.'
        : undefined
  return {
    version,
    root,
    installed,
    browser: binary || null,
    ready: installed && !!binary,
    error,
    action:
      error ||
      (installed
        ? binary
          ? '연결 확인 가능'
          : 'Chromium 설치'
        : binary
          ? '기존 브라우저 사용. 잠금 파일로 Playwright MCP 설치'
          : 'Playwright MCP 설치 후 필요하면 Chromium 다운로드'),
  }
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    windowsHide: true,
    stdio: ['ignore', 2, 2],
    timeout: 240000,
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw Error('설치 명령 실패 (' + result.status + ')')
}

export async function install(home) {
  const before = await inspect(home)
  if (before.ready) return before
  if (before.error) throw Error(before.error)
  const root = target(home)
  if (!before.installed) {
    if (existsSync(root))
      throw Error('기존 설치 손상. 원본 보존 중. 폴더를 백업한 뒤 다시 시도하세요. ' + root)
    await mkdir(dirname(root), { recursive: true, mode: 0o700 })
    const temp = await mkdtemp(join(dirname(root), 'pending-'))
    try {
      for (const file of ['package.json', 'package-lock.json'])
        await copyFile(join(base, file), join(temp, file))
      const npmPath = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
      const args = ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--fetch-retries=1']
      if (process.platform === 'win32') run(process.execPath, [npmPath, ...args], temp)
      else run('npm', args, temp)
      await writeFile(join(temp, 'ready'), digest, { flag: 'wx' })
      if (!valid(temp)) throw Error('잠금 버전 불일치')
      await rename(temp, root)
    } catch (err) {
      if (!valid(root)) throw Error(err.message + ' (미활성 임시 폴더 ' + temp + ')')
    }
  }
  if (!browser(root, true))
    run(process.execPath, [join(root, 'node_modules/playwright/cli.js'), 'install', 'chromium'], root)
  const after = await inspect(home)
  if (!after.ready) throw Error(after.action)
  return after
}

export async function launch(home) {
  const status = await inspect(home)
  if (status.error) throw Error(status.error)
  if (!status.ready) throw Error(status.action + '. 승인 후 setup playwright --yes')
  return {
    command: process.execPath,
    args: [
      cli(status.root),
      '--isolated',
      '--headless',
      '--executable-path',
      status.browser,
      '--block-service-workers',
      '--caps',
      'vision',
    ],
  }
}
