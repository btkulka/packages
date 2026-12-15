"""
blender-kit web-copy: a web-sized copy of a model (a Meshy GLB, 1-4M triangles) for a three.js scene.

    blender-kit web-copy <in.glb> <out.glb> --tris N [--depth K] [--tex 1024] [--rebake 1] [--draco 1]
    (inside Blender: blender -b --factory-startup -P web_copy.py -- <in.glb> <out.glb> [options])

Decimate (collapse, keeps UVs) down to about N triangles, optionally stretch front-to-back (--depth, the same
sizing tweak as render.py), shrink the base-colour texture, centre on the origin with the base at z 0, scale so
the footprint's widest side is 1 unit, and export GLB (Draco only with --draco 1; the v2 page has no Draco decoder). Models come from Meshy; this only makes a lighter copy.

--rebake 1: Meshy's texture atlas is in hundreds of small islands, so a plain decimation smears triangles across
island borders and the colour shows dark cracks. With --rebake the light mesh gets a fresh UV unwrap (Smart UV
Project) and the full-detail model's colour is baked onto it (Cycles, Diffuse colour, selected-to-active). Slower
(a minute or two) but clean. Used for the v2 props.
"""
import json
import os
import sys

import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
src, dst = argv[0], argv[1]
opt = dict(zip(argv[2::2], argv[3::2]))
tris = int(opt.get("--tris", 5000))
depth = float(opt.get("--depth", 1))
tex = int(opt.get("--tex", 1024))
rebake = opt.get("--rebake") == "1"

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
for o in meshes:
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
# Apply transforms so scale/depth bake into the mesh.
for o in meshes:
    o.scale.y *= depth  # Blender Y = glTF -Z: front-to-back
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

if rebake:
    # One mesh, then a full-detail twin to bake from.
    if len(meshes) > 1:
        bpy.ops.object.select_all(action="DESELECT")
        for o in meshes:
            o.select_set(True)
        bpy.context.view_layer.objects.active = meshes[0]
        bpy.ops.object.join()
        meshes = [bpy.context.view_layer.objects.active]
    high = meshes[0].copy()
    high.data = meshes[0].data.copy()
    bpy.context.scene.collection.objects.link(high)
    # Meshy splits vertices along every UV seam; weld them so the decimation can't open holes there.
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(meshes[0].data)
    size0 = max(meshes[0].dimensions)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=size0 * 0.0005)
    bm.to_mesh(meshes[0].data)
    bm.free()

total = sum(len(o.data.polygons) for o in meshes)
for o in meshes:
    o.data.calc_loop_triangles()
total_tris = sum(len(o.data.loop_triangles) for o in meshes)
ratio = min(1.0, tris / max(1, total_tris))
for o in meshes:
    m = o.modifiers.new("dec", "DECIMATE")
    m.decimate_type = "COLLAPSE"
    m.ratio = ratio
    m.use_collapse_triangulate = True
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.modifier_apply(modifier=m.name)

if rebake:
    low = meshes[0]
    bpy.ops.object.select_all(action="DESELECT")
    low.select_set(True)
    bpy.context.view_layer.objects.active = low
    while len(low.data.uv_layers):
        low.data.uv_layers.remove(low.data.uv_layers[0])
    low.data.uv_layers.new(name="UVMap")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.004)
    bpy.ops.object.mode_set(mode="OBJECT")
    img = bpy.data.images.new("baked", tex, tex)
    mat = bpy.data.materials.new("baked")
    mat.use_nodes = True
    nt = mat.node_tree
    node = nt.nodes.new("ShaderNodeTexImage")
    node.image = img
    nt.links.new(node.outputs[0], nt.nodes["Principled BSDF"].inputs["Base Color"])
    nt.nodes.active = node
    low.data.materials.clear()
    low.data.materials.append(mat)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 4
    scene.render.bake.use_selected_to_active = True
    size = max(low.dimensions)
    scene.render.bake.cage_extrusion = size * 0.02
    scene.render.bake.max_ray_distance = size * 0.06
    scene.render.bake.margin = 8
    high.select_set(True)
    low.select_set(True)
    bpy.context.view_layer.objects.active = low
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"})
    img.pack()
    bpy.data.objects.remove(high)

# Centre, base at 0, widest footprint side = 1.
pts = [o.matrix_world @ v.co for o in meshes for v in o.data.vertices]
lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
s = 1.0 / max(hi.x - lo.x, hi.y - lo.y)
off = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
for o in meshes:
    for v in o.data.vertices:
        v.co = (v.co - off) * s

for img in bpy.data.images:
    if img.size[0] > tex:
        img.scale(tex, tex)
        img.pack()

for o in meshes:
    o.data.calc_loop_triangles()
done = sum(len(o.data.loop_triangles) for o in meshes)
os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=dst, export_format="GLB", export_draco_mesh_compression_enable=opt.get("--draco") == "1",
                          export_image_format="JPEG", export_jpeg_quality=85)
print(f"WEBMODEL {dst} tris {total_tris} -> {done} size {(hi - lo) * s}")
print("BLENDER_KIT_RESULT " + json.dumps({"op": "web-copy", "out": os.path.abspath(dst), "tris_in": total_tris,
                                          "tris_out": done, "size": list((hi - lo) * s)}))
