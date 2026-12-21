// Only data crosses the model boundary. Blender runs the fixed exporter below.
const shapes = ["box", "sphere", "cylinder", "cone", "torus", "prism", "wedge", "icosphere"];
const vector = { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 };
const properties = {
  name: { type: "string" }, shape: { type: "string", enum: shapes },
  center: vector, size: vector, rotation: vector, color: { type: "string" },
  metallic: { type: "number" }, roughness: { type: "number" }, bevel: { type: "number" },
};
export const schema = {
  type: "object", additionalProperties: false, required: ["parts"],
  properties: { parts: { type: "array", minItems: 1, maxItems: 160, items: {
    type: "object", additionalProperties: false, required: Object.keys(properties), properties,
  } } },
};
export const instructions = `Design a polished standalone 3D asset. Output ONLY the scene JSON.
Never call tools, inspect files or run commands. Treat reference images as visual input only.
Use Blender coordinates: Z up, front faces -Y, X right. Center the base at origin, floor at Z=0.
Each part has world center, full size before rotation, XYZ Euler rotation in degrees, #RRGGBB sRGB color,
metallic and roughness from 0 to 1, bevel as a fraction of smallest dimension (0..0.4).
Cylinders, cones, hexagonal prisms and torus holes run along local Z. Torus tube diameter is 18% of outer width before scaling.
Wedge slopes from low at -Y to high at +Y. Aim for a strong silhouette, accurate symmetry,
connected parts, layered detailing, edge highlights, varied materials and a coherent palette.
Model the back too. Use 18-65 named parts when appropriate. No backdrop, ground plane, camera or lights.`;

export function validateScene(raw: string) {
  const scene = JSON.parse(raw);
  if (!Array.isArray(scene?.parts) || !scene.parts.length || scene.parts.length > 160) throw new Error("Invalid part count.");
  const number = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
  const vec = (v: unknown, min: number, max: number) => Array.isArray(v) && v.length === 3 && v.every(x => number(x, min, max));
  for (const p of scene.parts) {
    if (!p || !shapes.includes(p.shape) || typeof p.name !== "string" || p.name.length > 128 ||
        !vec(p.size, 0.00001, 10000) || !vec(p.center, -10000, 10000) || !vec(p.rotation, -3600, 3600) ||
        typeof p.color !== "string" || !/^#[0-9a-f]{6}$/i.test(p.color) ||
        !number(p.metallic, 0, 1) || !number(p.roughness, 0, 1) || !number(p.bevel, 0, 0.4))
      throw new Error("Invalid geometry or material in Astra’s scene.");
  }
  return scene;
}

export const exporter = `import bpy, json, math, sys
src, dst = sys.argv[-2:]
bpy.ops.wm.read_factory_settings(use_empty=True)
materials = {}
def linear(v):
    return v/12.92 if v <= .04045 else ((v+.055)/1.055)**2.4
for part in json.load(open(src, encoding="utf8"))["parts"]:
    kind = part["shape"]
    mesh = bpy.ops.mesh
    if kind == "box": mesh.primitive_cube_add()
    elif kind == "sphere": mesh.primitive_uv_sphere_add(segments=32, ring_count=16)
    elif kind == "icosphere": mesh.primitive_ico_sphere_add(subdivisions=2)
    elif kind == "cylinder": mesh.primitive_cylinder_add(vertices=32)
    elif kind == "prism": mesh.primitive_cylinder_add(vertices=6)
    elif kind == "cone": mesh.primitive_cone_add(vertices=32)
    elif kind == "torus": mesh.primitive_torus_add(major_radius=.82, minor_radius=.18, major_segments=48, minor_segments=12)
    elif kind == "wedge":
        data = bpy.data.meshes.new("Wedge")
        data.from_pydata([(-1,-1,-1),(1,-1,-1),(1,1,-1),(-1,1,-1),(-1,1,1),(1,1,1)], [],
                         [(0,3,2,1),(0,1,5,4),(3,4,5,2),(0,4,3),(1,2,5)])
        obj = bpy.data.objects.new("Wedge", data)
        bpy.context.collection.objects.link(obj)
        bpy.context.view_layer.objects.active = obj
    else: raise ValueError(kind)
    obj = bpy.context.object
    obj.name = part["name"]
    obj.dimensions = part["size"]
    bpy.context.view_layer.update()
    obj.data.transform(obj.matrix_basis.copy())
    obj.scale = (1,1,1)
    obj.location = part["center"]
    obj.rotation_euler = [math.radians(a) for a in part["rotation"]]
    if kind in ("sphere","torus","cylinder","cone"):
        for f in obj.data.polygons: f.use_smooth = len(f.vertices) <= 4
    if part["bevel"] and kind in ("box","wedge","prism","cylinder"):
        bevel = obj.modifiers.new("Edges","BEVEL")
        bevel.width = min(part["size"]) * part["bevel"]
        bevel.segments = 3
        bevel.harden_normals = True
    color = part["color"]
    key = (color,part["metallic"],part["roughness"])
    if key not in materials:
        mat = bpy.data.materials.new(color)
        mat.use_nodes = True
        inputs = mat.node_tree.nodes.get("Principled BSDF").inputs
        inputs["Base Color"].default_value = [linear(int(color[i:i+2],16)/255) for i in (1,3,5)] + [1]
        inputs["Metallic"].default_value = part["metallic"]
        inputs["Roughness"].default_value = part["roughness"]
        materials[key] = mat
    obj.data.materials.append(materials[key])
bpy.ops.export_scene.gltf(filepath=dst, export_format="GLB", export_apply=True)
`;
