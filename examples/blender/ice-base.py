"""Create a small modular, untextured research outpost in a clean background process."""
import argparse
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

parser = argparse.ArgumentParser()
parser.add_argument("--out", required=True, type=Path)
args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
path = args.out.absolute()
if not bpy.app.background or bpy.context.preferences.filepaths.use_scripts_auto_execute:
    raise RuntimeError("Use Blender --background --factory-startup --disable-autoexec")
if path.suffix.lower() != ".blend" or path.exists() or path.is_symlink():
    raise ValueError("Choose an unused output filename ending in .blend")
bpy.ops.wm.read_factory_settings(use_empty=True)
pi, sin, cos = math.pi, math.sin, math.cos
materials = {}


def material(name, rgb, glow=0):
    def linear(n):
        v = n / 255
        return v / 12.92 if v <= .04045 else ((v + .055) / 1.055)**2.4

    c = [linear(v) for v in bytes.fromhex(rgb)] + [1]
    m = bpy.data.materials.new(name)
    m.diffuse_color = c
    shader = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    shader.inputs["Base Color"].default_value = c
    shader.inputs["Roughness"].default_value = .52
    if glow:
        shader.inputs["Emission Color"].default_value = c
        shader.inputs["Emission Strength"].default_value = glow
    materials[name] = m
    return name


snow = material("Snow cap", "DAF4FC")
ice = material("Glacier", "64C3DB")
rock = material("Basalt", "41627B")
deep = material("Trench", "1C405B")
rim = material("Trim", "33445D")
hull = material("Porcelain", "FFF7DF")
copper = material("Signal", "FF8035")
yellow = material("Saffron", "FFBE43")
glass = material("Polar glass", "147597")
cyan = material("Cyan", "5DF8FF", .42)
light = material("Glow", "FFDE88", 1.2)
groups = {}


def finish(mat, group):
    obj = bpy.context.object
    obj.data.materials.append(materials[mat])
    groups.setdefault((group, mat), []).append(obj)
    return obj


def box(pos, dims, mat, group, bevel=0, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=pos, rotation=rot)
    obj = finish(mat, group)
    for v in obj.data.vertices:
        v.co = [x * s for x, s in zip(v.co, dims)]
    if bevel:
        edge = obj.modifiers.new("Chamfer", "BEVEL")
        edge.width = bevel
        edge.segments = 1
        bpy.ops.object.modifier_apply(modifier=edge.name)
    return obj


def drum(pos, r, z, mat, group, n=12, top=None):
    bpy.ops.mesh.primitive_cone_add(vertices=n, radius1=r, radius2=r if top is None else top,
                                    depth=z, location=pos, rotation=(0, 0, pi/n))
    return finish(mat, group)


def rod(a, b, r, mat, group, n=8, top=None):
    a, b = Vector(a), Vector(b)
    obj = drum((a+b)/2, r, (a-b).length, mat, group, n, top)
    obj.rotation_euler = (b-a).to_track_quat("Z", "Y").to_euler()
    return obj


def radial(x, y, z, angle, r):
    return (x + r * cos(angle), y + r * sin(angle), z)


# Stepped ice shelf with an undercut and a windswept snow cap.
land = "Shelf"
for z, r, rt, h, m in [
    (-.82, 2.94, 3.75, .44, deep), (-.44, 3.75, 4.06, .36, rock),
    (-.15, 4.1, 4.04, .29, ice), (.04, 4.12, 3.94, .16, snow)
]:
    drum((0, 0, z), r, h, m, land, 14, rt)
for i in range(14):
    a = i * 2*pi / 14
    for j in range(1 + i % 3):
        p = radial(0, 0, -.035, a - .09*j, 4.02)
        q = radial(0, 0, -.35-.18*((i+j) % 3), a - .09*j, 4.02)
        rod(p, q, .095+.04*(j % 2), ice, land, 5, .015)

for i, (x, y, s) in enumerate([(-2.9, -.8, .82), (2.58, -1.78, .58),
                                (-1.86, 2.27, 1.18), (1.18, 2.95, .78)]):
    for j, (dx, dy, h) in enumerate([(0, 0, 1.36), (-.34, .19, .72), (.32, -.23, .54)]):
        a = Vector((x + dx*s, y + dy*s, .09))
        b = a + Vector(((dx-.09)*.65, dy*.8, h))*s
        rod(a, b, .255*s, ice if j != 1 else glass, land, 5, .18*s)
        rod(b, b + (b-a).normalized()*.24*s, .18*s, cyan, land, 5, 0)
for i in range(11):
    a = i*.535
    drum(radial(0, 0, .14, a, 3.22), .11 + .04*(i % 4), .11 + (i % 3)*.04, snow, land, 6, .085)

# Main habitat. The front faces -Y and items are in Blender metres.
base = "Observatory"
for i in range(8):
    a = 2*pi*i/8
    x,y,_ = radial(0, 0, 0, a, 1.55)
    drum((x,y,.23), .32, .24, rim, base, 8, .26)
    drum((x,y,.42), .18, .29, copper, base, 8)
    rod((x,y,.54),(x*1.24,y*1.24,.97),.11,deep,base)
for z, r, h, m, t in [
    (.58, 1.78,.24,rim,2.12), (.8,2.14,.23,hull,None), (.95,2.17,.09,copper,None),
    (1.12,2.1,.29,hull,2.03), (1.57,1.98,.65,deep,None),
    (1.93,2.06,.14,rim,None), (2.08,2.14,.17,hull,1.92), (2.23,1.92,.16,hull,1.54),
    (2.32,1.54,.06,yellow,None), (2.39,1.16,.12,rim,1.09)
]:
    drum((0, 0, z), r, h, m, base, 12, t)
