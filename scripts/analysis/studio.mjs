import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inspect } from '../../integrations/playwright/index.mjs'
import { plan } from '../capture.mjs'
import { renderStudio } from './studio-report.mjs'
import { readManifest } from './manifest.mjs'
import { samplePatterns, comparePatterns } from './patterns.mjs'
import { sampleTokens, summarizeTokens } from './tokens.mjs'
import { sampleFrame, compareFrames, validateTargets, validateFrame, validateParityOptions } from './parity.mjs'

const usage = 'node scripts/analysis/studio.mjs LOCAL_URL PLAN.json NEW_DIR [REFERENCE.json]'
const fields = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) &&
  Object.keys(v).every(k => keys.includes(k))
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const engines = ['chrome', 'edge', 'chromium', 'firefox', 'webkit']
const validName = id => typeof id === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(id) &&
  !/^(con|prn|aux|nul|com\d|lpt\d|summary|system|patterns|frames)$/.test(id)
const fail = msg => { throw Error(msg) }

export function prepareStudio(base, spec, reference) {
  plan(base)
  if (!fields(spec, ['version', 'cases']) || spec.version !== 1 ||
      !Array.isArray(spec.cases) || !spec.cases.length || spec.cases.length > 32)
    fail('Expected version 1 and 1..32 cases')
  const ids = new Set()
  const jobs = Array.from(spec.cases, (row, i) => {
    const invalid = () => fail('Invalid studio case ' + (i + 1))
    if (!fields(row, ['id','path','browser','size','locale','scheme','motion','scale','touch','ready','targets','compare']) ||
        !validName(row.id) || ids.has(row.id) || !engines.includes(row.browser) || typeof row.size !== 'string') invalid()
    ids.add(row.id)
    if (row.path !== undefined && (typeof row.path !== 'string' || !row.path.startsWith('/') ||
        row.path.length > 2048 || /[\\\p{Cc}]/u.test(row.path))) invalid()
    const url = new URL(row.path ?? base, base)
    if (url.origin !== new URL(base).origin) invalid()
    const { width, height } = plan(url.href, row.size)
    const { id, browser, locale = 'ko-KR', scheme = 'light', motion = 'no-preference',
      scale = 1, touch = false, ready, targets, compare = {} } = row
    if (!['light','dark'].includes(scheme) || !['reduce','no-preference'].includes(motion) ||
        !Number.isFinite(scale) || scale < 1 || scale > 3 || width * height * scale ** 2 > 16000000 ||
        typeof touch !== 'boolean' || typeof locale !== 'string' || locale.length > 35 ||
        (ready !== undefined && (typeof ready !== 'string' || !ready.trim() || ready.length > 200))) invalid()
    try {
      if (Intl.getCanonicalLocales(locale).length !== 1) invalid()
      if (targets !== undefined) validateTargets(targets)
      if (row.compare !== undefined && !targets) invalid()
      validateParityOptions(compare)
    } catch { invalid() }
    const profile = { browser, width, height, locale, scheme, motion, scale, touch }
    const key = hash({ id, profile, path: url.pathname + url.search + url.hash, ready,
      targets: targets?.map(({ id, selector }) => ({ id, selector })) })
    return { id, url: url.href, profile, ready, targets, compare, key }
  })
  if (reference !== undefined) {
    const invalid = () => fail('Reference is incomplete or does not match the capture plan')
    if (!fields(reference, ['version','frames']) || reference.version !== 1 ||
        !Array.isArray(reference.frames) || reference.frames.length !== jobs.length) invalid()
    for (const [i, job] of jobs.entries()) {
      const ref = reference.frames[i]
      if (!job.targets || !fields(ref, ['id','key','frame']) || ref.id !== job.id || ref.key !== job.key) invalid()
      try {
        validateFrame(ref.frame)
        if (ref.frame.width !== job.profile.width || ref.frame.height !== job.profile.height ||
            ref.frame.elements.length !== job.targets.length ||
            ref.frame.elements.some((el, j) => el.id !== job.targets[j].id || el.error) ||
            compareFrames(ref.frame, ref.frame).status !== 'passed') invalid()
      } catch { invalid() }
      job.reference = ref.frame
    }
  }
  return jobs
}

