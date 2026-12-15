"""
blender-kit render-iso: render a model (a Meshy GLB) to an isometric sprite.

    blender-kit render-iso <model.glb> <out_dir> [--yaw DEG] [--size PX] [--depth N] [--elev DEG] [--azim DEG]
    (inside Blender: blender -b --factory-startup -P render_iso.py -- <model.glb> <out_dir> [options])

Writes <out_dir>/<name>__flat.png (the texture, lit evenly) and <name>__toon.png (two-step cel light from the
upper left), both RGBA on transparent, plus <name>.json: the anchor (the pixel over the model's origin, its base
centre) and the base's size in pixels along the iso diagonal, for an app to crop and scale to its tile footprint.
<name> is the file name without "-textured".

The camera is a 2:1 isometric by default (orthographic, --elev 30 degrees down, --azim 45 degrees round: Starfall's
TW 128 x TH 64). --yaw turns the model first (0 = as Meshy made it). --depth stretches it front-to-back.
"""
import math
import os
import sys

import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
model, out_dir = argv[0], argv[1]
opt = dict(zip(argv[2::2], argv[3::2]))
yaw = float(opt.get("--yaw", 0))
# --depth N stretches the model front-to-back (a sizing tweak for flat Meshy results, e.g. trees from a front-on concept).
depth = float(opt.get("--depth", 1))
size = int(opt.get("--size", 1024))
elev_deg = float(opt.get("--elev", 30))
azim_deg = float(opt.get("--azim", 45))
name = os.path.splitext(os.path.basename(model))[0].replace("-textured", "")
os.makedirs(out_dir, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=model)
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]

# Centre the model on the origin, base at z 0, then turn it.
root = bpy.data.objects.new("root", None)
bpy.context.scene.collection.objects.link(root)
for o in bpy.context.scene.objects:
    if o.parent is None and o is not root:
        o.parent = root
bpy.context.view_layer.update()
pts = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
root.location = -Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
root.rotation_euler.z = math.radians(yaw)
for o in meshes:
    o.scale.y *= depth
bpy.context.view_layer.update()
pts = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
radius = max(Vector((p.x, p.y, p.z - (hi.z - lo.z) / 2)).length for p in pts)

# Starfall's isometric camera: 45 degrees round, 30 degrees down, orthographic.
scene = bpy.context.scene
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
scene.collection.objects.link(cam)
cam.data.type = "ORTHO"
cam.data.ortho_scale = radius * 2.1
elev, azim = math.radians(elev_deg), math.radians(azim_deg)
target = Vector((0, 0, (hi.z - lo.z) / 2))
d = radius * 4
cam.location = target + Vector((math.cos(elev) * math.sin(azim), -math.cos(elev) * math.cos(azim), math.sin(elev))) * d
cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
scene.camera = cam

for engine in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
    try:
        scene.render.engine = engine
        break
    except TypeError:
        continue
scene.render.resolution_x = scene.render.resolution_y = size
scene.render.film_transparent = True
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.view_settings.view_transform = "Standard"
scene.world = bpy.data.worlds.new("w")
scene.world.use_nodes = True
scene.world.node_tree.nodes["Background"].inputs[1].default_value = 0.0

# A sun from the upper left of the screen, so the left faces catch the light.
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
scene.collection.objects.link(sun)
sun.data.energy = 3.0
sun.rotation_euler = (math.radians(50), 0, math.radians(-100))


def base_texture(mat):
    for n in mat.node_tree.nodes:
        if n.type == "TEX_IMAGE":
            return n
    return None


images = {}


def restyle(mode):
    """flat: the texture as it is. toon: the texture times a two-step light (shadow 0.62, lit 1.0)."""
    for o in meshes:
        for slot in o.material_slots:
            mat = slot.material
            if mat is None:
                continue
            nt = mat.node_tree
            # Keep the image, not the node: removing nodes leaves Python's node references stale.
            if mat.name not in images:
                tex = base_texture(mat)
                images[mat.name] = tex.image if tex else None
            nt.nodes.clear()
            tex = None
            if images[mat.name]:
                tex = nt.nodes.new("ShaderNodeTexImage")
                tex.image = images[mat.name]
            out = nt.nodes.new("ShaderNodeOutputMaterial")
            emit = nt.nodes.new("ShaderNodeEmission")
            nt.links.new(emit.outputs[0], out.inputs[0])
            colour = tex.outputs[0] if tex else None
            if mode == "flat":
                if colour:
                    nt.links.new(colour, emit.inputs["Color"])
                continue
            diff = nt.nodes.new("ShaderNodeBsdfDiffuse")
            to_rgb = nt.nodes.new("ShaderNodeShaderToRGB")
            ramp = nt.nodes.new("ShaderNodeValToRGB")
            ramp.color_ramp.interpolation = "CONSTANT"
            ramp.color_ramp.elements[0].position = 0.0
            ramp.color_ramp.elements[0].color = (0.62, 0.6, 0.72, 1)  # cool shadow
            ramp.color_ramp.elements[1].position = 0.08
            ramp.color_ramp.elements[1].color = (1.0, 0.98, 0.94, 1)  # warm light
            mul = nt.nodes.new("ShaderNodeMix")
            mul.data_type = "RGBA"
            mul.blend_type = "MULTIPLY"
            mul.inputs["Factor"].default_value = 1.0
            nt.links.new(diff.outputs[0], to_rgb.inputs[0])
            nt.links.new(to_rgb.outputs["Color"], ramp.inputs["Fac"])
            if colour:
                nt.links.new(colour, mul.inputs["A"])
            nt.links.new(ramp.outputs["Color"], mul.inputs["B"])
            nt.links.new(mul.outputs["Result"], emit.inputs["Color"])


# Where the base sits in the frame, for post.py: the origin's pixel, and the base's side (the widest of the
# bottom 15% of the model, so a roof's overhang doesn't count) in pixels along the iso diagonal.
import json
import numpy as np
from bpy_extras.object_utils import world_to_camera_view

base_pts = []
for o in meshes:
    n = len(o.data.vertices)
    co = np.empty(n * 3, dtype=np.float32)
    o.data.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    mw = np.array(o.matrix_world)
    w = co @ mw[:3, :3].T + mw[:3, 3]
    base_pts.append(w[w[:, 2] < (hi.z - lo.z) * 0.15])
base = np.concatenate(base_pts)
side = float(max(np.ptp(base[:, 0]), np.ptp(base[:, 1])))
bpy.context.view_layer.update()
origin = world_to_camera_view(scene, cam, Vector((0, 0, 0)))
px_per_unit = size / cam.data.ortho_scale
meta = {
    "model": model, "yaw": yaw, "size": size,
    "anchor": [origin.x * size, (1 - origin.y) * size],
    "base_side_units": side,
    "base_diagonal_px": side * math.sqrt(2) * px_per_unit,
}
with open(os.path.join(out_dir, f"{name}.json"), "w") as f:
    json.dump(meta, f, indent=2)

files = []
for mode in ("flat", "toon"):
    restyle(mode)
    scene.render.filepath = os.path.join(out_dir, f"{name}__{mode}.png")
    bpy.ops.render.render(write_still=True)
    print("wrote", scene.render.filepath)
    files.append(os.path.abspath(scene.render.filepath))
print("BLENDER_KIT_RESULT " + json.dumps({"op": "render-iso", "name": name, "meta": meta, "files": files,
                                          "meta_file": os.path.abspath(os.path.join(out_dir, f"{name}.json"))}))
