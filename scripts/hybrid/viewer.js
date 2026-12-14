// The PNG already contains perspective-free shaded views. Preserve the projected shape at the bake elevation.
const byId = (id) => document.getElementById(id)
const ring = (deg) => ((deg % 360) + 360) % 360
function direction(heading, yaw, count) {
  return Math.floor((ring(heading - yaw) * count) / 360 + 0.5) % count
}
// Geometry is for checking depth ordering only. The atlas supplies all artwork.
function depthReference() {
  const data = []
  function face(a, b, c, d, shade) {
    for (const v of [a, b, c, a, c, d]) data.push(...v, shade, shade * 1.05, shade * 1.1)
  }
  face([-5, 0, -5], [5, 0, -5], [5, 0, 5], [-5, 0, 5], 0.75)
  const bottom = [[-0.85, 0, -0.55], [0.85, 0, -0.55], [0.85, 0, 0.55], [-0.85, 0, 0.55]]
  const top = bottom.map(([x, , z]) => [x, 1.45, z])
  face(...top, 0.61)
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4
    face(bottom[i], bottom[j], top[j], top[i], i % 2 ? 0.31 : 0.42)
  }
  return new Float32Array(data)
}
function renderer(canvas, sheet, atlas) {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, preserveDrawingBuffer: true })
  if (!gl) throw Error('이 장면을 보려면 WebGL 2가 지원되는 브라우저가 필요합니다.')
  const program = gl.createProgram()
  function add(type, src) {
    const sh = gl.createShader(type)
    gl.shaderSource(sh, src)
    gl.compileShader(sh)
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(sh))
    gl.attachShader(program, sh)
    gl.deleteShader(sh)
  }
  add(
    gl.VERTEX_SHADER,
    `#version 300 es
 layout(location=0) in vec3 position;
 layout(location=1) in vec3 surface;
 uniform vec3 rightAxis,upAxis,eye,foot;
 uniform int layer;
 uniform vec2 cell,grid,pivot;
 uniform float span,halfHeight;
 out vec3 paint;
 out vec2 tex;
 void main(){
  paint=surface;
  vec3 p=position;
  tex=position.xy;
  if(layer==1){
    p=foot+vec3((tex.x-.5)*1.96,.004,(tex.y-.5)*1.29);
  }
  if(layer==2){
    vec2 delta=(tex-pivot)*vec2(span,-span);
    // Vertical card with screen-aligned colour. The fragment shader keeps the projected toes on the ground.
    p=foot+delta.x*rightAxis+vec3(0.,delta.y/upAxis.y,0.);
  }
  if(layer==3)p=foot+rightAxis*(tex.x-.5)*.52+upAxis*(tex.y-.5)*.52;
  gl_Position=vec4(dot(p,rightAxis)/(halfHeight*1.68),(dot(p,upAxis)-.79)/halfHeight,-dot(p,eye)/16.,1.);
 }`,
  )
  add(
    gl.FRAGMENT_SHADER,
    `#version 300 es
 precision highp float;
 precision highp int;
 in vec3 paint;
 in vec2 tex;
 uniform int layer;
 uniform sampler2D sheet;
 uniform vec2 cell,grid,pivot;
 uniform vec3 eye,upAxis;
 uniform float span;
 uniform bool dark;
 out vec4 pixel;
 void main(){
   gl_FragDepth=gl_FragCoord.z;
   if(layer==1){
     float d=length(tex*2.-1.);
     if(d>=1.)discard;
     pixel=vec4(.04,.14,.27,.52*(1.-smoothstep(.12,1.,d)));
     return;
   }
   if(layer==3){
     vec2 d=abs(tex-.5);
     if(min(d.x,d.y)>.045 && abs(length(d)-.31)>.034)discard;
     pixel=vec4(1.,.23,.07,1.);
     return;
   }
   vec3 col=paint.rgb;
   float opacity=1.;
   if(layer==2){
     vec4 c=texture(sheet,(cell+tex)/grid);
     if(c.a<=0.)discard;
     col=c.rgb;
     opacity=c.a;
     // Project the small toe region below the pivot onto the ground instead of cutting it off.
     float v=(tex.y-pivot.y)*span;
     gl_FragDepth-=max(0.,v)/(max(eye.y,.001)*upAxis.y*32.)+.00008;
   }
   if(dark && layer==0)col*=.33;
   pixel=vec4(col,opacity);
 }`,
  )
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  function mesh(data, stride) {
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride * 4, 0)
    if (stride === 6) {
      gl.enableVertexAttribArray(1)
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12)
    }
    return () => {
      gl.bindVertexArray(vao)
      gl.drawArrays(gl.TRIANGLES, 0, data.length / stride)
    }
  }
  const world = mesh(depthReference(), 6)
  const card = mesh(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0]), 3)
  const uniforms = new Map()
  function loc(name) {
    if (!uniforms.has(name)) uniforms.set(name, gl.getUniformLocation(program, name))
    return uniforms.get(name)
  }
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet)
  for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
    gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR)
  gl.uniform2f(loc('grid'), atlas.columns, atlas.rows)
  gl.uniform2f(loc('pivot'), atlas.pivot.x / atlas.size, atlas.pivot.y / atlas.size)
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  gl.viewport(0, 0, canvas.width, canvas.height)
  const pitch = (atlas.elevation * Math.PI) / 180,
    u = Math.cos(pitch),
    v = Math.sin(pitch)
  // Leave room around the entire cell, even for a model whose pivot is off-centre.
  const span = (atlas.orthoScale * 2.05) / atlas.height
  gl.uniform1f(loc('span'), span)
  const offset = atlas.pivot.y / atlas.size * span - 0.79
  gl.uniform1f(loc('halfHeight'), Math.max(2.4, 2.55 * v + Math.max(offset, span - offset) + 0.2))
  return ({ yaw, travel, frame, depth, shadow, guide, dark }) => {
    const a = (ring(yaw) * Math.PI) / 180,
      s = Math.sin(a),
      c = Math.cos(a)
    const t = (travel * Math.PI) / 100,
      x = -2.55 * Math.sin(t),
      z = 1.9 * Math.cos(t)
    gl.uniform3f(loc('rightAxis'), c, 0, -s)
    gl.uniform3f(loc('upAxis'), -s * v, u, -c * v)
    gl.uniform3f(loc('eye'), s * u, v, c * u)
    gl.uniform3f(loc('foot'), x, 0.014, z)
    gl.uniform2f(loc('cell'), frame % atlas.columns, Math.floor(frame / atlas.columns))
    gl.uniform1i(loc('dark'), dark)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.DEPTH_TEST)
    gl.uniform1i(loc('layer'), 0)
    world()
    if (shadow) {
      gl.enable(gl.BLEND)
      gl.depthMask(false)
      gl.uniform1i(loc('layer'), 1)
      card()
      gl.depthMask(true)
      gl.disable(gl.BLEND)
    }
    if (!depth) gl.disable(gl.DEPTH_TEST)
    gl.enable(gl.BLEND)
    gl.uniform1i(loc('layer'), 2)
    card()
    gl.disable(gl.BLEND)
    if (guide) {
      gl.disable(gl.DEPTH_TEST)
      gl.uniform1i(loc('layer'), 3)
      card()
    }
    const error = gl.getError()
    if (error) throw Error('WebGL ' + error)
  }
}
function start(sheet, atlas) {
  const draw = renderer(byId('world'), sheet, atlas)
  let heading = 0,
    dark = false
  const count = atlas.columns * atlas.rows
  function pressed(btn, state) {
    btn.setAttribute('aria-pressed', String(state))
  }
  function update() {
    const yaw = Number(byId('yaw').value),
      travel = Number(byId('travel').value)
    const frame = direction(heading, yaw, count)
    const depth = byId('depth').checked
    draw({ yaw, travel, frame, depth, shadow: byId('shadow').checked, guide: byId('guide').checked, dark })
    byId('state').hidden = depth
    byId('angle').textContent = yaw + '°'
    byId('position').textContent = travel + '%'
    byId('world').dataset.frame = String(frame)
    for (const [i, id] of ['front', 'side', 'back'].entries()) pressed(byId(id), travel === i * 50)
    for (const [i, b] of [...byId('frames').children].entries()) pressed(b, i === frame)
    pressed(byId('day'), !dark)
    pressed(byId('night'), dark)
    document.querySelector('.scene').classList.toggle('dark', dark)
  }
  if (count === 4) byId('frames').style.gridTemplateColumns = 'repeat(4,minmax(0,1fr))'
  for (let i = 0; i < count; i++) {
    const btn = document.createElement('button'),
      thumb = document.createElement('canvas')
    thumb.width = thumb.height = atlas.size
    thumb
      .getContext('2d')
      .drawImage(
        sheet,
        (i % atlas.columns) * atlas.size,
        Math.floor(i / atlas.columns) * atlas.size,
        atlas.size,
        atlas.size,
        0,
        0,
        atlas.size,
        atlas.size,
      )
    btn.append(thumb, (i * 360) / count + '°')
    btn.setAttribute('aria-label', '표시 방향 ' + (i * 360) / count + '도')
    btn.onclick = () => {
      heading = ring(Number(byId('yaw').value) + (i * 360) / count)
      update()
    }
    byId('frames').append(btn)
  }
  for (const el of document.querySelectorAll('input')) el.oninput = update
  for (const [i, id] of ['front', 'side', 'back'].entries())
    byId(id).onclick = () => {
      byId('travel').value = i * 50
      update()
    }
  for (const id of ['day', 'night'])
    byId(id).onclick = () => {
      dark = id === 'night'
      update()
    }
  byId('reset').onclick = () => {
    heading = 0
    dark = false
    for (const el of document.querySelectorAll('input')) {
      if (el.type === 'checkbox') el.checked = el.defaultChecked
      else el.value = el.defaultValue
    }
    update()
  }
  byId('spec').textContent = count + '방향　 /　 ' + atlas.size + ' px　 /　 고도 ' + atlas.elevation + '°'
  update()
  byId('status').hidden = true
}
function fail(err) {
  byId('status').hidden = false
  byId('status').textContent = '3D 장면을 열지 못했습니다. ' + err.message
  for (const el of document.querySelectorAll('button,input')) el.disabled = true
}
const sheetImage = new Image()
sheetImage.onload = () => {
  try {
    start(sheetImage, dmAtlas)
  } catch (e) {
    fail(e)
  }
}
sheetImage.onerror = () => fail(Error('시트 이미지를 확인해 주세요.'))
if (typeof dmAtlas === 'undefined') fail(Error('같은 폴더의 atlas.js 파일이 필요합니다.'))
else sheetImage.src = dmAtlas.src
