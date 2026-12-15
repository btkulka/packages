"""
blender-kit sheet, the Blender half: render a mesh's look views (three-quarter, front, side, top with its vertex
colours or base-colour texture; two silhouettes), Workbench, orthographic. Ported from toejam's tools/mesh_sheet.py.

    blender -b --factory-startup -noaudio --python-exit-code 1 --python sheet_render.py -- <job.json>

The job: {"source": mesh path, "look": folder for the views, "model": name, "size": px}. Writes
<look>/<model>_<view>.png and <look>/<model>.manifest.json, and prints the manifest after BLENDER_KIT_RESULT.
sheet_compose.py (system Python with Pillow) lays the views out into one JPEG.
"""
import bpy, json, math, os, sys
from mathutils import Vector
job = json.load(open(sys.argv[-1], encoding='utf-8'))
src, folder, model = job['source'], job['look'], job['model']
os.makedirs(folder, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
if src.lower().endswith('.glb') or src.lower().endswith('.gltf'):
    bpy.ops.import_scene.gltf(filepath=src)
else:
    bpy.ops.wm.obj_import(filepath=src)
obs = [o for o in bpy.data.objects if o.type == 'MESH']
if not obs:
    raise SystemExit('no mesh in %s' % src)
tris = 0
pts = []
for ob in obs:
    me = ob.data
    me.calc_loop_triangles()
    tris += len(me.loop_triangles)
    mw = ob.matrix_world
    for v in me.vertices:
        pts.append(mw @ v.co)
lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
centre, radius = (lo + hi) / 2, max((hi - lo).length / 2, 1e-3)
has_col = any(len(ob.data.color_attributes) for ob in obs)
# A UV-textured mesh (TRELLIS's textured output): Workbench's Texture colour type draws each material's active image
# node, so make that the base colour image (the glTF importer leaves whichever it made last active).
has_tex = False
for ob in obs:
    for slot in ob.material_slots:
        mat = slot.material
        if not (mat and mat.use_nodes):
            continue
        for node in mat.node_tree.nodes:
            if node.type == 'BSDF_PRINCIPLED':
                for link in node.inputs['Base Color'].links:
                    if link.from_node.type == 'TEX_IMAGE':
                        mat.node_tree.nodes.active = link.from_node
                        has_tex = True
s = bpy.context.scene
s.render.engine = 'BLENDER_WORKBENCH'
s.render.resolution_x = s.render.resolution_y = job['size']
s.render.resolution_percentage = 100
s.render.image_settings.file_format = 'PNG'
s.view_settings.view_transform = 'Standard'
s.display.render_aa = '8'
if s.world is None:
    s.world = bpy.data.worlds.new('look')
sh = s.display.shading
cam = bpy.data.objects.new('look_cam', bpy.data.cameras.new('look_cam'))
s.collection.objects.link(cam)
cam.data.type = 'ORTHO'
cam.data.clip_start, cam.data.clip_end = radius * 0.01, radius * 10
s.camera = cam
VIEWS = [('three_quarter', 35, 25, False), ('front', 0, 8, False), ('side', 90, 8, False), ('top', 0, 89, False),
         ('silhouette_front', 0, 0, True), ('silhouette_side', 90, 0, True)]
paths = []
for name, az, el, sil in VIEWS:
    a, e = math.radians(az), math.radians(el)
    d = Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)))
    cam.location = centre + d * radius * 4
    cam.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
    rot = cam.rotation_euler.to_matrix()
    right, up = rot @ Vector((1, 0, 0)), rot @ Vector((0, 1, 0))
    ext = max(max(abs((p - centre).dot(right)) for p in pts), max(abs((p - centre).dot(up)) for p in pts), 1e-3)
    cam.data.ortho_scale = ext * 2 * 1.12
    if sil:
        sh.light, sh.color_type, sh.single_color = 'FLAT', 'SINGLE', (0.0, 0.0, 0.0)
        sh.show_cavity = sh.show_object_outline = sh.show_backface_culling = False
        s.world.color = (1.0, 1.0, 1.0)
    else:
        sh.light = 'STUDIO'
        sh.color_type = 'VERTEX' if has_col else ('TEXTURE' if has_tex else 'MATERIAL')
        sh.show_cavity, sh.cavity_type = True, 'WORLD'
        sh.show_object_outline, sh.show_backface_culling = True, False
        s.world.color = (0.05, 0.05, 0.055)
    s.render.filepath = os.path.join(folder, '%s_%s.png' % (model, name))
    bpy.ops.render.render(write_still=True)
    paths.append(s.render.filepath)
man = {'model': model, 'tris': tris, 'size': [hi.x - lo.x, hi.z - lo.z, hi.y - lo.y], 'files': [src], 'warnings': [],
       'views': paths, 'vertex_colors': has_col, 'textured': has_tex}
json.dump(man, open(os.path.join(folder, model + '.manifest.json'), 'w', encoding='utf-8'))
print('BLENDER_KIT_RESULT ' + json.dumps(man))