for i in range(12):
    a = i*pi/6
    rot = (0, 0, a)
    box(radial(0,0,1.57,a,1.915),(.062,.85,.48),glass,base,.03,rot)
    box(radial(0,0,1.725,a,1.95),(.018,.75,.026),cyan,base,0,rot)
    box(radial(0,0,1.06,a,2.073),(.065,.63,.15),rim,base,.024,rot)
    for j in range(3):
        u = a + (j-1)*.083
        box(radial(0,0,1.064,u,2.096),(.028,.094,.048),light if j==2 else rock,base,0,rot)
    angle = a + pi/12
    box(radial(0,0,1.56,angle,1.999),(.13,.097,.64),hull,base,.025,(0,0,angle))

# Faceted skylight and meridian spars.
for i in range(4):
    a, b = i*pi/8, (i+1)*pi/8
    drum((0,0,2.45+.40*(sin(a)+sin(b))), 1.025*cos(a), .8*(sin(b)-sin(a)),
         glass if i==0 else ice, base, 12, 1.025*cos(b))
    for j in range(6):
        angle = j*pi/3 + pi/12
        rod(radial(0,0,2.45+.8*sin(a),angle,1.025*cos(a)),
            radial(0,0,2.45+.8*sin(b),angle,1.025*cos(b)), .036, rim, base)
drum((0,0,3.23), .23, .11, copper, base, 8)
drum((0,0,3.34), .13, .13, light, base, 8, .09)

# Airlock, ladder steps and rails.
lock = "Airlock"
for y, dims, color, chamfer in [
    (-2.04,(1.35,.82,1.78),copper,.21), (-2.35,(1.17,.38,1.59),hull,.13),
    (-2.52,(.91,.14,1.38),rim,.055), (-2.6,(.74,.055,1.2),glass,.02)
]:
    box((0,y,1.26),dims,color,lock,chamfer)
box((0,-2.638,1.267),(.025,.025,1.2),rim,lock)
box((0,-2.57,2.006),(.49,.057,.068),light,lock,.018)
for sign in (-1,1):
    box((.21*sign,-2.647,1.54),(.234,.038,.19),cyan,lock,.019)
    rod((.5*sign,-2.62,.59),(.5*sign,-2.62,1.06),.037,copper,lock)
    rod((.5*sign,-2.62,1.06),(.5*sign,-3.53,.54),.038,yellow,lock)
    rod((.5*sign,-3.53,.54),(.5*sign,-3.53,.15),.035,copper,lock)
for i in range(5):
    y, z = -2.63-.19*i, .573-.101*i
    box((0,y,z),(1.08,.22,.12),rim,lock,.026)
    box((0,y-.11,z+.015),(.8,.021,.033),yellow,lock)

# Dish with an off-centre orange feed.
comms = "Relay"
x,y = 2.38,.72
for z,r,h,m in [(.22,.49,.2,rim),(.44,.38,.27,hull),(.89,.17,.68,copper),(1.29,.23,.12,rim)]:
    drum((x,y,z), r,h,m,comms)
center = Vector((x,y,1.47))
axis = Vector((.53,-.54,.84)).normalized()
rod(center-axis*.36,center,.25,rim,comms,16,.7)
rod(center,center+axis*.1,.73,hull,comms,16,.79)
rod(center+axis*.1,center+axis*.121,.61,ice,comms,16)
rod(center,center+axis*.57,.04,rim,comms)
rod(center+axis*.53,center+axis*.69,.14,copper,comms,8,.09)
for n in (-1,1):
    v = Vector((axis.y,-axis.x,0)).normalized()
    rod(center+axis*.1+v*.68*n,center+axis*.54,.018,rim,comms,6)

# Tapered radio mast with paired safety markings.
x,y = -2.29,.88
for z,r,h,m in [(.31,.44,.38,rim),(.63,.31,.28,hull),(.8,.35,.075,copper)]:
    drum((x,y,z),r,h,m,comms,8)
for i in range(3):
    a = i*2*pi/3
    rod(radial(x,y,.82,a,.285),radial(x,y,3.94,a,.08),.048,rim,comms)
    for j in range(5):
        rod(radial(x,y,.82+j*.62,a,.285-.041*j),
            radial(x,y,1.44+j*.62,a+2*pi/3,.244-.041*j),.026,copper,comms,6)
for z in [2.06,3.3,3.94]:
    drum((x,y,z),.292 if z<3 else .19,.07,hull,comms,8)
drum((x,y,4.14),.086,.38,copper,comms,8)
drum((x,y,4.36),.11,.153,light,comms,8,.075)
for z in (2.55,3.53):
    box((x,y,z),(1.1,.08,.07),rim,comms)
    for sign in (-1,1):
        box((x+sign*.49,y,z),(.111,.15,.37),hull,comms,.03)

# Merge stationary pieces by material within each module.
for (group, mat), objects in groups.items():
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    if len(objects) > 1:
        bpy.ops.object.join()
    obj = bpy.context.object
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    obj.name = group + " - " + mat
    obj.data.name = obj.name
bpy.ops.object.select_all(action="DESELECT")
path.parent.mkdir(parents=True, exist_ok=True)
if "FINISHED" not in bpy.ops.wm.save_as_mainfile(filepath=str(path), compress=True, check_existing=True):
    raise RuntimeError("Could not save scene")
