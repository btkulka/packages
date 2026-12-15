"""
blender-kit tool-web: a hand tool's web copy, laid out so every tool is held the same way.

    blender-kit tool-web <in.glb> <out.glb> [--length 0.8] [--grip 0.15] [--tex 512]

The tool is turned so its long axis runs along +Y with the handle's butt at the bottom and the head (or rod tip)
at the top: the long axis is the mesh's principal axis, and the butt is the end whose cross-section sits nearer
the axis on average for an axe or pickaxe (the head flares out sideways at the top), or for a rod the thicker end.
It is scaled to --length metres and its origin moved to the grip: --grip of the way up from the butt, on the
handle's centre line there. So in three.js a tool parented to a hand bone sits in the palm at (0,0,0) and points
along +Y; the app only turns it into the hand's frame (Starfall: src/v2/villagerActions.ts).
"""
import json
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:]
src, dst = argv[0], argv[1]
opt = dict(zip(argv[2::2], argv[3::2]))
length = float(opt.get("--length", 0.8))
grip = float(opt.get("--grip", 0.15))
tex = int(opt.get("--tex", 512))

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
bpy.ops.object.select_all(action="DESELECT")
for o in meshes:
    o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
if len(meshes) > 1:
    bpy.ops.object.join()
obj = bpy.context.view_layer.objects.active
obj.parent = None
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
for o in list(bpy.context.scene.objects):
    if o is not obj:
        bpy.data.objects.remove(o, do_unlink=True)

me = obj.data
co = np.empty(len(me.vertices) * 3, dtype=np.float64)
me.vertices.foreach_get("co", co)
co = co.reshape(-1, 3)
mean = co.mean(axis=0)
c = co - mean
_, _, vt = np.linalg.svd(c, full_matrices=False)
axis = vt[0]
t = c @ axis
perp = c - np.outer(t, axis)
r = np.linalg.norm(perp, axis=1)
lo, hi = t.min(), t.max()
band = (hi - lo) * 0.2
# The head end spreads wide (axe blade, pick, reel + float on a rod's upper half); the butt is a bare handle.
spread_lo = r[t < lo + band].mean()
spread_hi = r[t > hi - band].mean()
if spread_lo > spread_hi:
    axis = -axis
    t = -t
    lo, hi = -hi, -lo

# Rotate the long axis onto +Y.
a = Vector(axis.tolist()).normalized()
rot = a.rotation_difference(Vector((0, 0, 1)))  # Blender's up is Z; glTF export turns Z-up into three's Y-up
obj.data.transform(Matrix.Translation(-Vector(mean.tolist())))
obj.data.transform(rot.to_matrix().to_4x4())
co = np.empty(len(me.vertices) * 3, dtype=np.float64)
me.vertices.foreach_get("co", co)
co = co.reshape(-1, 3)
zmin, zmax = co[:, 2].min(), co[:, 2].max()
s = length / (zmax - zmin)
gz = zmin + (zmax - zmin) * grip
slab = co[np.abs(co[:, 2] - gz) < (zmax - zmin) * 0.03]
cx, cy = (slab[:, 0].mean(), slab[:, 1].mean()) if len(slab) else (0.0, 0.0)
obj.data.transform(Matrix.Translation(Vector((-cx, -cy, -gz))))
obj.data.transform(Matrix.Scale(s, 4))
me.update()

for img in bpy.data.images:
    if img.size[0] > tex:
        img.scale(tex, tex)

bpy.ops.export_scene.gltf(filepath=dst, export_format="GLB", export_image_format="JPEG", export_apply=True)
tool_tris = sum(len(p.vertices) - 2 for p in me.polygons)
print("TOOL", os.path.basename(dst), "length", length, "grip", grip, "tris", tool_tris)
print("BLENDER_KIT_RESULT " + json.dumps({"op": "tool-web", "out": os.path.abspath(dst), "length": length, "grip": grip,
                                          "tris": tool_tris}))
