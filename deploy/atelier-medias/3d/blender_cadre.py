# Blender sans écran : exécute le script de scène de l'agent, puis exporte (glb, stl, obj, blend) et rend un aperçu PNG
# avec la caméra de la scène (ou une caméra placée automatiquement). Usage :
#   blender -b --factory-startup -P blender_cadre.py -- --script scene.py --nom modele --formats glb --rendu 1
import bpy, sys, os, runpy, argparse
from mathutils import Vector
a = argparse.ArgumentParser(); a.add_argument('--script'); a.add_argument('--nom', default='scene'); a.add_argument('--formats', default='glb')
a.add_argument('--rendu', default='1'); a.add_argument('--echantillons', default='32')
o = a.parse_args(sys.argv[sys.argv.index('--') + 1:])
os.makedirs('sorties', exist_ok=True)
runpy.run_path(o.script, run_name='__main__')
base = os.path.join('sorties', o.nom)
f = o.formats.split(',')
if 'glb' in f: bpy.ops.export_scene.gltf(filepath=base + '.glb', export_format='GLB')
if 'stl' in f: bpy.ops.wm.stl_export(filepath=base + '.stl')
if 'obj' in f: bpy.ops.wm.obj_export(filepath=base + '.obj')
if 'blend' in f: bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(base + '.blend'))
s = bpy.context.scene
if o.rendu == '1':
    if not s.camera:
        objs = [x for x in s.objects if x.type == 'MESH']
        coins = [x.matrix_world @ Vector(c) for x in objs for c in x.bound_box] or [Vector((0, 0, 0))]
        centre = sum(coins, Vector()) / len(coins)
        taille = max((max(c[i] for c in coins) - min(c[i] for c in coins)) for i in range(3)) or 1
        cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); s.collection.objects.link(cam)
        cam.location = centre + Vector((1.6, -1.9, 1.3)) * taille
        cam.rotation_euler = (centre - cam.location).to_track_quat('-Z', 'Y').to_euler(); s.camera = cam
    if not any(x.type == 'LIGHT' for x in s.objects):
        l = bpy.data.objects.new('soleil', bpy.data.lights.new('soleil', 'SUN')); l.data.energy = 3; l.rotation_euler = (0.8, 0.2, 0.6); s.collection.objects.link(l)
    if s.render.engine not in ('CYCLES',): s.render.engine = 'CYCLES'
    s.cycles.device = 'CPU'; s.cycles.samples = min(int(o.echantillons), 256); s.cycles.use_denoising = True
    if s.render.resolution_x > 1920: s.render.resolution_x, s.render.resolution_y = 1920, int(1920 * s.render.resolution_y / s.render.resolution_x)
    s.render.resolution_percentage = 100
    s.render.filepath = os.path.abspath(base + '-apercu.png'); s.render.image_settings.file_format = 'PNG'
    bpy.ops.render.render(write_still=True)
