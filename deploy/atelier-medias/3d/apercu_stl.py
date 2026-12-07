# Blender sans écran : rendu d'aperçu (PNG) d'un fichier STL, cadré automatiquement. Usage : blender -b -P apercu_stl.py -- in.stl out.png
import bpy, sys, math
from mathutils import Vector
src, dest = sys.argv[sys.argv.index('--') + 1:][:2]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.stl_import(filepath=src)
obj = bpy.context.selected_objects[0]
mat = bpy.data.materials.new('matiere'); mat.use_nodes = True
bsdf = mat.node_tree.nodes['Principled BSDF']; bsdf.inputs['Base Color'].default_value = (0.32, 0.55, 0.85, 1); bsdf.inputs['Roughness'].default_value = 0.45
obj.data.materials.append(mat)
coins = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
centre = sum(coins, Vector()) / 8
taille = max((max(c[i] for c in coins) - min(c[i] for c in coins)) for i in range(3)) or 1
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); bpy.context.scene.collection.objects.link(cam)
cam.location = centre + Vector((1.6, -1.9, 1.3)) * taille
cam.rotation_euler = (centre - cam.location).to_track_quat('-Z', 'Y').to_euler()
cam.data.lens = 50
bpy.context.scene.camera = cam
for pos, puissance in (((2, -2, 3), 3.0), ((-3, 1, 2), 1.2)):
    l = bpy.data.objects.new('l', bpy.data.lights.new('l', 'SUN')); l.data.energy = puissance
    l.rotation_euler = (Vector((0, 0, 0)) - Vector(pos)).to_track_quat('-Z', 'Y').to_euler(); bpy.context.scene.collection.objects.link(l)
w = bpy.data.worlds.new('w'); w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (0.93, 0.94, 0.96, 1); bpy.context.scene.world = w
s = bpy.context.scene
s.render.engine = 'CYCLES'; s.cycles.device = 'CPU'; s.cycles.samples = 24; s.cycles.use_denoising = True
s.render.resolution_x, s.render.resolution_y = 1024, 768
s.render.filepath = dest; s.render.image_settings.file_format = 'PNG'
bpy.ops.render.render(write_still=True)