// No automatic browser download or silent fallback to another engine.
function launch(pw, name) {
  const channel = name === 'edge' ? 'msedge' : name === 'chrome' ? 'chrome' : undefined
  return pw[channel ? 'chromium' : name].launch({ headless: true, channel, timeout: 15000 })
}

const write = (dir, name, data) => writeFileSync(join(dir, name), data, { flag: 'wx', mode: 0o600 })
const save = (dir, name, value) => write(dir, name + '.json', JSON.stringify(value, null, 2) + '\n')

async function observe(browser, job, dir, row) {
  const { width, height, locale, scale, scheme, motion, touch } = job.profile
  const context = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: scale, locale, colorScheme: scheme,
    reducedMotion: motion, hasTouch: touch, serviceWorkers: 'block', acceptDownloads: false,
  })
  try {
    const origin = new URL(job.url).origin
    let blocked = 0, errors = 0
    // A browser-continued redirect can escape the route handler. Fetch one hop only.
    await context.route('**/*', async route => {
      const req = route.request()
      if (new URL(req.url()).origin === origin && ['GET','HEAD'].includes(req.method())) {
        let response
        try {
          response = await route.fetch({ maxRedirects: 0, timeout: 8000 })
          if (response.status() < 300 || response.status() >= 400) {
            await route.fulfill({ response })
            return
          }
        } catch {
          errors++
        } finally {
          await response?.dispose()
        }
      }
      blocked++
      await route.abort()
    })
    await context.routeWebSocket('**/*', socket => { blocked++; return socket.close() })
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    // Count actual documents, even if a replacement restores the original URL via history.
    let documents = 0
    page.on('pageerror', () => { errors++ })
    page.on('response', res => {
      if (res.request().isNavigationRequest() && res.frame() === page.mainFrame()) documents++
      if (res.status() >= 400) errors++
    })
    page.on('requestfailed', () => { errors++ })
    row.stage = 'navigate'
    const response = await page.goto(job.url, { waitUntil: 'load', timeout: 15000 })
    if (!response?.ok() || new URL(page.url()).origin !== origin) fail('Navigation failed')
    row.stage = 'ready'
    if (job.ready) await page.locator('css=' + job.ready).waitFor({ state: 'visible' })
    await page.evaluate(() => document.fonts.ready.then(() => true))
    row.stage = 'location'
    if (documents !== 1 || page.url() !== job.url) fail('Unexpected location')
    row.stage = 'observe'
    const actual = await page.evaluate(() => ({
      width: innerWidth, height: innerHeight, locale: navigator.language, scale: devicePixelRatio,
      touch: navigator.maxTouchPoints > 0, scheme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
      motion: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduce' : 'no-preference',
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      // HTTP 200 does not guarantee that an image was decodable.
      incompleteImages: Array.from(document.images).filter(image => {
        if (image.complete && image.naturalWidth > 0) return false
        if (!image.currentSrc && !image.getAttribute('src') && !image.srcset) return false
        if (image.checkVisibility && !image.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false
        const rect = image.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 &&
          rect.left < innerWidth && rect.top < innerHeight && getComputedStyle(image).visibility === 'visible'
      }).length,
    }))
    const keys = ['width','height','locale','scale','touch','scheme','motion']
    row.environmentMismatch = keys.filter(key => {
      if (key === 'locale') return typeof actual.locale !== 'string' || actual.locale.toLowerCase() !== locale.toLowerCase()
      // Chromium exposes some fractional DPRs rounded to single precision.
      if (key === 'scale') return !Number.isFinite(actual.scale) || Math.fround(actual.scale) !== Math.fround(scale)
      return actual[key] !== job.profile[key]
    })
    if (typeof actual.overflow !== 'boolean') fail('Invalid viewport')
    row.overflow = actual.overflow
    row.incompleteImages = actual.incompleteImages
    const tokens = await page.evaluate(sampleTokens)
    const patterns = await page.evaluate(samplePatterns)
    const frame = job.targets && await page.evaluate(sampleFrame, job.targets)
    if (frame) {
      validateFrame(frame)
      if (frame.elements.length !== job.targets.length ||
          frame.elements.some((el, j) => el.id !== job.targets[j].id)) fail('Invalid targets')
      if (job.reference) row.parity = compareFrames(job.reference, frame, job.compare)
      else row.unresolved = compareFrames(frame, frame).unverified
    }
    row.stage = 'screenshot'
    const png = await page.screenshot({ scale: 'css', type: 'png' })
    if (documents !== 1 || page.url() !== job.url || png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height)
      fail('Unexpected output')
    write(dir, job.id + '.png', png)
    save(dir, job.id, { tokens, patterns, frame })
    row.blocked = blocked
    row.errors = errors
    row.status = row.environmentMismatch.length || row.incompleteImages || errors || blocked ? 'unverified'
      : row.overflow || row.parity?.status === 'failed' ? 'failed'
      : row.unresolved?.length || row.parity?.status === 'unverified' ? 'unverified' : 'captured'
    delete row.stage
    return { tokens, patterns, frame }
  } finally {
    await context.close()
  }
}

