// Local coordinates in metres, with Y up. Bake flat face colours into one static triangle buffer.
function buildObservatory() {
  const data = []
  const tau = 2 * Math.PI
  const white = 'e7f6f9',
    navy = '254761',
    ocean = '23698a',
    coral = 'ff8238',
    mint = '6af5f5'
  function face(points, color, brightness = 1, light = 0) {
    const rgb = [0, 2, 4].map((i) => (parseInt(color.slice(i, i + 2), 16) * brightness) / 255)
    for (let i = 2; i < points.length; i++)
      for (const p of [points[0], points[i - 1], points[i]]) data.push(...p, ...rgb, light)
  }
  function box(x, y, z, w, h, d, color, light = 0) {
    const ring = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([a, b]) => [x + (a * w) / 2, y, z + (b * d) / 2])
    const top = ring.map(([a, b, c]) => [a, b + h, c])
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      face([ring[i], ring[j], top[j], top[i]], color, [0.67, 0.75, 0.92, 0.8][i], light)
    }
    face(top, color, 1.04, light)
  }
  function drum(x, y, z, r1, r2, h, n, col, light = 0, stretch = 1) {
    const ring = (r, dy) =>
      Array.from({ length: n }, (_, i) => [
        x + r * Math.sin((tau * (i - 0.5)) / n),
        y + dy,
        z + r * stretch * Math.cos((tau * (i - 0.5)) / n),
      ])
    const low = ring(r1, 0),
      high = ring(r2, h)
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      face([low[i], low[j], high[j], high[i]], col, 0.81 + 0.17 * Math.cos((tau * i) / n + 0.55), light)
    }
    if (r2 > 0) face(high, col, 1.03, light)
  }
  // The edges of the floe are tapered. Thin discs on the ground mark ice seams and foundations.
  drum(0, -0.86, 0, 4.65, 5.14, 0.42, 16, '287eab')
  drum(0, -0.44, 0, 5.14, 5.32, 0.31, 16, '61c6dd')
  drum(0, -0.13, 0, 5.32, 5.29, 0.13, 16, 'c5e3f0')
  for (let i = 0; i < 24; i++) {
    const a = i * 2.4,
      r = 3.12 + (1.5 * (i % 4)) / 3
    drum(
      r * Math.sin(a),
      0.002 + i * 0.0001,
      r * Math.cos(a),
      0.35,
      0.35,
      0,
      6,
      i % 2 ? 'aed6e9' : 'd6eef6',
      0,
      0.49,
    )
  }
  // The route is a half-ellipse around the measuring instrument.
  for (let i = 0; i <= 20; i++) {
    const t = (i * Math.PI) / 20
    drum(-2.55 * Math.sin(t), 0.009, 1.9 * Math.cos(t), 0.069, 0.069, 0, 8, '60a4ba')
  }
  // Main cylindrical signal relay, antenna and luminous band.
  const stack = (y, r1, r2, h, color, light = 0) => drum(0, y, 0, r1, r2, h, 12, color, light)
  stack(0.012, 1.42, 1.42, 0.01, '94bed3')
  stack(0.022, 1.24, 1.16, 0.17, navy)
  stack(0.192, 1.13, 1.01, 0.36, white)
  stack(0.552, 1.02, 1.02, 0.08, coral)
  stack(0.632, 0.94, 0.94, 0.21, navy)
  stack(0.842, 0.88, 0.88, 0.43, ocean)
  stack(1.272, 0.88, 0.88, 0.09, mint, 1)
  stack(1.362, 0.96, 0.96, 0.13, navy)
  stack(1.492, 1.06, 0.92, 0.18, white)
  stack(1.672, 0.92, 0.61, 0.17, coral)
  stack(1.842, 0.47, 0.42, 0.11, navy)
  stack(1.952, 0.27, 0.27, 0.27, 'ffd689', 1)
  stack(2.222, 0.34, 0.27, 0.11, navy)
  for (let i = 0; i < 6; i++) {
    const a = (i * tau) / 6
    drum(0.99 * Math.sin(a), 0.24, 0.99 * Math.cos(a), 0.12, 0.1, 1.24, 6, navy)
  }
  // A raised outpost behind the path with a segmented cupola.
  const x = -2.38,
    z = -3.03
  drum(x, 0.01, z, 1.38, 1.38, 0.008, 12, 'a1c4db', 0, 0.79)
  box(x, 0.02, z, 2.16, 0.3, 1.49, navy)
  box(x, 0.32, z, 2.35, 1.18, 1.62, white)
  box(x, 0.45, z, 2.4, 0.14, 1.66, coral)
  box(x, 1.48, z, 2.54, 0.19, 1.8, navy)
  box(x, 1.67, z, 2.58, 0.1, 1.84, white)
  for (let side of [-1, 1]) {
    for (let d of [-0.5, 0, 0.5]) {
      box(x + d, 0.82, z + side * 0.82, 0.43, 0.46, 0.08, ocean)
      box(x + d, 1.14, z + side * 0.87, 0.33, 0.065, 0.02, mint, 1)
    }
    box(x + side * 1.19, 0.59, z, 0.1, 0.8, 0.84, navy)
    box(x + side * 1.25, 1.06, z, 0.05, 0.16, 0.58, 'ffdb9c', 1)
  }
  drum(x, 1.77, z, 0.95, 0.94, 0.12, 12, '3a7398')
  drum(x, 1.89, z, 0.94, 0.78, 0.32, 12, '64baca')
  drum(x, 2.21, z, 0.78, 0.42, 0.22, 12, '8bd4e2')
  drum(x, 2.43, z, 0.42, 0.26, 0.08, 12, white)
  drum(x - 0.98, 1.77, z, 0.06, 0.04, 0.82, 6, navy)
  drum(x - 0.98, 2.59, z, 0.095, 0.085, 0.14, 8, coral, 1)
  // Snow-covered pines and angular crystal clusters.
  for (const [px, pz, h] of [
    [2.86, -2.25, 2.28],
    [3.8, -1.18, 1.68],
    [1.64, -3.83, 1.36],
    [-3.76, 1.6, 1.48],
    [-3.39, 2.56, 1.03],
  ]) {
    drum(px, 0.008, pz, h * 0.39, h * 0.39, 0, 8, '94bdcd')
    drum(px, 0.01, pz, 0.11, 0.09, h * 0.4, 6, navy)
    for (let i = 0; i < 3; i++) {
      const r = h * (0.33 - 0.058 * i),
        y = h * (0.17 + 0.21 * i)
      drum(px, y, pz, r, 0, h * 0.45, 7, '246279')
      drum(px, y + h * 0.095, pz, r * 0.84, 0, h * 0.38, 7, white)
    }
  }
  for (const [cx, cz, s] of [
    [3.54, 1.96, 1.15],
    [-0.95, -4.45, 0.92],
    [-4.4, 0.25, 0.83],
    [1.19, 4.43, 0.49],
  ]) {
    for (let i = 0; i < 3; i++) {
      const px = cx + (i - 1) * 0.32,
        pz = cz + Math.sin(i * 4) * 0.25,
        h = s * [0.72, 1.32, 0.48][i]
      drum(px, 0, pz, 0.27, 0.21, h * 0.72, 5, '4bc3d6')
      drum(px, h * 0.72, pz, 0.21, 0, h * 0.28, 5, '9ef3ed')
    }
  }
  return new Float32Array(data)
}
