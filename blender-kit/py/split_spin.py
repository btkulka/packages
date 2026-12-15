"""
blender-kit split-spin: separate a model's turning part (windmill sails, a waterwheel) into its own node so an app can spin it. A separation,
not remodelling: the web copy's loose pieces that lie wholly inside the part's volume are moved to an object named
"spin" whose origin sits on the axle; everything else stays in "body". Both keep the baked texture.

    blender-kit split-spin <in.glb> <out.glb> \
        --axis x|z --centre cx,cy,cz --radius R [--span a,b] [--minz z] [--miny y] [--maxdepth d] [--reach R --hub h]

Coordinates are the web copy's (glTF: x right, y up, z front, base at y 0). --axis is the axle's direction,
--centre a point on it, --radius the part's radius round it; --span limits the extent along the axle; --minz keeps
only pieces in front of a plane (for sails standing proud of a tower), --miny only pieces above a height; --maxdepth drops pieces thicker than this
across the part's plane (sails are flat; tower bits are not). Prints what moved.
"""
import json
import os
import sys

import bmesh
import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
src, dst = argv[0], argv[1]
opt = dict(zip(argv[2::2], argv[3::2]))
axis = opt.get("--axis", "z")
cx, cy, cz = map(float, opt["--centre"].split(","))
radius = float(opt["--radius"])
span = tuple(map(float, opt["--span"].split(","))) if "--span" in opt else None
minz = float(opt["--minz"]) if "--minz" in opt else None
miny = float(opt["--miny"]) if "--miny" in opt else None
maxdepth = float(opt["--maxdepth"]) if "--maxdepth" in opt else None
# --reach R: a piece must reach at least R from the axle (an arm or blade) or stay within --hub of it (the hub
# itself); drops tower/facade bits that happen to sit inside the disc.
reach = float(opt["--reach"]) if "--reach" in opt else None
hub = float(opt.get("--hub", 0.07))
# Pieces with fewer verts than this skip the reach test (decimation's thin slivers of a spar near the hub).
small = int(opt.get("--small", 0))

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
body = [o for o in bpy.context.scene.objects if o.type == "MESH"][0]
bpy.context.view_layer.objects.active = body
body.select_set(True)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def gl(v):
    """Blender co -> glTF (x, y up, z front)."""
    return Vector((v.x, v.z, -v.y))


bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_mode(type="VERT")
bpy.ops.mesh.select_all(action="DESELECT")
bm = bmesh.from_edit_mesh(body.data)
bm.verts.ensure_lookup_table()
seen = set()
moved = 0
pieces = 0
for v in bm.verts:
    if v.index in seen:
        continue
    stack, comp = [v], []
    seen.add(v.index)
    while stack:
        a = stack.pop()
        comp.append(a)
        for e in a.link_edges:
            b = e.other_vert(a)
            if b.index not in seen:
                seen.add(b.index)
                stack.append(b)
    pts = [gl(c.co) for c in comp]
    inside = True
    maxr = 0.0
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    for p in pts:
        if axis == "x":
            r = ((p.y - cy) ** 2 + (p.z - cz) ** 2) ** 0.5
            along = p.x
        else:
            r = ((p.x - cx) ** 2 + (p.y - cy) ** 2) ** 0.5
            along = p.z
        maxr = max(maxr, r)
        if r > radius or (span and not (span[0] <= along <= span[1])) or (minz is not None and p.z < minz) or (miny is not None and p.y < miny):
            inside = False
            break
    if inside and reach is not None and hub < maxr < reach and len(comp) >= small:
        inside = False
    if inside and maxdepth is not None:
        depth = (hi.z - lo.z) if axis == "z" else (hi.x - lo.x)
        if depth > maxdepth:
            inside = False
    if inside:
        for c in comp:
            c.select_set(True)
        moved += len(comp)
        pieces += 1
bm.select_flush_mode()
bmesh.update_edit_mesh(body.data)
bpy.ops.mesh.separate(type="SELECTED")
bpy.ops.object.mode_set(mode="OBJECT")
spin = [o for o in bpy.context.scene.objects if o.type == "MESH" and o is not body][0]
body.name, spin.name = "body", "spin"
# Origin on the axle (glTF centre -> Blender (x, -z, y)).
bpy.context.scene.cursor.location = (cx, -cz, cy)
bpy.ops.object.select_all(action="DESELECT")
spin.select_set(True)
bpy.context.view_layer.objects.active = spin
bpy.ops.object.origin_set(type="ORIGIN_CURSOR")
bpy.ops.export_scene.gltf(filepath=dst, export_format="GLB", export_image_format="JPEG", export_jpeg_quality=85)
print(f"SPLIT moved {pieces} pieces / {moved} verts into 'spin' (axis {axis}, centre {cx},{cy},{cz})")
print("BLENDER_KIT_RESULT " + json.dumps({"op": "split-spin", "out": os.path.abspath(dst), "pieces": pieces, "verts": moved,
                                          "axis": axis, "centre": [cx, cy, cz]}))
