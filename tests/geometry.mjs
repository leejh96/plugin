// Two scaled unit cubes sharing one indexed mesh layout. The dark mark is on +Z (front).
export function testGeometry() {
  const positions = new Float32Array([
    -1,-1,-1,  1,-1,-1,  1,1,-1,  -1,1,-1,
    -1,-1, 1,  1,-1, 1,  1,1, 1,  -1,1, 1,
  ])
  const indices = new Uint16Array([
    0,2,1, 0,3,2,  4,5,6, 4,6,7,
    0,4,7, 0,7,3,  1,2,6, 1,6,5,
    0,1,5, 0,5,4,  3,7,6, 3,6,2,
  ])
  const data = Buffer.concat([Buffer.from(positions.buffer), Buffer.from(indices.buffer)])
  const gltf = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 1] }],
    nodes: [
      { mesh: 0, translation: [0, 1, 0], scale: [0.35, 1, 0.18] },
      { mesh: 1, translation: [0, 1.4, 0.32], scale: [0.2, 0.18, 0.16] },
    ],
    meshes: [0, 1].map(material => ({ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material }] })),
    materials: [0.8, 0.002].map(v => ({
      pbrMetallicRoughness: { baseColorFactor: [v, v, v, 1], metallicFactor: 0 },
    })),
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-1,-1,-1], max: [1,1,1] },
      { bufferView: 1, componentType: 5123, count: indices.length, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteLength: positions.byteLength },
      { buffer: 0, byteOffset: positions.byteLength, byteLength: indices.byteLength },
    ],
    buffers: [{ byteLength: data.length }],
  }
  const json = JSON.stringify(gltf)
  const text = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4))
  const words = (...values) => Buffer.from(new Uint32Array(values).buffer)
  return Buffer.concat([
    Buffer.from('glTF'), words(2, 28 + text.length + data.length, text.length), Buffer.from('JSON'),
    text, words(data.length), Buffer.from('BIN\0'), data,
  ])
}
