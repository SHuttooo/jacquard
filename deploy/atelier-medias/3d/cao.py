#!/usr/bin/env python3
"""CAO par le code (build123d ou CadQuery) : exécute le script de l'agent, prend la pièce, l'exporte.

Le script doit définir une variable « resultat » (pièce build123d, Workplane/Shape CadQuery). À défaut, on prend la
dernière pièce créée (variables part, piece, result, r).
"""
import argparse, os, runpy, sys

a = argparse.ArgumentParser()
a.add_argument('--moteur', required=True); a.add_argument('--script', required=True)
a.add_argument('--nom', default='modele'); a.add_argument('--formats', default='stl')
o = a.parse_args()
os.makedirs('sorties', exist_ok=True)
ns = runpy.run_path(o.script, run_name='__main__')
piece = next((ns[k] for k in ('resultat', 'part', 'piece', 'result', 'r') if k in ns), None)
if piece is None:
    sys.exit('Le script doit définir une variable « resultat » (la pièce à exporter).')
formats = [f for f in o.formats.split(',') if f]
base = os.path.join('sorties', o.nom)
if o.moteur == 'build123d':
    import build123d as bd
    if hasattr(piece, 'part') and not isinstance(piece, bd.Shape): piece = piece.part   # BuildPart
    if 'stl' in formats or True: bd.export_stl(piece, base + '.stl')
    if 'step' in formats: bd.export_step(piece, base + '.step')
    if 'glb' in formats: bd.export_gltf(piece, base + '.glb', binary=True)
    bb = piece.bounding_box()
    print(f'Pièce : {bb.size.X:.2f} x {bb.size.Y:.2f} x {bb.size.Z:.2f} mm, volume {piece.volume:.1f} mm3')
else:
    import cadquery as cq
    from cadquery import exporters
    exporters.export(piece, base + '.stl')
    if 'step' in formats: exporters.export(piece, base + '.step')
    if 'glb' in formats:
        asm = cq.Assembly(); asm.add(piece); asm.save(base + '.glb')
    s = piece.val() if hasattr(piece, 'val') else piece
    bb = s.BoundingBox()
    print(f'Pièce : {bb.xlen:.2f} x {bb.ylen:.2f} x {bb.zlen:.2f} mm, volume {s.Volume():.1f} mm3')
