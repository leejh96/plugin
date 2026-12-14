import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
  lstat,
} from 'node:fs/promises'
import { basename, dirname, join, resolve, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const here = dirname(fileURLToPath(import.meta.url))
const lock = join(here, 'requirements.txt')
export const tag = 'v1.0.3'
export const commit = '2cea8d566dde07fbac28a61d698909d69724e853'
const repository = 'https://projects.blender.org/lab/blender_mcp.git'

async function file(path) {
  try {
    return (await stat(path)).isFile()
  } catch (e) {
    if (['ENOENT', 'ENOTDIR'].includes(e.code)) return false
    throw e
  }
}
async function names(path) {
  try {
    return (await readdir(path)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
  } catch (e) {
    if (['ENOENT', 'ENOTDIR'].includes(e.code)) return []
    throw e
  }
}

// Use paths from managed installations or an explicit override, never an executable from the project.
export async function detectBlender({ env = process.env, platform = process.platform } = {}) {
  const win = platform === 'win32'
  const candidates = []
  if (env.BLENDER_PATH) {
    if (!isAbsolute(env.BLENDER_PATH)) return { error: 'BLENDER_PATH must be absolute' }
    candidates.push(env.BLENDER_PATH)
  } else if (win) {
    for (const base of [env.ProgramFiles, env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs')].filter(
      Boolean,
    )) {
      const parent = join(base, 'Blender Foundation')
      for (const d of await names(parent))
        if (/^Blender [0-9]/.test(d)) candidates.push(join(parent, d, 'blender.exe'))
    }
  } else if (platform === 'darwin') {
    for (const dir of ['/Applications', env.HOME && join(env.HOME, 'Applications')].filter(Boolean)) {
      for (const app of await names(dir))
        if (/^Blender(?: [^/]*)?\.app$/i.test(app))
          candidates.push(join(dir, app, 'Contents', 'MacOS', 'Blender'))
    }
  }
  let found
  for (const exe of candidates) {
    if (!(await file(exe))) continue
    const blender = await realpath(exe)
    const root = win ? dirname(blender) : join(dirname(blender), '..', 'Resources')
    found ??= { blender, error: 'Bundled Blender 5.1+ Python missing' }
    for (const version of await names(root)) {
      if (!/^\d+\.\d+$/.test(version)) continue
      const [major, minor] = version.split('.').map(Number)
      if (major < 5 || (major === 5 && minor < 1)) continue
      const bin = join(root, version, 'python', 'bin')
      const name = (await names(bin)).find((f) => (win ? f === 'python.exe' : /^python3\.\d+$/.test(f)))
      if (name && (await file(join(bin, name)))) return { blender, version, python: join(bin, name) }
    }
  }
  if (!found && env.BLENDER_PATH) return { error: 'BLENDER_PATH에 존재하는 Blender 실행 파일을 지정하세요.' }
  return found ?? { error: 'Install Blender 5.1+ from https://www.blender.org/download/ or set BLENDER_PATH' }
}

async function locations(home, binary) {
  if (!isAbsolute(home)) throw new Error('Expected absolute design-master home')
  const key = createHash('sha256')
    .update(await readFile(lock))
    .update(commit)
    .update([process.platform, process.arch, binary.version].join('-'))
    .digest('hex')
  const root = join(home, 'blender-' + tag + '-' + key.slice(0, 12))
  return { root, key }
}

export async function inspect(home) {
  const binary = await detectBlender()
  const { root, key } = await locations(home, binary)
  const cache = await lstat(root).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
  const receipt = join(root, 'ready')
  const installed =
    !!cache?.isDirectory() &&
    (await file(receipt)) &&
    (await readFile(receipt, 'utf8')) === key &&
    (await file(join(root, 'src/mcp/blmcp/__init__.py'))) &&
    (await file(join(root, 'src/addon/blender_mcp_addon/mcp_to_blender_server.py'))) &&
    (await file(join(root, 'deps/mcp/__init__.py'))) &&
    (await file(join(root, 'deps/yaml/__init__.py'))) &&
    (await file(join(root, 'deps/docutils/__init__.py')))
  const error =
    binary.error ??
    (cache && !installed
      ? 'Blender MCP 캐시 충돌. 기존 파일을 보존하려면 DESIGN_MASTER_HOME에 새 절대 경로를 지정하세요.'
      : undefined)
  return {
    ...binary,
    installed,
    ready: installed && !!binary.python,
    root,
    tag,
    commit,
    error,
    action: error || (installed ? 'probe blender로 연결 확인 가능' : '승인 후 Blender Lab MCP 설치'),
  }
}

function server(binary, root, check = false) {
  return {
    command: binary.python,
    args: [
      '-I',
      '-B',
      '-X',
      'utf8',
      join(here, 'session.py'),
      root,
      binary.blender,
      ...(check ? ['check'] : []),
    ],
  }
}

export async function launch(home) {
  const state = await inspect(home)
  if (!state.ready)
    throw new Error(state.error || 'Blender MCP missing or incomplete. Run setup after approval.')
  return server(state, state.root)
}

// Caller gates network and filesystem changes on explicit installation consent.
export async function install(home) {
  const current = await inspect(home)
  if (current.ready) return current
  if (current.error) throw new Error(current.error)
  const { root, key } = await locations(home, current)
  await mkdir(home, { recursive: true, mode: 0o700 })
  const partial = await mkdtemp(join(home, '.blender-'))
  const opts = {
    cwd: partial,
    windowsHide: true,
    timeout: 300000,
    maxBuffer: 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  }
  let published = false
  try {
    await run(
      'git',
      [
        '-c',
        'core.longpaths=true',
        '-c',
        'core.autocrlf=false',
        'clone',
        '--quiet',
        '--no-local',
        '--depth',
        '1',
        '--branch',
        tag,
        repository,
        'src',
      ],
      opts,
    )
    const { stdout } = await run('git', ['-C', 'src', 'rev-parse', 'HEAD'], opts)
    if (stdout.trim() !== commit) throw new Error('Blender Lab release digest mismatch')
    await run(
      current.python,
      [
        '-I',
        '-B',
        '-m',
        'pip',
        '--isolated',
        '--disable-pip-version-check',
        '--no-cache-dir',
        'install',
        '--quiet',
        '--no-input',
        '--target',
        join(partial, 'deps'),
        '--only-binary=:all:',
        '--no-compile',
        '--require-hashes',
        '-r',
        lock,
      ],
      opts,
    )
    const probe = server(current, partial, true)
    await run(probe.command, probe.args, opts)
    await writeFile(join(partial, 'ready'), key, { flag: 'wx' })
    await rename(partial, root)
    published = true
    return inspect(home)
  } finally {
    if (!published && dirname(partial) === resolve(home) && basename(partial).startsWith('.blender-')) {
      await rm(partial, { recursive: true, maxRetries: 3 })
    }
  }
}
