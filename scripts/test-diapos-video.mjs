// Vidéos dans les présentations (01/12/2026, oral d'anglais : « mes vidéos de stage dans le PowerPoint »).
//   A. Moteur de diapos : « video: » sur une diapo image / image_texte, aperçu, contrôles (introuvable, format, sans aperçu).
//   B. Écriture .pptx : la vidéo est DANS le fichier (ppt/media), jouable (p:videoFile), avec son aperçu.
//   C. Atelier (s'il répond) : conversion complète .diapos.yaml → .pptx et rendu LibreOffice de toutes les diapos.
import { mkdtempSync, writeFileSync, mkdirSync, realpathSync, copyFileSync, readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { lireSource } from '../server/bureautique.mjs';
import { ecrirePptx } from '../server/bureautique-pptx.mjs';
import { lireZip } from '../server/bureautique-zip.mjs';
import { santeAtelier } from '../server/atelier.mjs';

const FIX = join(resolve(dirname(fileURLToPath(import.meta.url))), 'fixtures');
let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 400)}` : ''); } };
const titre = t => console.log(`\n== ${t}`);
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'jacquard-diapos-video-')));
mkdirSync(join(dir, 'img'), { recursive: true });
copyFileSync(join(FIX, 'video-courte.mp4'), join(dir, 'img', 'accostage.mp4'));
copyFileSync(join(FIX, 'video-courte.png'), join(dir, 'img', 'accostage.png'));
writeFileSync(join(dir, 'img', 'film.avi'), readFileSync(join(FIX, 'video-courte.mp4')));
const yaml = `theme: marine
pied: "Prénom Nom · Stage"
diapos:
  - mise_en_page: titre
    titre: Teaching a robot to dock
  - mise_en_page: image
    titre: The final docking, live
    video: img/accostage.mp4
    apercu: img/accostage.png
    legende: Final approach (real robot)
  - mise_en_page: image_texte
    titre: Obstacle avoidance
    points: [Lidar sees the box, The planner goes around]
    video: img/accostage.mp4
  - mise_en_page: image
    titre: Missing video
    video: img/absente.mp4
  - mise_en_page: image
    titre: Old format
    video: img/film.avi
    image: img/accostage.png
`;
writeFileSync(join(dir, 'oral.diapos.yaml'), yaml);

titre('A. Moteur de diapos');
const src = lireSource(join(dir, 'oral.diapos.yaml'), { racines: [dir] });
const d = src.diapos.diapos;
const v2 = d[1].elements.find(e => e.type === 'video');
vrai(!!v2 && v2.ext === 'mp4' && v2.donnees.length > 1000 && v2.apercu?.format === 'png', 'diapo 2 : vidéo embarquée avec son aperçu', JSON.stringify(d[1].elements.map(e => e.type)));
vrai(Math.abs(v2.w / v2.h - 320 / 180) < 0.02, 'cadre de la vidéo aux proportions de l’aperçu (16:9)', `${v2.w}x${v2.h}`);
const c = src.controles;
vrai(c.some(x => x.diapo === 3 && /sans aperçu/.test(x.quoi)) && d[2].elements.some(e => e.type === 'video'), 'diapo 3 (image_texte) : vidéo placée, contrôle « sans aperçu » (vignette à faire)', JSON.stringify(c));
vrai(c.some(x => x.diapo === 4 && x.niveau === 'rouge' && /introuvable/.test(x.quoi)) && !d[3].elements.some(e => e.type === 'video'), 'diapo 4 : vidéo introuvable → contrôle rouge, rien d’embarqué');
vrai(c.some(x => x.diapo === 5 && /\.avi/.test(x.quoi) && /MP4/.test(x.quoi)), 'diapo 5 : .avi → conseil de convertir en MP4');
vrai(!c.some(x => /aucune image/.test(x.quoi)), 'une présentation avec des vidéos n’est pas « sans image »');
const hors = lireSource(join(dir, 'oral.diapos.yaml'), { racines: [join(dir, 'img', 'autre')] });
vrai(hors.controles.some(x => x.diapo === 2 && /hors des dossiers autorisés/.test(x.quoi)), 'vidéo hors des dossiers autorisés : refusée');

titre('B. Écriture .pptx');
const buf = await ecrirePptx(src.diapos, { titre: 'Oral' });
const z = lireZip(buf);
const noms = z.noms ? z.noms() : Object.keys(z.fichiers || {});
const medias = noms.filter(n => /^ppt\/media\/.*\.mp4$/i.test(n));
vrai(medias.length >= 1, `vidéo(s) dans le fichier : ${medias.join(', ')}`, noms.join(' '));
const s2 = z.texte('ppt/slides/slide2.xml');
vrai(/videoFile/.test(s2) && /r:link/.test(s2 + ''), 'diapo 2 : lecteur vidéo PowerPoint (p:videoFile)', s2.slice(0, 300));
vrai(buf.length > 10000 && buf.length < 400000, `taille du .pptx raisonnable (${Math.round(buf.length / 1024)} Ko)`);

titre('C. Atelier (rendu réel)');
if (!(await santeAtelier()).ok) console.log('  (atelier injoignable : partie sautée)');
else {
  const { convertirFichier, verifier } = await import('../server/bureautique.mjs');
  const r = await convertirFichier(join(dir, 'oral.diapos.yaml'), 'pptx', { racines: [dir] });
  vrai(r.donnees?.length > 10000 && lireZip(r.donnees).noms().some(n => /^ppt\/media\/.*\.mp4$/i.test(n)), `conversion .diapos.yaml → .pptx avec la vidéo dedans (${Math.round((r.donnees?.length || 0) / 1024)} Ko, ${r.outil})`);
  const v = await verifier(r.donnees, 'pptx', { toutes: true });
  vrai(v.pages === 5 && v.pages_png?.length === 5 && !!v.planche, `LibreOffice ouvre le .pptx avec ses vidéos : ${v.pages} diapos rendues, planche ${v.planche ? 'faite' : 'absente'}`, JSON.stringify(v).slice(0, 300));
}
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
