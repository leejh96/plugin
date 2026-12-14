"""Blender background asset inspection, orthographic proof sheet views and optional GLB round trip."""
import argparse
from array import array
import json
import math
from pathlib import Path
import sys
import traceback

import bpy
from mathutils import Vector

VIEWS = {"front": (0,-1,0), "side": (1,0,0),
         "back": (0,1,0), "three-quarter": (.81,-1.4,.78)}


def parse():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--size", type=int, default=512)
    parser.add_argument("--max-triangles", type=int)
    parser.add_argument("--max-texture", type=int)
    parser.add_argument("--export-glb", action="store_true")
    parser.add_argument("--no-render", action="store_true")
    parser.add_argument("--frame", type=int, help="Inspect the pose at this scene frame")
    parser.add_argument("--detail-angle", type=float, nargs=2, metavar=("AZ", "EL"),
                        help="Main detail camera in degrees, 0 0 faces the front, 180 0 the back")
    parser.add_argument("--detail-orbit", action="store_true", help="Include reverse and high/low views")
    parser.add_argument("--scan-gaps", action="store_true", help="Inspect main detail view geometry")
    parser.add_argument("--detail", type=float, nargs=4, metavar=("X", "Y", "Z", "WIDTH"),
                        help="Extra close-ups at a Blender world point with fixed orthographic width")
    parser.add_argument("--detail-hide", action="append", default=[], metavar="OBJECT",
                        help="Hide a named mesh in isolated, contrast and clay views and the isolated scan (repeatable)")
    a = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    a.input = a.input.resolve(strict=True)
    if a.input.suffix.lower() not in (".blend", ".glb") or not a.input.is_file():
        parser.error("--input must be a .blend or .glb file")
    if not 128 <= a.size <= 2048:
        parser.error("--size must be 128..2048")
    if a.detail_hide and not a.detail:
        parser.error("--detail-hide requires --detail")
    if (a.detail_angle or a.detail_orbit or a.scan_gaps) and not a.detail:
        parser.error("Detail angles, orbit and scans require --detail")
    if a.detail_angle:
        az, el = a.detail_angle
        if not math.isfinite(az) or not -90 < el < 90:
            parser.error("Use a finite azimuth and elevation strictly between -90 and 90")
    if a.detail:
        if a.no_render:
            parser.error("--detail requires rendering")
        if not all(math.isfinite(x) for x in a.detail) or a.detail[3] <= 0:
            parser.error("--detail needs finite coordinates and a positive width")
    for limit in (a.max_texture, a.max_triangles):
        if limit is not None and limit < 1:
            parser.error("limits must be positive")
    a.out = a.out.absolute()
    if a.out.exists() or a.out.is_symlink():
        parser.error("output directory must not exist")
    return a


def load(path):
    if path.suffix.lower() == ".blend":
        result = bpy.ops.wm.open_mainfile(filepath=str(path), load_ui=False, use_scripts=False)
    else:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        result = bpy.ops.import_scene.gltf(filepath=str(path), import_pack_images=True,
                                           disable_bone_shape=True)
    if "FINISHED" not in result:
        raise RuntimeError(f"Cannot load {path.name}")
    bpy.context.view_layer.update()


