export function parseColor(text) {
  if (!/^#?[a-f0-9]{6}$/i.test(text)) throw new Error('Expected 6-digit sRGB hex')
  return [...Buffer.from(text.replace('#', ''), 'hex')]
}

// https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html
function luminance(rgb) {
  const [r, g, b] = rgb.map((value) => {
    const c = value / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(first, second) {
  const a = luminance(parseColor(first)),
    b = luminance(parseColor(second))
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

// Group colors by the upper four bits of each sRGB component, then average each bucket.
// Transparent margins must not determine a character's dominant color.
function describe({ width, height, data }, alpha) {
  const counts = new Uint32Array(4096)
  const sums = new Uint32Array(4096 * 3)
  let total = 0
  const spans = new Uint32Array(height)
  let top = height,
    bottom = -1,
    left = width,
    right = -1
  for (let y = 0; y < height; y++) {
    let min = width,
      max = -1
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x)
      if (data[i + 3] < alpha) continue
      min = Math.min(min, x)
      max = x
      const key = ((data[i] >>> 4) << 8) | (data[i + 1] & 240) | (data[i + 2] >>> 4)
      counts[key]++
      total++
      for (let c = 0; c < 3; c++) sums[key * 3 + c] += data[i + c]
    }
    if (max >= 0) {
      top = Math.min(top, y)
      bottom = y
      left = Math.min(left, min)
      right = Math.max(right, max)
      spans[y] = max - min + 1
    }
  }
  const palette = [...counts.keys()]
    .filter((i) => counts[i])
    .sort((a, b) => counts[b] - counts[a])
    .slice(0, 6)
    .map((i) => ({
      color: '#' + Buffer.from([0, 1, 2].map((c) => Math.round(sums[3 * i + c] / counts[i]))).toString('hex'),
      share: counts[i] / total,
    }))
  const mask = !total ? 'empty' : total === width * height ? 'solid' : 'partial'
  const result = { width, height, palette, mask, visiblePixels: total }
  if (mask !== 'partial') return result
  const h = bottom - top + 1
  result.bounds = { x: left, y: top, width: right - left + 1, height: h }
  result.widthBandsPx = Array.from({ length: 10 }, (_, index) => {
    const start = top + Math.floor((index * h) / 10)
    const end = top + Math.floor(((index + 1) * h) / 10)
    return start === end ? null : spans.subarray(start, end).reduce((sum, v) => sum + v, 0) / (end - start)
  })
  return result
}

function validateCompareOptions({ threshold, alpha, matte }) {
  for (const [key, n, min] of [
    ['threshold', threshold, 0],
    ['alpha', alpha, 1],
  ]) {
    if (!Number.isInteger(n) || n < min || n > 255)
      throw new Error(key + ' must be an integer ' + min + '..255')
  }
  return parseColor(matte)
}

function validateRegion(region, width, height) {
  if (region === undefined) return null
  if (!Array.isArray(region) || region.length !== 4 || !region.every(Number.isSafeInteger))
    throw new Error('Use --region x,y,width,height')
  const [x, y, w, h] = region
  if (x < 0 || y < 0 || w < 1 || h < 1 || x + w > width || y + h > height)
    throw new Error('--region must fit inside the reference image')
  return { x, y, width: w, height: h }
}

function scanDifference(before, after, { threshold, alpha, rgb, box, withDiff }) {
  const { width, height, data: a } = before
  const b = after.data
  const data = withDiff ? Buffer.allocUnsafe(a.length) : null
  let inside = 0,
    firstOutside = null
  let changed = 0,
    error = 0,
    visibleA = 0,
    visibleB = 0,
    intersection = 0,
    union = 0
  for (let i = 0; i < a.length; i += 4) {
    const opacityA = a[i + 3],
      opacityB = b[i + 3]
    const visA = opacityA >= alpha
    const visB = opacityB >= alpha
    if (visA) visibleA++
    if (visB) visibleB++
    if (visA && visB) intersection++
    if (visA || visB) union++
    let maxDelta = 0
    for (let c = 0; c < 3; c++) {
      const x = Math.round((a[i + c] * opacityA + rgb[c] * (255 - opacityA)) / 255)
      const y = Math.round((b[i + c] * opacityB + rgb[c] * (255 - opacityB)) / 255)
      const delta = Math.abs(x - y)
      error += delta
      maxDelta = Math.max(delta, maxDelta)
    }
    const hot = maxDelta > threshold
    if (hot) {
      changed++
      if (box) {
        const x = (i / 4) % width,
          y = Math.floor(i / 4 / width)
        if (x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height) inside++
        else firstOutside ??= { x, y }
      }
    }
    if (data) {
      data[i] = hot ? 255 : 21
      data[i + 1] = hot ? 116 : 28
      data[i + 2] = hot ? 59 : 41
      data[i + 3] = 255
    }
  }
  const totalPixels = width * height
  const comparableMask = visibleA > 0 && visibleA < totalPixels && visibleB > 0 && visibleB < totalPixels
  const difference = {
    changedPixels: changed,
    changedRatio: changed / totalPixels,
    meanAbsoluteChannelDelta: error / (3 * totalPixels),
  }
  if (box) difference.region = { inside, outside: changed - inside, firstOutside }
  const silhouetteIoU = comparableMask ? intersection / union : null
  return { difference, silhouetteIoU, diff: data ? { width, height, data } : null }
}

export function compareMetrics(before, after, { threshold = 12, alpha = 128, matte = '20242b', region } = {}) {
  const rgb = validateCompareOptions({ threshold, alpha, matte })
  const box = validateRegion(region, before.width, before.height)
  if (before.width !== after.width || before.height !== after.height) {
    return { difference: null, silhouetteIoU: null }
  }
  const { difference, silhouetteIoU } = scanDifference(before, after, {
    threshold,
    alpha,
    rgb,
    box,
    withDiff: false,
  })
  return { difference, silhouetteIoU }
}

export function compare(before, after, { threshold = 12, alpha = 128, matte = '20242b', pair, region } = {}) {
  const rgb = validateCompareOptions({ threshold, alpha, matte })
  const metrics = {
    options: { threshold, alpha, matte: '#' + Buffer.from(rgb).toString('hex') },
    before: describe(before, alpha),
    after: describe(after, alpha),
    difference: null,
    silhouetteIoU: null,
    warnings: [],
  }
  if (pair) {
    if (pair.length !== 2) throw new Error('Use --contrast RRGGBB,RRGGBB')
    metrics.contrast = { colors: pair, ratio: contrast(...pair) }
  }
  const { width, height } = before
  const box = validateRegion(region, width, height)
  if (box) metrics.options.region = box
  const comparableMask = metrics.before.mask === 'partial' && metrics.after.mask === 'partial'
  if (!comparableMask)
    metrics.warnings.push(
      '한쪽 이상의 알파 마스크가 비었거나 화면 전체를 채웁니다. 실루엣 겹침을 계산하지 않았습니다.',
    )
  if (width !== after.width || height !== after.height) {
    metrics.warnings.push('해상도가 다릅니다. 강제 확대 없이 개별 통계만 표시합니다.')
    return { metrics, diff: null }
  }
  const { difference, silhouetteIoU, diff } = scanDifference(before, after, {
    threshold,
    alpha,
    rgb,
    box,
    withDiff: true,
  })
  metrics.difference = difference
  metrics.silhouetteIoU = silhouetteIoU
  return { metrics, diff }
}
