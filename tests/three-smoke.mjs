import { readFile, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { tmpdir, homedir } from 'node:os'
import assert from 'node:assert/strict'
import { launch } from '../integrations/playwright/index.mjs'
import { capture, plan } from '../scripts/capture.mjs'

if (!process.argv[2]) throw Error('Pass a trusted three package directory, e.g. ../game/node_modules/three')
const three = resolve(process.argv[2])
const dir = await mkdtemp(join(resolve(process.argv[3] || tmpdir()), 'dm-three-'))
const examples = fileURLToPath(new URL('../examples/', import.meta.url))
const recipe = await launch(process.env.DESIGN_MASTER_HOME || join(homedir(), '.design-master'))
const files = new Map()
for (const name of [
  'build/three.module.js',
  'build/three.core.js',
  'examples/jsm/loaders/GLTFLoader.js',
  'examples/jsm/utils/BufferGeometryUtils.js',
  'examples/jsm/utils/SkeletonUtils.js',
]) {
  files.set('/' + name, ['text/javascript', await readFile(join(three, name))])
}
for (const id of ['station', 'ranger']) {
  files.set('/' + id + '.glb', ['model/gltf-binary', await readFile(join(examples, id, 'asset.glb'))])
  for (const shot of ['front', 'back', 'side', 'three-quarter']) {
    const file = id + '/' + shot + '.png'
    files.set('/' + file, ['image/png', await readFile(join(examples, file))])
  }
}
files.set('/', ['text/html; charset=utf-8', await readFile(join(examples, 'index.html'))])
files.set('/three', [
  'text/html; charset=utf-8',
  `
<body style="background:#182b3e;color:white;margin:0"><output style="position:absolute;padding:20px;font:16px monospace"></output>
<script type="importmap">{"imports":{"three":"/build/three.module.js"}}</script>
<script type="module">
import * as T from 'three'
import {GLTFLoader} from '/examples/jsm/loaders/GLTFLoader.js'
const renderer=new T.WebGLRenderer({antialias:true})
renderer.setSize(innerWidth,innerHeight)
document.body.appendChild(renderer.domElement)
const scene=new T.Scene()
scene.background=new T.Color(0x273d54)
const camera=new T.PerspectiveCamera(38,innerWidth/innerHeight,.1,100)
camera.position.set(0,1.6,8)
camera.lookAt(0,0,0)
scene.add(new T.HemisphereLight(0xeaf7ff,0xc2dafa,1.55))
const sun=new T.DirectionalLight(0xfff1db,2.4)
sun.position.set(3,5,4)
scene.add(sun)
for(const name of ['station','ranger']){
  const asset=await new GLTFLoader().loadAsync('/'+name+'.glb')
  const obj=asset.scene,box=new T.Box3().setFromObject(obj)
  const scale=3.9/box.getSize(new T.Vector3()).length()
  obj.position.copy(box.getCenter(new T.Vector3())).multiplyScalar(-scale)
  obj.scale.setScalar(scale)
  const g=new T.Group()
  g.add(obj)
  g.position.x=name==='station'?-1.9:1.8
  g.rotation.y=-.48
  scene.add(g)
}
renderer.render(scene,camera)
const {triangles,calls}=renderer.info.render
document.querySelector('output').textContent='three r'+T.REVISION+' | '+triangles+' triangles | '+calls+' calls'
</script>`,
])
const server = createServer((req, res) => {
  if (req.url === '/favicon.ico') return res.writeHead(204).end()
  const entry = files.get(req.url)
  if (!entry) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': entry[0] }).end(entry[1])
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const url = 'http://127.0.0.1:' + server.address().port
  console.log(dir)
  const r = await capture(
    recipe,
    plan(url + '/three', '1366x768', [{ expect: '30006 triangles' }]),
    join(dir, 'three'),
  )
  assert.match(r.errors, /Errors: 0\b/)
  assert.equal(r.images[0].metrics.canvases.length, 1)
  const gallery = await capture(
    recipe,
    plan(url, '1366x768', [{ shot: 'before' }, { select: 'button[data-angle=side]' }, { wait: 1 }]),
    join(dir, 'gallery'),
  )
  assert.match(gallery.errors, /Errors: 0\b/)
  // The concept board link precedes the four controls in the focus order.
  assert.deepEqual(gallery.images[0].metrics.pressed, [1])
  assert.deepEqual(gallery.images[1].metrics.pressed, [3])
  assert.notDeepEqual(
    await readFile(join(dir, 'gallery', 'before.png')),
    await readFile(join(dir, 'gallery', 'final.png')),
  )
  console.log('GLB pair, triangle count and gallery OK')
} finally {
  server.close()
}