def inspect():
    ctx = bpy.context
    dg = ctx.evaluated_depsgraph_get()
    parts, rigs, materials, textures, skipped = [], [], set(), {}, []
    lo, hi = [math.inf] * 3, [-math.inf] * 3
    # Axis-aligned projections come from lo/hi. Also measure the oblique camera
    # from actual vertices so a shallow subject can still fill the frame.
    view = (-Vector(VIEWS["three-quarter"])).to_track_quat("-Z", "Y").inverted()
    u0 = v0 = math.inf
    u1 = v1 = -math.inf
    total = 0
    converted = set()
    for obj in sorted(ctx.view_layer.objects, key=lambda o: o.name):
        if obj.hide_render or not obj.visible_get():
            if obj.type not in ("LIGHT", "CAMERA"):
                skipped.append(obj.name)
            continue
        if obj.type == "ARMATURE":
            rigs.append({"name": obj.name, "bones": len(obj.data.bones),
                         "deform_bones": sum(b.use_deform for b in obj.data.bones)})
        elif obj.type in {"MESH", "CURVE", "FONT", "SURFACE"}:
            evaluated = obj.evaluated_get(dg)
            mesh = evaluated.to_mesh()
            if mesh is None:
                skipped.append(obj.name)
                continue
            try:
                mesh.calc_loop_triangles()
                n = len(mesh.loop_triangles)
                if obj.type != "MESH":
                    if not n:
                        skipped.append(obj.name)
                        continue
                    converted.add(obj)
                total += n
                matrix = evaluated.matrix_world
                for v in mesh.vertices:
                    point = matrix @ v.co
                    for i, x in enumerate(point):
                        lo[i], hi[i] = min(lo[i], x), max(hi[i], x)
                    u, w, _ = view @ point
                    u0, u1 = min(u, u0), max(u, u1)
                    v0, v1 = min(w, v0), max(w, v1)
                parts.append({"name": obj.name, "object_type": obj.type, "vertices": len(mesh.vertices),
                              "triangles": n, "uv_layers": len(mesh.uv_layers),
                              "vertex_groups": len(obj.vertex_groups),
                              "has_armature": obj.find_armature() is not None})
                for mat in mesh.materials:
                    if not mat:
                        continue
                    materials.add(mat.name)
                    if mat.node_tree:
                        scan_images(mat.node_tree, textures, set())
            finally:
                evaluated.to_mesh_clear()
        elif obj.type not in ("LIGHT", "CAMERA", "EMPTY") or obj.is_instancer:
            skipped.append(obj.name)
    if not total:
        raise ValueError("No visible mesh triangles found in active view layer")
    anim = [{"name": a.name, "frames": list(a.frame_range), "users": a.users}
            for a in bpy.data.actions]
    x, y, _ = view @ ((Vector(lo) + Vector(hi)) / 2)
    diameter = 1.12 * max(*(b-a for a, b in zip(lo, hi)),
                          2 * max(x-u0, u1-x, y-v0, v1-y))
    # Blender 5 can expose a curve's evaluated mesh as its own instance.
    # Exclude only one such proxy per converted object, never nested duplicates.
    instances = 0
    for item in dg.object_instances:
        if not item.is_instance:
            continue
        parent = item.parent
        if (parent and parent.original in converted and item.object.type == "MESH"
                and item.object.original == parent.original and item.matrix_world == parent.matrix_world):
            converted.remove(parent.original)
        else:
            instances += 1
    return {"frame": ctx.scene.frame_current, "triangles": total, "parts": parts,
            "ortho_scale": diameter,
            "dimensions": [b-a for a, b in zip(lo, hi)], "bounds": [lo, hi],
            "materials": sorted(materials), "textures": list(textures.values()),
            "rigs": rigs, "actions": anim, "unmeasured_objects": skipped,
            "instances": instances}


def scan_images(tree, textures, seen):
    if tree in seen:
        return
    seen.add(tree)
    for node in tree.nodes:
        if node.type == "GROUP" and node.node_tree:
            scan_images(node.node_tree, textures, seen)
        if node.type in ("TEX_IMAGE", "TEX_ENVIRONMENT") and node.image:
            image = node.image
            textures[image.name] = {"name": image.name, "size": list(image.size),
                                    "source": image.source}


def budget(data, options):
    errors = []
    if options.max_triangles and data["triangles"] > options.max_triangles:
        errors.append(f"triangles {data['triangles']} > {options.max_triangles}")
    if options.max_triangles and data["instances"]:
        errors.append("unrealized instances prevent a complete triangle check")
    for image in data["textures"]:
        edge = max(image["size"])
        if not min(image["size"]):
            errors.append("missing image: " + image["name"])
        if options.max_texture and edge > options.max_texture:
            errors.append(f"{image['name']} edge {edge} > {options.max_texture}")
    return errors


def render_view(scene, path, target, direction, span):
    v = Vector(direction).normalized()
    scene.camera.location = target + v*span*2
    scene.camera.rotation_euler = (-v).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = str(path)
    if "FINISHED" not in bpy.ops.render.render(write_still=True) or not path.is_file():
        raise RuntimeError(f"Render failed for {path.name}")
    return path.name


def detail_direction(azimuth, elevation):
    a, e = map(math.radians, (azimuth, elevation))
    return Vector((math.sin(a)*math.cos(e), -math.cos(a)*math.cos(e), math.sin(e)))


