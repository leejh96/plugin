// Non-interlaced PNG for game captures. No external image libraries or subprocesses.
// Spec: https://www.w3.org/TR/png-3/ sections 9, 10 and 11.
import { deflateSync, inflateSync } from 'node:zlib'

const MAGIC = Buffer.from('89504e470d0a1a0a', 'hex')
const MAX_PIXELS = 4096 * 2160
export const MAX_BYTES = 80 * 1024 * 1024
const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0)
  return n
})

export function crc(bytes) {
  let sum = 0xffffffff
  for (let i = 0; i < bytes.length; i++) sum = crcTable[(sum ^ bytes[i]) & 255] ^ (sum >>> 8)
  return (sum ^ 0xffffffff) >>> 0
}

function verify(condition, message) {
  if (!condition) throw new Error('PNG: ' + message)
}

function checkSize(width, height) {
  verify(
    Number.isInteger(width) &&
      Number.isInteger(height) &&
      width > 0 &&
      height > 0 &&
      width <= 16384 &&
      height <= 16384 &&
      width * height <= MAX_PIXELS,
    'invalid dimensions or > 8,847,360 pixels',
  )
}

function unfilter(data, stride, bpp) {
  for (let row = 0; row < data.length; row += stride + 1) {
    const filter = data[row]
    verify(filter <= 4, 'unknown filter')
    if (!filter) continue
    for (let x = 0; x < stride; x++) {
      const i = row + 1 + x
      const left = x >= bpp ? data[i - bpp] : 0
      const up = row ? data[i - stride - 1] : 0
      if (filter === 1) data[i] += left
      if (filter === 2) data[i] += up
      if (filter === 3) data[i] += (left + up) >>> 1
      if (filter === 4) {
        const corner = row && x >= bpp ? data[i - stride - 1 - bpp] : 0
        const pa = Math.abs(up - corner),
          pb = Math.abs(left - corner)
        const pc = Math.abs(left + up - 2 * corner)
        data[i] += pa <= pb && pa <= pc ? left : pb <= pc ? up : corner
      }
    }
  }
}

export function decodePng(bytes) {
  verify(
    Buffer.isBuffer(bytes) && bytes.length <= MAX_BYTES && bytes.subarray(0, 8).equals(MAGIC),
    'invalid signature or > 80 MiB',
  )
  let header,
    palette,
    key,
    end = false,
    idatEnded = false
  const blocks = []
  for (let i = 8, count = 0; i < bytes.length; count++) {
    verify(i + 12 <= bytes.length && count < 65536, 'invalid chunk count or length')
    const length = bytes.readUInt32BE(i),
      next = i + 12 + length
    verify(next <= bytes.length, 'truncated chunk')
    const tag = bytes.toString('latin1', i + 4, i + 8)
    const payload = bytes.subarray(i + 8, next - 4)
    verify(crc(bytes.subarray(i + 4, next - 4)) === bytes.readUInt32BE(next - 4), 'CRC mismatch')
    verify(header || tag === 'IHDR', 'expected IHDR')
    if (tag !== 'IDAT' && blocks.length) idatEnded = true
    switch (tag) {
      case 'IHDR':
        verify(!header && length === 13, 'bad IHDR')
        header = payload
        break
      case 'PLTE':
        verify(!palette && !blocks.length && length > 0 && length % 3 === 0 && length <= 768, 'bad PLTE')
        palette = payload
        break
      case 'tRNS':
        verify(!key && !blocks.length, 'bad tRNS')
        key = payload
        break
      case 'IDAT':
        verify(!idatEnded, 'nonconsecutive IDAT')
        blocks.push(payload)
        break
      case 'IEND':
        verify(next === bytes.length && length === 0, 'bad IEND')
        end = true
        break
      case 'acTL':
        throw new Error('PNG: export one still frame instead of APNG')
      default:
        verify(/^[a-z][a-zA-Z]{3}$/.test(tag), 'unknown critical chunk')
    }
    i = next
  }
  verify(end && blocks.length, 'missing IDAT or IEND')
  const width = header.readUInt32BE(0),
    height = header.readUInt32BE(4)
  checkSize(width, height)
  const depth = header[8],
    type = header[9],
    components = channels[type]
  verify(
    components && !header[10] && !header[11] && !header[12],
    'unsupported format (export non-interlaced PNG)',
  )
  const validDepths = type === 0 ? [1, 2, 4, 8, 16] : type === 3 ? [1, 2, 4, 8] : [8, 16]
  verify(validDepths.includes(depth), 'bad bit depth')
  if (type === 3) verify(palette && palette.length <= 3 * (1 << depth), 'missing or oversized palette')
  if (key)
    verify(
      (type === 0 && key.length === 2) ||
        (type === 2 && key.length === 6) ||
        (type === 3 && key.length <= palette.length / 3),
      'bad transparency key',
    )
  const bits = components * depth
  const stride = Math.ceil((width * bits) / 8)
  const size = (stride + 1) * height
  const raw = inflateSync(Buffer.concat(blocks), { maxOutputLength: size })
  verify(raw.length === size, 'bad scanline size')
  unfilter(raw, stride, Math.ceil(bits / 8))
  const data = Buffer.allocUnsafe(width * height * 4)
  const sampleSize = depth > 8 ? 2 : 1
  const mask = (1 << depth) - 1
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1) + 1
    if (bits === 32 && type === 6) {
      raw.copy(data, y * stride, row, row + stride)
      continue
    }
    for (let x = 0; x < width; x++) {
      const source = row + Math.floor((x * bits) / 8),
        p = (y * width + x) * 4
      let alpha = 255
      if (type === 0 || type === 3 || type === 4) {
        const sample =
          depth === 16 ? raw.readUInt16BE(source) : (raw[source] >>> (8 - depth - ((x * depth) % 8))) & mask
        if (type === 3) {
          const base = 3 * sample
          verify(base < palette.length, 'palette index out of bounds')
          data[p] = palette[base]
          data[p + 1] = palette[base + 1]
          data[p + 2] = palette[base + 2]
          alpha = key?.[sample] ?? 255
        } else {
          data[p] = data[p + 1] = data[p + 2] = depth === 16 ? sample >>> 8 : (sample * 255) / mask
          if (type === 4) alpha = raw[source + sampleSize]
          if (key && key.readUInt16BE() === sample) alpha = 0
        }
      } else {
        data[p] = raw[source]
        data[p + 1] = raw[source + sampleSize]
        data[p + 2] = raw[source + 2 * sampleSize]
        if (type === 6) alpha = raw[source + 3 * sampleSize]
        if (
          key &&
          [0, 1, 2].every(
            (c) =>
              key.readUInt16BE(2 * c) === (depth === 8 ? raw[source + c] : raw.readUInt16BE(source + 2 * c)),
          )
        )
          alpha = 0
      }
      data[p + 3] = alpha
    }
  }
  return { width, height, data }
}

function chunk(tag, body) {
  const result = Buffer.alloc(12 + body.length)
  result.writeUInt32BE(body.length)
  result.write(tag, 4)
  body.copy(result, 8)
  result.writeUInt32BE(crc(result.subarray(4, -4)), result.length - 4)
  return result
}

export function encodePng({ width, height, data }) {
  checkSize(width, height)
  verify(Buffer.isBuffer(data) && data.length === width * height * 4, 'expected RGBA8 buffer')
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const stride = width * 4
  const pixels = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) data.copy(pixels, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  return Buffer.concat([
    MAGIC,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
