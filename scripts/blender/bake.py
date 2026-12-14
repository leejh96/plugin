"""Render a static GLB from fixed orthographic directions into one transparent atlas."""
import argparse
import json
import math
from pathlib import Path
import sys
import tempfile

import bpy
from mathutils import Matrix, Vector
import numpy as np


def parse():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--size", type=int, default=192)
    parser.add_argument("--padding", type=int, default=6)
    parser.add_argument("--directions", type=int, choices=(4, 8), default=8)
    parser.add_argument("--elevation", type=float, default=24)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    args.input = args.input.resolve(strict=True)
    args.out = args.out.absolute()
    if not args.input.is_file() or args.input.suffix.lower() != ".glb":
        parser.error("--input must be a static .glb file")
    if args.out.exists() or args.out.is_symlink():
        parser.error("output directory must not exist")
    if not 64 <= args.size <= 512 or not 2 <= args.padding <= args.size // 4:
        parser.error("size must be 64..512 and padding 2..size/4")
    if not 0 <= args.elevation <= 60:
        parser.error("elevation must be 0..60 degrees")
    return args


def subject(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    result = bpy.ops.import_scene.gltf(filepath=str(path), import_pack_images=True, disable_bone_shape=True)
    if "FINISHED" not in result:
        raise ValueError("GLB import failed")
    bpy.context.view_layer.update()
    if bpy.data.actions or bpy.data.armatures:
        raise ValueError("Expected static geometry without rigs or animation")
    if any(i.is_instance for i in bpy.context.evaluated_depsgraph_get().object_instances):
        raise ValueError("Realize geometry instances before baking")
    parts = []
    for obj in bpy.context.scene.objects:
        if obj.type == "LIGHT" or not obj.visible_get():
            obj.hide_render = True
        if obj.hide_render or obj.type != "MESH" or not obj.data.polygons:
            continue
        mesh = obj.data
        if mesh.shape_keys:
            raise ValueError("Bake morph targets to a static mesh first")
        points = np.empty((len(mesh.vertices), 3), dtype=np.float32)
        mesh.vertices.foreach_get("co", points.ravel())
        matrix = np.asarray(obj.matrix_world)
        parts.append(points @ matrix[:3, :3].T + matrix[:3, 3])
    if not parts:
        raise ValueError("No visible mesh faces to bake")
    points = np.concatenate(parts)
    z = points[:, 2]
    height = float(z.max() - z.min())
    if not np.isfinite(points).all() or height <= 0:
        raise ValueError("Expected a finite subject of positive height")
    # Measure the support footprint, not the asymmetric envelope of a hat or backpack.
    feet = points[z <= z.min() + height * .001, :2]
    center = (feet.min(axis=0) + feet.max(axis=0)) / 2
    radius = float(np.linalg.norm(points[:, :2] - center, axis=1).max())
    return Vector((*center, z.min())), height, radius


def studio(scene, size, scale):
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 12
    scene.cycles.seed = 9
    scene.cycles.max_bounces = 3
    scene.cycles.use_denoising = True
    scene.render.resolution_percentage = 100
    scene.render.resolution_x = scene.render.resolution_y = size
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    scene.render.film_transparent = True
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.world = bpy.data.worlds.new("Polar sky")
    bg = next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs["Color"].default_value = (.60, .74, 1, 1)
    bg.inputs["Strength"].default_value = .75
    lights = []
    for direction, power, color in [
        ((-3, -4, 6), 4.5, (1, .89, .74)), ((2, 3, 4), 2.6, (.64, .86, 1)),
    ]:
        light = bpy.data.lights.new("DM sun", "SUN")
        light.energy, light.angle, light.color = power, .3, color
        sun = bpy.data.objects.new("DM sun", light)
        scene.collection.objects.link(sun)
        lights.append((sun, Vector(direction)))
    camera = bpy.data.cameras.new("DM atlas")
    camera.type = "ORTHO"
    camera.ortho_scale = scale
    camera.clip_start = max(.00001, scale * .001)
    camera.clip_end = max(10, scale * 10)
    scene.camera = bpy.data.objects.new("DM atlas", camera)
    scene.collection.objects.link(scene.camera)
    return lights


def render_cell(scene, path, size, padding):
    # A literal filename bypasses Blender's template expansion for paths with # or braces.
    if "FINISHED" not in bpy.ops.render.render():
        raise RuntimeError("Render failed")
    result = next(image for image in bpy.data.images if image.type == "RENDER_RESULT")
    result.save_render(filepath=str(path), scene=scene)
    # Copy display-referred bytes, never run the AgX transform a second time.
    image = bpy.data.images.load(str(path), check_existing=False)
    image.colorspace_settings.name = "Non-Color"
    pixels = np.empty((size, size, 4), dtype=np.float32)
    image.pixels.foreach_get(pixels.ravel())
    bpy.data.images.remove(image)
    y, x = np.nonzero(pixels[:, :, 3])
    if not len(x) or min(y.min(), x.min(), size-1-x.max(), size-1-y.max()) < padding:
        raise ValueError("A frame was empty or violated the requested transparent padding")
    return pixels


def bake(args):
    foot, height, radius = subject(args.input)
    angle = math.radians(args.elevation)
    up = math.cos(angle) * height
    size = args.size
    # Project a single bounding cylinder for every view. Reserve two extra pixels for AA.
    scale = max(2 * radius, up + 2 * radius * math.sin(angle)) * size / (size - 2 * (args.padding + 2))
    target = foot + Vector((0, 0, height / 2))
    scene = bpy.context.scene
    lights = studio(scene, size, scale)
    columns, rows = 4, args.directions // 4
    atlas = np.zeros((rows * size, columns * size, 4), dtype=np.float32)
    frames = []
    with tempfile.TemporaryDirectory() as tmp:
        for index in range(args.directions):
            degrees = index * 360 // args.directions
            turn = Matrix.Rotation(math.radians(-degrees), 3, "Z")
            position = turn @ Vector((0, -math.cos(angle), math.sin(angle)))
            scene.camera.location = target + 3 * scale * position
            scene.camera.rotation_euler = (-position).to_track_quat("-Z", "Y").to_euler()
            for sun, direction in lights:
                sun.rotation_euler = (turn @ -direction).to_track_quat("-Z", "Y").to_euler()
            x, y = (index % columns) * size, (index // columns) * size
            # Blender's pixel rows begin at the bottom. The JSON uses the top left.
            bottom = rows * size - y - size
            atlas[bottom:bottom+size, x:x+size] = render_cell(
                scene, Path(tmp) / f"{index}.png", size, args.padding)
            frames.append({"x": x, "y": y, "w": size, "h": size, "angle": degrees})
    sheet = bpy.data.images.new("DM directions", width=columns*size, height=rows*size, alpha=True)
    sheet.colorspace_settings.name = "Non-Color"
    sheet.alpha_mode = "STRAIGHT"
    sheet.pixels.foreach_set(atlas.ravel())
    sheet.file_format = "PNG"
    args.out.mkdir(parents=True, exist_ok=False)
    sheet.filepath_raw = str(args.out / "atlas.png")
    sheet.save()
    manifest = {
        "image": "atlas.png", "columns": columns, "rows": rows, "size": size,
        "padding": args.padding, "elevation": args.elevation, "height": height,
        "orthoScale": scale, "foot": list(foot),
        "pivot": {"x": size / 2, "y": size * (.5 + up / (2 * scale))}, "frames": frames,
    }
    with (args.out / "atlas.json").open("x", encoding="utf-8") as output:
        json.dump(manifest, output, indent=2, allow_nan=False)
        output.write("\n")
    print(f"Design Master: {len(frames)} directions in {args.out}")


if __name__ == "__main__":
    if not bpy.app.background or bpy.context.preferences.filepaths.use_scripts_auto_execute:
        raise RuntimeError("Use Blender --background --factory-startup --disable-autoexec")
    bake(parse())
