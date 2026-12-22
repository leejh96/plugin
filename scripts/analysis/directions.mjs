import { randomInt } from 'node:crypto'
import { existsSync, mkdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { readManifest } from './manifest.mjs'
import { readPng } from './compare.mjs'
import { encodePng } from './png.mjs'

const usage = 'node scripts/analysis/directions.mjs MANIFEST.json --out NEW_DIR'
const labels = 'ABCD'

function readCases(manifest) {
  const list = readManifest(manifest, 65536)
  if (!list?.cases || typeof list.cases !== 'object' || Array.isArray(list.cases) || Object.keys(list).length !== 1)
    throw Error('Expected an object with only cases')
  const rows = Object.entries(list.cases)
  if (!rows.length || rows.length > 12) throw Error('Expected 1–12 cases')
  const count = rows[0][1]?.length
  const names = new Set()
  for (const [name, files] of rows) {
    if (!/^[a-z][a-z0-9_-]{0,31}$/i.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name))
      throw Error('Expected safe case names, e.g. wide or small')
    if (!Array.isArray(files) || files.length !== count || count < 2 || count > 4)
      throw Error('Expected the same 2–4 candidates in each case')
    for (const suffix of ['', '-gray', ...files.map((_, i) => '-' + labels[i])]) {
      const key = (name + suffix).toLowerCase()
      if (names.has(key)) throw Error('Conflicting output name: ' + key)
      names.add(key)
    }
  }

  const root = realpathSync(dirname(manifest))
  let remaining = 36000000
  return rows.map(([name, files]) => {
    const images = files.map((file) => {
      if (typeof file !== 'string' || /^[\\/]|:|\0/.test(file) || file.split(/[\\/]/).includes('..'))
        throw Error('Expected a relative PNG path inside the manifest folder')
      const path = realpathSync(resolve(root, file))
      const rel = relative(root, path)
      if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep) || !statSync(path).isFile())
        throw Error('Expected a PNG file inside the manifest folder')
      const image = readPng(path)
      remaining -= image.width * image.height
      if (remaining < 0) throw Error('More than 36 million pixels across cases')
      // Invisible RGB must not leak identifying marks or count as a new candidate.
      for (let i = 0; i < image.data.length; i += 4)
        if (!image.data[i + 3]) image.data[i] = image.data[i + 1] = image.data[i + 2] = 0
      return image
    })
    if (images.some(({ width, height }) => width !== images[0].width || height !== images[0].height))
      throw Error('Expected matching dimensions within ' + name)
    return { name, files, images }
  })
}

// Box-average onto the same neutral ground, including edges of translucent sprites.
function sheet(images, gray) {
  const { width: w, height: h } = images[0]
  const scale = Math.min(1, (gray ? 180 : 520) / w, (gray ? 210 : 620) / h)
  const tile = Math.max(1, Math.round(w * scale))
  const height = Math.max(1, Math.round(h * scale))
  const width = (tile + 12) * images.length - 12
  const data = Buffer.alloc(width * height * 4, Buffer.from([128, 128, 128, 255]))
  images.forEach(({ data: src }, slot) => {
    for (let y = 0; y < height; y++) {
      const top = Math.floor(y * h / height)
      const bottom = Math.floor((y + 1) * h / height)
      for (let x = 0; x < tile; x++) {
        const left = Math.floor(x * w / tile)
        const right = Math.floor((x + 1) * w / tile)
        let r = 0, g = 0, b = 0
        for (let sy = top; sy < bottom; sy++) {
          for (let sx = left; sx < right; sx++) {
            const i = (sy * w + sx) * 4
            const alpha = src[i + 3]
            const matte = (255 - alpha) * 128
            r += src[i] * alpha + matte
            g += src[i + 1] * alpha + matte
            b += src[i + 2] * alpha + matte
          }
        }
        if (gray) r = g = b = 0.2126 * r + 0.7152 * g + 0.0722 * b
        const divisor = 255 * (right - left) * (bottom - top)
        const p = (y * width + slot * (tile + 12) + x) * 4
        data[p] = Math.round(r / divisor)
        data[p + 1] = Math.round(g / divisor)
        data[p + 2] = Math.round(b / divisor)
      }
    }
  })
  return encodePng({ width, height, data })
}

export function writeDirections(manifest, outDir) {
  if (!manifest?.trim() || !outDir?.trim()) throw Error(usage)
  const rows = readCases(resolve(manifest))
  const order = rows[0].files.map((_, i) => i)
  for (let i = order.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  const slots = {}
  const duplicates = []
  order.forEach((inputIndex, i) => {
    const files = Object.fromEntries(rows.map((row) => [row.name, row.files[inputIndex]]))
    slots[labels[i]] = { inputIndex, files }
    for (let j = 0; j < i; j++) {
      const matches = rows.filter(({ images }) => images[inputIndex].data.equals(images[order[j]].data))
      if (matches.length === rows.length) throw Error('Duplicate candidates across all cases')
      if (matches.length) duplicates.push({ pair: labels[j] + labels[i], cases: matches.map((row) => row.name) })
    }
  })

  const out = resolve(outDir)
  const folder = join(out, 'public')
  mkdirSync(dirname(out), { recursive: true })
  mkdirSync(out)
  mkdirSync(folder)
  const mapping = join(out, 'mapping.json')
  writeFileSync(mapping, JSON.stringify({ slots }, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  const save = (name, png) => writeFileSync(join(folder, name + '.png'), png, { flag: 'wx' })
  for (const { name, images } of rows) {
    const sorted = order.map((i) => images[i])
    sorted.forEach((image, i) => save(name + '-' + labels[i], encodePng(image)))
    save(name, sheet(sorted, false))
    save(name + '-gray', sheet(sorted, true))
  }
  return { public: folder, mapping, duplicates }
}

const entry = process.argv[1]
if (entry && existsSync(entry) && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { out: { type: 'string' }, help: { type: 'boolean' } },
    })
    if (values.help) console.log(usage)
    else {
      if (positionals.length !== 1) throw Error(usage)
      console.log(JSON.stringify(writeDirections(positionals[0], values.out)))
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
