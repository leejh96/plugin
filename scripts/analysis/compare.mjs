import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { decodePng, encodePng, MAX_BYTES } from './png.mjs'
import { compare } from './metrics.mjs'
import { renderReport } from './report.mjs'
export { compare, readPng }

const usage =
  'node compare.mjs before.png after.png --out NEW_DIR [--threshold 12] [--alpha 128] [--matte 20242b] [--contrast ffffff,20242b] [--region x,y,width,height]'

function readPng(path) {
  const fd = openSync(path, 'r')
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('Expected PNG file up to 80 MiB')
    const bytes = Buffer.allocUnsafe(stat.size)
    let offset = 0
    while (offset < bytes.length) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, offset)
      if (!n) throw new Error('PNG truncated during read')
      offset += n
    }
    return decodePng(bytes)
  } catch (error) {
    throw new Error(basename(path) + ' — ' + error.message)
  } finally {
    closeSync(fd)
  }
}

function main() {
  const str = { type: 'string' }
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: str, threshold: str, alpha: str, matte: str, contrast: str, region: str, help: { type: 'boolean' } },
  })
  if (values.help) return console.log(usage)
  if (!values.out || positionals.length !== 2) throw new Error(usage)
  if (values.region != null && !/^\d+(,\d+){3}$/.test(values.region))
    throw new Error('Use --region x,y,width,height')
  const out = resolve(values.out)
  const [before, after] = positionals.map(readPng)
  const { metrics, diff } = compare(before, after, {
    threshold: Number(values.threshold ?? 12),
    alpha: Number(values.alpha ?? 128),
    matte: values.matte,
    pair: values.contrast?.split(','),
    region: values.region?.split(',').map(Number),
  })
  metrics.before.file = basename(positionals[0])
  metrics.after.file = basename(positionals[1])
  // Re-encode to avoid embedding private PNG metadata in a shareable report.
  const images = [encodePng(before), encodePng(after)]
  if (diff) images.push(encodePng(diff))
  mkdirSync(dirname(out), { recursive: true })
  mkdirSync(out) // Existing folders and links must never be overwritten.
  const write = (name, data) => writeFileSync(join(out, name), data, { flag: 'wx' })
  write('metrics.json', JSON.stringify(metrics, null, 2) + '\n')
  if (diff) write('diff.png', images[2])
  write('report.html', renderReport(metrics, images))
  console.log(
    JSON.stringify({
      report: join(out, 'report.html'),
      difference: metrics.difference,
      silhouetteIoU: metrics.silhouetteIoU,
      warnings: metrics.warnings,
    }),
  )
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  try {
    main()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