def scan_detail(scene, target, width, size, azimuth, elevation):
    """Sample the main view without shader alpha or back-face culling."""
    from mathutils.bvhtree import BVHTree

    eye = detail_direction(azimuth, elevation)
    right = Vector((-eye.y, eye.x, 0)).normalized()
    up = eye.cross(right)
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    verts, triangles = [], []
    boundary = 0
    for obj in scene.objects:
        if obj.type not in {"MESH", "CURVE", "FONT", "SURFACE"} or obj.hide_render or not obj.visible_get():
            continue
        evaluated = obj.evaluated_get(dg)
        mesh = evaluated.to_mesh()
        if mesh is None:
            continue
        try:
            # Weld exact positional duplicates within one object for UV/normal seams.
            welded, indices, counts = {}, [], {}
            for vertex in mesh.vertices:
                point = evaluated.matrix_world @ vertex.co
                index = welded.setdefault(tuple(vertex.co), len(verts))
                if index == len(verts):
                    verts.append(point)
                indices.append(index)
            mirrored = evaluated.matrix_world.is_negative
            mesh.calc_loop_triangles()
            for tri in mesh.loop_triangles:
                i, j, k = (indices[v] for v in tri.vertices)
                if i == j or j == k or i == k:
                    continue
                triangles.append((i, k, j) if mirrored else (i, j, k))
                for s, t in ((i, j), (j, k), (k, i)):
                    edge = (s, t) if s < t else (t, s)
                    counts[edge] = counts.get(edge, 0) + 1
            for (s, t), count in counts.items():
                if count == 1:
                    midpoint = (verts[s] + verts[t]) * .5
                    if max(map(abs, midpoint - target)) <= width * .5:
                        boundary += 1
        finally:
            evaluated.to_mesh_clear()
    if not triangles:
        raise ValueError("No visible triangles for detail scan")
    tree = BVHTree.FromPolygons(verts, triangles, all_triangles=True)
    offset = max((p-target).dot(eye) for p in verts) + width
    n = min(512, size)
    origin = target + eye*offset + (up-right)*(width*(n-1)/(2*n))
    dx, dy = right*(width/n), -up*(width/n)
    depth = []
    back_facing = 0
    for y in range(n):
        row = origin + dy*y
        for x in range(n):
            _, normal, _, dist = tree.ray_cast(row + dx*x, -eye)
            if normal is not None and normal.dot(eye) < 0:
                back_facing += 1
            depth.append(dist)
    # Report the strongest adjacent hit-to-hit depth jump. It may be a valid overlap.
    peak = None
    for i, value in enumerate(depth):
        if value is None:
            continue
        x, y = i % n, i // n
        for j in (i-1 if x else -1, i-n if y else -1):
            if j >= 0 and depth[j] is not None:
                step = abs(value - depth[j])
                if step > 0 and (peak is None or step > peak["distance"]):
                    peak = {"distance": step, "pixels_xy": [[j % n, j // n], [x, y]]}

    # Only count four-connected empty regions that never touch the crop border.
    empty = bytearray(d is None for d in depth)
    hits = n*n - sum(empty)
    if not hits:
        raise ValueError("Detail scan missed all visible geometry")
    total, count, largest = 0, 0, []
    for first in range(n*n):
        if not empty[first]:
            continue
        empty[first] = 0
        stack = [first]
        x0 = y0 = n
        x1 = y1 = area = 0
        while stack:
            i = stack.pop()
            x, y = i % n, i // n
            x0, y0, x1, y1 = min(x0, x), min(y0, y), max(x1, x), max(y1, y)
            area += 1
            for j in (i-1 if x else -1, i+1 if x+1<n else -1, i-n, i+n):
                if 0 <= j < n*n and empty[j]:
                    empty[j] = 0
                    stack.append(j)
        if x0 > 0 and y0 > 0 and x1 < n-1 and y1 < n-1:
            total += area
            count += 1
            largest.append({"pixels": area, "bbox_xyxy": [x0, y0, x1, y1]})
            largest.sort(key=lambda r: -r["pixels"])
            del largest[8:]
    return {"grid_size": n, "hit_pixels": hits, "enclosed_count": count, "enclosed_pixels": total,
            "largest_enclosed": largest, "max_depth_step": peak, "boundary_edges": boundary,
            "back_facing_hits": back_facing}


def detail_views(options, scene, span):
    target = Vector(options.detail[:3])
    camera = scene.camera.data
    camera.ortho_scale = options.detail[3]
    if not math.isclose(camera.ortho_scale, options.detail[3], rel_tol=1e-5):
        raise ValueError("Detail width outside Blender camera limits")
    shots = []

    az, el = options.detail_angle or (0, 0)
    az = az % 360

    def capture(label, degrees, elevation=el):
        path = options.out / ("detail-" + label + ".png")
        render_view(scene, path, target, detail_direction(degrees, elevation), span)
        image = bpy.data.images.load(str(path), check_existing=False)
        try:
            rgba = array("f", [0]) * len(image.pixels)
            image.pixels.foreach_get(rgba)
            if not any(rgba[3::4]):
                raise ValueError(f"Empty detail view: {path.name}. Check center, width and hidden objects")
        finally:
            bpy.data.images.remove(image)
        shots.append({"file": path.name, "azimuth": degrees, "elevation": elevation})

    capture("front" if not az and not el else "main", az)
    for angle in (40, 80):
        capture(f"neg{angle}", az-angle)
        capture(f"pos{angle}", az+angle)
    if options.detail_orbit:
        for angle in (120, 160):
            capture(f"neg{angle}", az-angle)
            capture(f"pos{angle}", az+angle)
        capture("opposite", az+180)
        capture("above", az, 35)
        capture("below", az, -35)
    result = {"center": list(target), "width": camera.ortho_scale, "size": options.size,
              "hidden_for_isolated_and_clay": options.detail_hide, "shots": shots,
              "visual_review": "required"}

    def scan():
        return scan_detail(scene, target, camera.ortho_scale, options.size, az, el)

    if options.scan_gaps:
        result["gap_scan"] = {"visible": scan()}
    # Isolate a separate decal before overriding materials. Otherwise its opaque
    # backing plane can conceal exactly the geometry we want to inspect.
    for name in options.detail_hide:
        scene.objects[name].hide_render = True
    if options.detail_hide:
        capture("isolated", az)
        if options.scan_gaps:
            result["gap_scan"]["isolated"] = scan()
    if options.scan_gaps:
        # Keep the original lighting. Only camera rays see the contrasting background.
        tree = scene.world.node_tree
        background = next(n for n in tree.nodes if n.type == 'BACKGROUND')
        color = background.inputs["Color"]
        mix = tree.nodes.new("ShaderNodeMixRGB")
        mix.inputs[1].default_value = color.default_value
        mix.inputs[2].default_value = (0, 2.5, 2.1, 1)
        light_path = tree.nodes.new("ShaderNodeLightPath")
        tree.links.new(light_path.outputs["Is Camera Ray"], mix.inputs[0])
        tree.links.new(mix.outputs[0], color)
        scene.render.film_transparent = False
        capture("contrast", az)
        scene.render.film_transparent = True
        tree.nodes.remove(mix)
        tree.nodes.remove(light_path)
    clay = bpy.data.materials.new("DM neutral clay")
    clay.diffuse_color = (.52, .52, .52, 1)
    bpy.context.view_layer.material_override = clay
    capture("clay", az)
    return result


def views(options, stats, report):
    scene = bpy.context.scene
    low, high = map(Vector, stats["bounds"])
    target, span = (high+low)/2, (high-low).length
    # Keep the subject's scale identical in each orthographic projection.
    diameter = stats["ortho_scale"]
    if diameter <= 0:
        raise ValueError("Cannot frame zero-sized geometry")
    for obj in scene.objects:
        if obj.type == "LIGHT" or not obj.visible_get():
            obj.hide_render = True
    scene.world = bpy.data.worlds.new("DM neutral")
    bg = next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs["Color"].default_value = (.52,.61,.8,1)
    bg.inputs["Strength"].default_value = .59
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 8
    scene.cycles.seed = 9
    scene.cycles.max_bounces = 3
    scene.cycles.use_denoising = True
    scene.render.use_compositing = False
    scene.render.use_sequencer = False
    scene.render.use_border = False
    scene.render.use_multiview = False
    scene.render.use_motion_blur = False
    scene.render.use_stamp = False
    scene.render.resolution_percentage = 100
    scene.render.resolution_x = scene.render.resolution_y = options.size
    scene.render.pixel_aspect_x = scene.render.pixel_aspect_y = 1
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    scene.render.film_transparent = True
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = 0
    scene.view_settings.gamma = 1
    scene.view_settings.use_curve_mapping = False
    for offset, power, color in [
        ((-3,-4,6), 4.3, (1,.87,.71)), ((2,3,4), 2.1, (.66,.87,1))
    ]:
        light = bpy.data.lights.new("DM sun", "SUN")
        light.energy, light.angle, light.color = power, .22, color
        sun = bpy.data.objects.new("DM sun", light)
        scene.collection.objects.link(sun)
        sun.location = target + Vector(offset)*span
        sun.rotation_euler = (-Vector(offset)).to_track_quat("-Z", "Y").to_euler()
    camera = bpy.data.cameras.new("DM proof")
    camera.type = "ORTHO"
    camera.ortho_scale = diameter
    camera.clip_end = max(10, span*8)
    camera.clip_start = max(.00001, span*.0001)
    scene.camera = bpy.data.objects.new("DM proof", camera)
    scene.collection.objects.link(scene.camera)
    for name, direction in VIEWS.items():
        path = options.out / (name + ".png")
        report["views"].append(render_view(scene, path, target, direction, span))
    if options.detail:
        report["detail"] = detail_views(options, scene, span)


def roundtrip(before, after):
    errors = []
    if before["triangles"] != after["triangles"]:
        errors.append("triangle count changed")
    if before["rigs"] and not after["rigs"]:
        errors.append("armature lost")
    if before["actions"] and not after["actions"]:
        errors.append("all actions lost")
    if before["textures"] and not after["textures"]:
        errors.append("all image textures lost")
    if before["materials"] and not after["materials"]:
        errors.append("all materials lost")
    if any(not math.isclose(a,b,rel_tol=.01,abs_tol=.0001)
           for a,b in zip(before["dimensions"],after["dimensions"])):
        errors.append("dimensions changed by over 1% and over 0.0001 Blender units")
    return errors


def run(options, report):
    load(options.input)
    if options.frame is not None:
        bpy.context.scene.frame_set(options.frame)
        if bpy.context.scene.frame_current != options.frame:
            raise ValueError("Requested frame outside Blender limits")
    source = report["source"] = inspect()
    errors = report["errors"]
    errors.extend(budget(source, options))
    if options.detail:
        low, high = source["bounds"]
        if not all(a <= x <= b for a, x, b in zip(low, options.detail[:3], high)):
            raise ValueError("Detail center outside model bounds")
        visible = {p["name"] for p in source["parts"] if p["object_type"] == "MESH"}
        for name in options.detail_hide:
            if name not in visible:
                raise ValueError(f"Not a visible mesh for --detail-hide: {name}")
    if options.export_glb:
        glb = options.out / "asset.glb"
        # Export before changing cameras, lights or colour management.
        result = bpy.ops.export_scene.gltf(
            filepath=str(glb), export_format="GLB", use_visible=True, use_renderable=True,
            use_active_scene=True, export_cameras=False, export_lights=False, export_animations=True)
        if "FINISHED" not in result or not glb.is_file():
            raise RuntimeError("GLB export failed")
        report["export"] = {"file": glb.name, "bytes": glb.stat().st_size}
    if not options.no_render:
        views(options, source, report)
    if options.export_glb:
        load(glb)
        if options.frame is not None:
            bpy.context.scene.frame_set(options.frame)
        after = report["reimport"] = inspect()
        errors.extend("GLB: " + s for s in budget(after, options) + roundtrip(source, after))


if __name__ == "__main__":
    if not bpy.app.background or bpy.context.preferences.filepaths.use_scripts_auto_execute:
        raise RuntimeError("Use Blender --background --factory-startup --disable-autoexec")
    options = parse()
    options.out.mkdir(parents=True, exist_ok=False)
    report = {"blender": bpy.app.version_string, "input": options.input.name,
              "max_triangles": options.max_triangles, "max_texture": options.max_texture,
              "errors": [], "views": []}
    try:
        run(options, report)
    except Exception as e:
        report["errors"].append(str(e))
        traceback.print_exc()
    report["passed"] = not report["errors"]
    (options.out / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2,
                                                      allow_nan=False) + "\n", encoding="utf-8")
    if not report["passed"]:
        raise RuntimeError("; ".join(report["errors"]))
    print(f"Design Master: report written to {options.out}")
