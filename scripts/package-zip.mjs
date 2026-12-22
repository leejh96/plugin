// Small release archives only. ZIP STORE with a fixed DOS date and no host metadata.
// https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT sections 4.3.7–4.3.16
import { crc } from './analysis/png.mjs'

export function zip(files) {
  const records = [], index = []
  let offset = 0, size = 0
  for (const name of [...files.keys()].sort()) {
    const path = Buffer.from(name)
    const bytes = files.get(name)
    if (path.length > 65535 || offset + bytes.length > 64 * 1024 * 1024 || files.size >= 65535)
      throw Error('Plugin exceeds small ZIP limits')

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x800, 6) // UTF-8 filenames
    local.writeUInt16LE(33, 12) // 1980-01-01
    local.writeUInt32LE(crc(bytes), 14)
    local.writeUInt32LE(bytes.length, 18)
    local.writeUInt32LE(bytes.length, 22)
    local.writeUInt16LE(path.length, 26)
    records.push(local, path, bytes)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50)
    central.writeUInt16LE(20, 4)
    local.copy(central, 6, 4)
    central.writeUInt32LE(offset, 42)
    index.push(central, path)
    size += central.length + path.length
    offset += local.length + path.length + bytes.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(files.size, 8)
  end.writeUInt16LE(files.size, 10)
  end.writeUInt32LE(size, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...records, ...index, end])
}
