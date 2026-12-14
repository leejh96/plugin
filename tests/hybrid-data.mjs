// A separate flat colour per frame makes direction selection measurable without binary fixtures.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { encodePng } from '../scripts/analysis/png.mjs'

export function makeAtlas(rows = 2) {
  const columns = 4, size = 64, width = columns * size, height = rows * size
  const data = Buffer.alloc(width * height * 4)
  const frames = Array.from({ length: columns * rows }, (_, i) => {
    const x = (i % columns) * size, y = Math.floor(i / columns) * size
    for (let j = y + 8; j < y + 56; j++)
      for (let k = x + 14; k < x + 50; k++)
        data.writeUInt32BE(0x2040c0ff + 0x18000000 * i, 4 * (j * width + k))
    return { x, y, w: size, h: size, angle: i * 360 / (rows * columns) }
  })
  const elevation = 24
  const metadata = {
    columns, rows, size, frames, elevation, height: 2, pivot: { x: 32, y: 56 },
    orthoScale: (size * 2 * Math.cos(elevation * Math.PI / 180)) / 48,
  }
  return { metadata, image: encodePng({ width, height, data }) }
}

export function writeAtlas(folder, { metadata, image }) {
  const json = join(folder, 'input.json'), png = join(folder, 'input.png')
  writeFileSync(json, JSON.stringify(metadata), { flag: 'wx' })
  writeFileSync(png, image, { flag: 'wx' })
  return { json, png }
}