export async function runStudio(pw, jobs, directory) {
  const dir = resolve(directory)
  mkdirSync(dir, { mode: 0o700 })
  const cases = [], tokens = [], patterns = [], frames = []
  const browsers = new Map()
  try {
    for (const job of jobs) {
      const { id, profile, key } = job
      const row = { id, profile, status: 'unverified', stage: 'launch' }
      cases.push(row)
      try {
        if (!browsers.has(profile.browser)) browsers.set(profile.browser, await launch(pw, profile.browser).catch(() => null))
        const browser = browsers.get(profile.browser)
        if (!browser) continue
        row.version = browser.version()
        row.stage = 'context'
        const sample = await observe(browser, job, dir, row)
        tokens.push(sample.tokens)
        patterns.push(sample.patterns)
        row.screen = tokens.length
        if (sample.frame && !job.reference) frames.push({ id, key, frame: sample.frame })
      } catch {
        // Playwright errors may contain a URL, page text or selectors. Expose only the failed stage.
        row.status = 'unverified'
        row.stage ??= 'close'
      }
    }
  } finally {
    for (const browser of browsers.values()) if (browser) await browser.close()
  }
  const status = cases.some(c => c.status === 'failed') ? 'failed'
    : cases.every(c => c.status === 'captured') ? 'captured' : 'unverified'
  const summary = { status, platform: process.platform, cases }
  save(dir, 'summary', summary)
  const system = tokens.length ? summarizeTokens(tokens) : null
  const comparison = patterns.length ? comparePatterns(patterns) : null
  if (system) save(dir, 'system', system)
  if (comparison) save(dir, 'patterns', comparison)
  write(dir, 'index.html', renderStudio(summary, system, patterns, comparison))
  if (status === 'captured' && frames.length === jobs.length)
    save(dir, 'frames', { version: 1, frames })
  return summary
}

function load(path, limit) {
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.nlink !== 1) fail('Expected a regular unlinked JSON file')
  return readManifest(path, limit)
}

async function main([base, file, out, ref, ...rest]) {
  if (base === '--help') return console.log(usage)
  if (!base || !file || !out?.trim() || rest.length) fail(usage)
  const jobs = prepareStudio(base, load(file, 256 * 1024), ref === undefined ? undefined : load(ref, 4 * 1024 * 1024))
  const home = process.env.DESIGN_MASTER_HOME || join(homedir(), '.design-master')
  const env = await inspect(home)
  if (!env.installed) fail('Playwright not installed')
  const pw = createRequire(import.meta.url)(join(env.root, 'node_modules/playwright'))
  const result = await runStudio(pw, jobs, out)
  console.log(JSON.stringify({ status: result.status, cases: result.cases.map(({ id, status, stage }) => ({ id, status, stage })) }))
  process.exitCode = { captured: 0, failed: 1, unverified: 3 }[result.status]
}

const entry = process.argv[1]
if (entry && existsSync(entry) && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.code ? 'Cannot read plan or write output' : error.message)
    process.exitCode = 2
  })
}
