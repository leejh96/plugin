// Real background Blender integration, including round-trip, non-clobber and negative cases.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodePng } from '../analysis/png.mjs'

const [bin, output] = process.argv.slice(2)
if (!bin || !output) throw new Error('Usage: node scripts/blender/smoke.mjs <blender> <new-dir>')
const root = fileURLToPath(new URL('../../', import.meta.url))
const path = (...p) => join(resolve(output), ...p)
const common = ['--background', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1']
const source = path('geometry.blend')
const model = path('review', 'asset.glb')
const review = ['--python', 'scripts/blender/review.py', '--']

function run(args, expectedError) {
  const result = spawnSync(bin, [...common, ...args], {
    cwd: root,
    windowsHide: true,
    timeout: 180000,
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  })
  if (result.error) throw result.error
  const logs = result.stdout + result.stderr
  if (expectedError) {
    assert.ok(result.status > 0, logs)
    assert.match(logs, expectedError)
  } else {
    assert.equal(result.status, 0, logs)
  }
}
const report = (name) => JSON.parse(readFileSync(path(name, 'report.json'), 'utf8'))
const hash = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')

mkdirSync(path())
run([
  '--python-expr',
  `
import bpy
bpy.ops.wm.read_factory_settings(use_empty=True)
for center, size, color in [
    ((0, 0, 0), 2, (.6, .6, .6, 1)),
    ((.4, -1, .3), .5, (.8, .1, .1, 1)),
]:
    bpy.ops.mesh.primitive_cube_add(size=size, location=center)
    mat = bpy.data.materials.new('Surface')
    mat.diffuse_color = color
    bpy.context.object.data.materials.append(mat)
bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(source)})
`,
])
const original = hash(source)

const render = [
  ...review,
  '--input',
  source,
  '--out',
  path('review'),
  '--size',
  '256',
  '--max-triangles',
  '30000',
  '--max-texture',
  '1024',
  '--export-glb',
]
run(render)
const result = report('review')
assert.equal(result.passed, true)
assert.equal(result.source.triangles, 24)
assert.equal(result.source.materials.length, 2)
assert.equal(result.source.triangles, result.reimport.triangles)
assert.equal(result.source.materials.length, result.reimport.materials.length)
assert.equal(readFileSync(model).toString('ascii', 0, 4), 'glTF')
assert.equal(result.views.length, 4)
const views = new Set()
for (const file of result.views) {
  const image = path('review', file)
  const png = readFileSync(image)
  assert.equal(png.toString('ascii', 1, 4), 'PNG')
  assert.equal(png.readUInt32BE(16), 256)
  assert.equal(png.readUInt32BE(20), 256)
  views.add(hash(image))
}
assert.equal(views.size, 4)
assert.ok(!('detail' in result))
const exported = hash(model)
run(render, /output directory must not exist/)
assert.equal(hash(model), exported)
assert.equal(hash(source), original)

run([
  ...review,
  '--input',
  model,
  '--out',
  path('exact'),
  '--no-render',
  '--max-triangles',
  String(result.reimport.triangles),
])
assert.equal(report('exact').passed, true)
assert.deepEqual(readdirSync(path('exact')), ['report.json'])
run(
  [
    ...review,
    '--input',
    model,
    '--out',
    path('over'),
    '--no-render',
    '--max-triangles',
    String(result.reimport.triangles - 1),
  ],
  /triangles .+ >/,
)
assert.equal(report('over').passed, false)
assert.equal(hash(model), exported)

// A floating mark can be hidden for diagnosis without changing the model,
// the full views or the GLB used by the round trip.
const layered = path('layered.blend')
run([
  '--python-expr',
  `
import bpy
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_uv_sphere_add()
obj = bpy.context.object
mat = bpy.data.materials.new("Coral")
mat.diffuse_color = (0.9, 0.15, 0.05, 1)
mat.use_nodes = True
next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color'].default_value = mat.diffuse_color
obj.data.materials.append(mat)
bpy.ops.mesh.primitive_cube_add(size=.32, location=(.25, -1.01, 0))
bpy.context.object.name = "Mark"
bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(layered)})
`,
])
const initial = hash(layered)
const focus = [...review, '--input', layered, '--size', '128']
const framing = ['--detail', '0', '-0.6', '0', '1.75']
run([...focus, ...framing, '--out', path('focus'), '--detail-hide', 'Mark', '--export-glb'])
const evidence = report('focus')
assert.equal(evidence.passed, true)
assert.equal(evidence.views.length, 4)
assert.equal(evidence.detail.visual_review, 'required')
assert.deepEqual(evidence.detail.hidden_for_isolated_and_clay, ['Mark'])
assert.ok(evidence.reimport.parts.some((p) => p.name === 'Mark'))
assert.equal(evidence.detail.width, 1.75)
assert.deepEqual(evidence.detail.shots.map((s) => s.azimuth), [0, -40, 40, -80, 80, 0, 0])
const shots = evidence.detail.shots.map(({ file }) => decodePng(readFileSync(path('focus', file))))
for (const shot of shots) assert.equal(shot.width, 128)
const pixel = (index) => {
  const start = 4 * (64 * 128 + 82) // center of Mark at x = 0.25
  return shots[index].data.subarray(start, start + 3)
}
const redness = (rgb) => rgb[0] - rgb[1]
assert.ok(redness(pixel(5)) > redness(pixel(0)) + 35, 'isolated shot should reveal coral behind Mark')
assert.ok(redness(pixel(5)) > redness(pixel(6)) + 35, 'clay should override coral')
assert.notDeepEqual(shots[1].data, shots[2].data)
run([...focus, '--out', path('no-render'), ...framing, '--no-render'], /requires rendering/)
run([...focus, '--out', path('width'), '--detail', '0', '0', '0', '0'], /positive width/)
run([...focus, '--out', path('nan'), '--detail', 'nan', '0', '0', '1'], /finite coordinates/)
run([...focus, '--out', path('outside'), '--detail', '0', '0', '99', '1'], /outside model bounds/)
run([...focus, '--out', path('unknown'), ...framing, '--detail-hide', 'Bad'], /Not a visible mesh/)
run([...focus, '--out', path('missing'), '--detail-hide', 'Mark'], /requires --detail/)
run([...focus, '--out', path('empty'), '--detail', '.94', '0', '.94', '.03'], /Empty detail view/)
assert.equal(report('empty').passed, false)
assert.equal(hash(layered), initial)

// Four closed bars surround a gap. At frame 2 a backing hides it even though
// all the bars' edges are paired. An isolated scan must still see the hole.
const gapModel = path('gap.blend')
run([
  '--python-expr',
  `
import bpy
bpy.ops.wm.read_factory_settings(use_empty=True)
def box(x,y,z,w,h):
    bpy.ops.mesh.primitive_cube_add(location=(x,y,z))
    bpy.context.object.scale = (w, .05, h)
for side in (-1,1):
    box(side*.75,0,0,.625,1.25)
    box(0,0,side*.75,.13,.625)
box(3,-.4,0,.5,.5)
cover = bpy.context.object
cover.name = 'Backing'
cover.keyframe_insert(data_path='location', frame=1)
cover.location.x = 0
cover.keyframe_insert(data_path='location', frame=2)
bpy.context.scene.frame_set(1)
bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(gapModel)})
`,
])
const gap = [...review, '--input', gapModel, '--size', '128', '--detail', '0', '0', '0', '2']
run([...gap, '--out', path('gap'), '--frame', '2', '--detail-angle', '180', '0',
  '--detail-hide', 'Backing', '--scan-gaps', '--detail-orbit', '--export-glb'])
const { source: pose, detail, reimport: reloaded } = report('gap')
assert.equal(pose.frame, 2)
assert.equal(reloaded.frame, pose.frame)
assert.equal(detail.shots[0].azimuth, 180)
assert.equal(new Set(detail.shots.map((v) => v.azimuth % 360)).size, 10)
assert.ok(detail.shots.some((v) => v.elevation > 0) && detail.shots.some((v) => v.elevation < 0))
const { visible, isolated } = detail.gap_scan
assert.equal(visible.enclosed_count, 0)
assert.ok(Math.abs(visible.max_depth_step.distance - .4) < .001)
assert.equal(isolated.boundary_edges, 0)
assert.equal(isolated.back_facing_hits, 0)
assert.equal(isolated.enclosed_count, 1)
assert.equal(isolated.enclosed_pixels, 256)
assert.deepEqual(isolated.largest_enclosed[0].bbox_xyxy, [56, 56, 71, 71])
const center = (file) => decodePng(readFileSync(path('gap', file))).data.subarray(33024, 33028)
assert.equal(center('detail-main.png')[3], 255)
assert.equal(center('detail-isolated.png')[3], 0)
assert.equal(center('detail-contrast.png')[3], 255)
assert.equal(center('detail-clay.png')[3], 0)
run([...gap, '--out', path('pole'), '--detail-angle', '180', '90'], /elevation strictly between/)
run([...focus, '--out', path('no-crop'), '--scan-gaps'], /require --detail/)

// Check reads of image sizes, frame ranges and bones on a separate small scene.
run([
  '--python-expr',
  `
import bpy
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_cube_add()
cube = bpy.context.object
cube.keyframe_insert(data_path="location", frame=1)
cube.location.z = 1.0
cube.keyframe_insert(data_path="location", frame=16)
mat = bpy.data.materials.new("Example")
cube.data.materials.append(mat)
tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
tex.image = bpy.data.images.new("Example", width=8, height=16)
tex.image.pack()
bpy.ops.object.armature_add()
bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(path('fixture.blend'))})
`,
])
run(
  [
    ...review,
    '--input',
    path('fixture.blend'),
    '--out',
    path('texture'),
    '--no-render',
    '--max-texture',
    '15',
  ],
  /edge 16 > 15/,
)
const fixture = report('texture').source
assert.equal(fixture.rigs[0].bones, 1)
assert.deepEqual(fixture.textures[0].size, [8, 16])
assert.deepEqual(fixture.actions[0].frames, [1, 16])
// A bevelled curve contributes real geometry. Blender 5 also exposes its
// evaluated proxy via object_instances. A separate collection copy is a real instance.
run([
  '--python-expr',
  `
import bpy, json
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_cube_add()
bpy.ops.curve.primitive_bezier_circle_add(radius=1.4)
ring = bpy.context.object
ring.data.bevel_depth = .12
ring.data.bevel_resolution = 3
ring.data.resolution_u = 10
bpy.context.view_layer.update()
bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(path('bevel.blend'))})
bpy.ops.object.convert(target='MESH')
ring = bpy.context.object
ring.data.calc_loop_triangles()
with open(${JSON.stringify(path('count.json'))}, 'x') as f:
    json.dump(12 + len(ring.data.loop_triangles), f)
collection = bpy.data.collections.new("copies")
collection.objects.link(ring)
inst = bpy.data.objects.new("copy", None)
inst.instance_type = 'COLLECTION'
inst.instance_collection = collection
bpy.context.scene.collection.objects.link(inst)
bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(path('instances.blend'))})
`,
])
const count = JSON.parse(readFileSync(path('count.json'), 'utf8'))
assert.ok(count > 12)
const curve = [...review, '--input', path('bevel.blend'), '--no-render', '--out']
run([...curve, path('bevel-ok'), '--max-triangles', String(count)])
assert.equal(report('bevel-ok').source.triangles, count)
assert.equal(report('bevel-ok').source.instances, 0)
run([...curve, path('bevel-over'), '--max-triangles', String(count - 1)], /triangles .+ >/)
run([...review, '--input', path('instances.blend'), '--no-render', '--out', path('copies'),
  '--max-triangles', String(count * 5)], /unrealized instances/)
console.log('PASS Blender', result.blender, result.source.triangles, 'triangles. Evidence:', path())
