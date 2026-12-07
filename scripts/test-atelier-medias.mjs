// Atelier médias (lots B, C, D du 30/11/2026) : PDF, diagrammes, vidéo, sous-titres, images, motion design, 3D.
//   A. Sans atelier : outils MCP (différés, mode d'emploi complet), catalogue des capacités dans le prompt (stable),
//      bibliothèque (rôle designer, skills, capacités par rôle), garde (outils connus).
//   B. Aller-retour RÉEL avec l'atelier du NAS (conteneurs atelier-*) : chaque outil sur un petit fichier de test, via
//      l'API des agents d'un serveur d'essai ; fichiers écrits dans le projet, jamais d'écrasement, aperçu désigné.
//   C. Sécurité : chemins hors projet refusés, jeton exigé par la passerelle, services internes invisibles du réseau de
//      Jacquard (donc du bac à sable des agents).
// Usage (sur le NAS, dans un conteneur jacquard:local relié au réseau nas_bac) :
//   ATELIER_JETON_FICHIER=/home/node/.jacquard/atelier-jeton.txt node scripts/test-atelier-medias.mjs
// Sans atelier joignable, la partie B est SAUTÉE (ATELIER_EXIGE=1 : échec).
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync, readdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0, saute = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 600)}` : ''); } };
const titre = t => console.log(`\n== ${t}`);
const NOMS = ['pdf_operation', 'diagramme', 'video_monter', 'sous_titrer', 'image_traiter', 'animation_rendre', 'modele_3d'];

// ====================================== A. Sans atelier ======================================
titre('A1. Outils MCP : différés, catalogue de chercher_outil, mode d’emploi complet avec exemples');
function rpc(role, msgs, env = {}) {
  return new Promise(fin => {
    const p = spawn(process.execPath, [join(ROOT, 'server', 'mcp.mjs')], { env: { ...process.env, JACQUARD_ROLE: role, JACQUARD_URL: 'http://127.0.0.1:1', JACQUARD_TOKEN: 'x', ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
    const rep = {}; let buf = '';
    const stop = () => { try { p.kill(); } catch {} fin(rep); };
    p.stdout.on('data', d => { buf += d; const l = buf.split('\n'); buf = l.pop(); for (const x of l) { try { const m = JSON.parse(x); rep[m.id] = m; if (Object.keys(rep).length === msgs.length) stop(); } catch {} } });
    for (const m of msgs) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
    setTimeout(stop, 10000);
  });
}
{
  const r = await rpc('fil', [{ id: 1, method: 'initialize', params: {} }, { id: 2, method: 'tools/list' }, { id: 3, method: 'tools/call', params: { name: 'chercher_outil', arguments: { noms: NOMS } } }, { id: 4, method: 'tools/call', params: { name: 'chercher_outil', arguments: { recherche: 'sous-titres vidéo' } } }]);
  const liste = r[2]?.result?.tools || [];
  const ch = liste.find(t => t.name === 'chercher_outil');
  vrai(NOMS.every(n => !liste.some(t => t.name === n)), 'fil : les 7 outils de l’atelier ne sont pas listés en entier (socle léger)', liste.map(t => t.name).join(','));
  vrai(ch && NOMS.every(n => ch.description.includes(n)), 'fil : chercher_outil annonce les 7 outils dans son catalogue', ch?.description);
  const fiches = r[3]?.result?.content?.[0]?.text || '';
  vrai(NOMS.every(n => fiches.includes(`## ${n}`)) && (fiches.match(/Exemple/g) || []).length >= 7, 'chercher_outil rend le mode d’emploi complet des 7 outils, avec exemples', fiches.slice(0, 300));
  vrai(/## sous_titrer/.test(r[4]?.result?.content?.[0]?.text || ''), 'chercher_outil (recherche « sous-titres vidéo ») trouve sous_titrer', r[4]?.result?.content?.[0]?.text?.slice(0, 200));
  for (const role of ['patron', 'code', 'pilote']) {
    const x = await rpc(role, [{ id: 1, method: 'initialize', params: {} }, { id: 2, method: 'tools/list' }]);
    const c = (x[2]?.result?.tools || []).find(t => t.name === 'chercher_outil');
    vrai(c && NOMS.every(n => c.description.includes(n)), `${role} : les outils de l’atelier sont disponibles`);
  }
  const co = await rpc('coordination', [{ id: 1, method: 'initialize', params: {} }, { id: 2, method: 'tools/list' }]);
  const tous = JSON.stringify(co[2]?.result?.tools || []);
  vrai(!NOMS.some(n => tous.includes(`"${n}"`) || tous.includes(` ${n},`) || tous.includes(` ${n}.`)), 'coordinateur : pas d’outils d’atelier (il délègue)');
  const appel = await rpc('fil', [{ id: 1, method: 'initialize', params: {} }, { id: 2, method: 'tools/call', params: { name: 'utiliser_outil', arguments: { nom: 'diagramme', arguments: { langage: 'mermaid', source: 'flowchart LR\nA-->B', inconnu: 1 } } } }]);
  vrai(/inconnu/.test(appel[2]?.result?.content?.[0]?.text || ''), 'utiliser_outil diagramme : argument inconnu refusé avant tout appel', appel[2]?.result?.content?.[0]?.text);
}

titre('A2. Catalogue des capacités dans le socle de l’agent (prompt système stable)');
const { blocCatalogue, confAtelier } = await imp('atelier-medias.mjs');
{
  const caps = confAtelier(ROOT).capacites;
  vrai(caps.length >= 8 && NOMS.every(n => caps.some(c => c.outil === n)) && caps.some(c => c.outil === 'convertir_document'), `config/atelier.yaml : ${caps.length} capacités, une par outil (convertir_document du lot A compris)`);
  const b = blocCatalogue(ROOT), b2 = blocCatalogue(ROOT), bc = blocCatalogue(ROOT, { coordinateur: true });
  vrai(b === b2 && b.length < 3200, `bloc stable d’un appel à l’autre et court (${b.length} caractères)`);
  for (const [mot, outil] of [['PDF', 'convertir_document'], ['sous-titrer', 'sous_titrer'], ['schémas', 'diagramme'], ['retirer le fond', 'image_traiter'], ['motion design', 'animation_rendre'], ['3D', 'modele_3d'], ['monter des vidéos', 'video_monter'], ['éditer des PDF', 'pdf_operation']])
    vrai(b.split('\n').some(l => l.includes(mot) && l.includes(`→ ${outil}`)), `ligne « ${mot} → ${outil} »`);
  vrai(/chercher_outil/.test(b) && /utiliser_outil/.test(b), 'le bloc dit comment charger le mode d’emploi (chercher_outil) et appeler (utiliser_outil)');
  vrai(/délègue/.test(bc) && /designer/.test(bc), 'variante du coordinateur : il délègue (rôle designer, rédacteur…)');
  const src = readFileSync(join(ROOT, 'server', 'contexte.mjs'), 'utf8');
  vrai(/blocCatalogue\(root/.test(src), 'contexte.systemPrompt ajoute le catalogue au prompt système (pas au message : préfixe en cache)');
}

titre('A3. Bibliothèque : rôle designer, skills de l’atelier, capacités par rôle');
{
  const { chargerRoles } = await imp('roles.mjs');
  const { verifierSkillsIntegrees, chercherCapacites } = await imp('catalogue.mjs');
  const { roles, erreurs } = chargerRoles(ROOT);
  const d = roles.find(r => r.id === 'designer');
  vrai(d && !erreurs.some(e => /designer/.test(JSON.stringify(e))), 'rôle designer chargé sans erreur', JSON.stringify(erreurs).slice(0, 300));
  for (const s of ['atelier-pdf-diagrammes', 'atelier-video', 'atelier-images', 'motion-design', 'blender-3d']) vrai(existsSync(join(ROOT, 'plugin', 'skills', s, 'SKILL.md')), `skill ${s} présente`);
  const bad = verifierSkillsIntegrees(ROOT);
  vrai(!bad.length, 'skills intégrées : contrôles de sécurité passés', JSON.stringify(bad));
  vrai(d?.skills?.includes('motion-design') && d?.skills?.includes('atelier-video'), 'designer lié aux skills médias');
  vrai(chercherCapacites({ role: 'designer' }).length >= 5, 'bibliotheque › outils : capacités du designer');
  vrai(chercherCapacites({ role: 'redacteur' }).some(c => c.outil === 'convertir_document'), 'bibliotheque › outils : le rédacteur a convertir_document');
  vrai(chercherCapacites({ q: 'sous-titres' }).some(c => c.outil === 'sous_titrer'), 'recherche « sous-titres » → sous_titrer');
  const a = roles.find(r => r.id === 'architecte'), doc = roles.find(r => r.id === 'documentaliste');
  vrai((doc?.droits?.outils_jacquard || []).includes('pdf_operation'), 'rôle restreint : documentaliste → pdf_operation');
}

titre('A4. Garde : outils connus (sinon refusés) ; action serveur relue');
{
  const g = readFileSync(join(ROOT, 'server', 'garde.mjs'), 'utf8');
  const connus = new Set((g.match(/const OUTILS_JACQUARD = new Set\(\('([^']+)'\)/) || [])[1]?.split(' ') || []);
  vrai([...NOMS, 'convertir_document'].every(n => connus.has(n)), 'les outils de l’atelier sont classés dans le garde (noyau)', [...NOMS, 'convertir_document'].filter(n => !connus.has(n)).join(','));
  const ra = readFileSync(join(ROOT, 'server', 'routes-agents.mjs'), 'utf8');
  vrai(/case 'atelier':/.test(ra) && /sensible/.test(ra.slice(ra.indexOf("case 'atelier':"), ra.indexOf("case 'atelier':") + 600)), 'action /api/agent/atelier : projets sensibles exclus');
}

// ====================================== B. Aller-retour réel ======================================
const URL_AT = process.env.JACQUARD_MEDIAS_URL || 'http://atelier-medias:8790';
let JETON = process.env.JACQUARD_MEDIAS_JETON || '';
try { if (!JETON && process.env.ATELIER_JETON_FICHIER) JETON = readFileSync(process.env.ATELIER_JETON_FICHIER, 'utf8').trim(); } catch {}
let joignable = false;
try { joignable = (await fetch(URL_AT + '/sante', { signal: AbortSignal.timeout(4000) })).ok; } catch {}
let srv = null;
const dir = mkdtempSync(join(tmpdir(), 'jacquard-atelier-'));
const PORT = '7811', U_ = `http://127.0.0.1:${PORT}`, TOKEN = 'jeton-test-atelier';
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(U_ + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
const outil = async (nom, args, projet, delai = 900) => { const t0 = Date.now(); const r = await fetch(`${U_}/api/agent/atelier`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify({ ...args, outil: nom, _project: projet, _thread: '' }), signal: AbortSignal.timeout(delai * 1000) }); const j = await r.json().catch(() => ({})); j._code = r.status; j._s = ((Date.now() - t0) / 1000).toFixed(1); return j; };
const taille = p => { try { return statSync(p).size; } catch { return 0; } };

if (!joignable || !JETON) {
  titre(`B. Aller-retour réel : SAUTÉ (atelier ${joignable ? 'joignable mais jeton absent' : 'injoignable : ' + URL_AT})`);
  saute++;
  if (process.env.ATELIER_EXIGE === '1') vrai(false, 'atelier exigé (ATELIER_EXIGE=1)');
} else try {
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, HOME: dir, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_MEDIAS_URL: URL_AT, JACQUARD_MEDIAS_JETON: JETON }, stdio: ['ignore', 'ignore', process.env.ATELIER_VERBEUX ? 'inherit' : 'ignore'] });
  await attendreServeur(U_ + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const p = (await f('/api/projects', { method: 'POST', body: { name: 'Essai atelier', rediger: false } })).project;
  const PR = join(dir, 'projets', p.id);
  mkdirSync(join(PR, 'entrees'), { recursive: true });
  // Petits fichiers de test : deux PDF minimaux écrits à la main, une source de diagramme, la voix de test.
  const pdf = t => { const o = [`<</Type/Catalog/Pages 2 0 R>>`, `<</Type/Pages/Kids[3 0 R]/Count 1>>`, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>`, null, `<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>`];
    const flux = `BT /F1 24 Tf 40 100 Td (${t}) Tj ET`; o[3] = `<</Length ${flux.length}>>\nstream\n${flux}\nendstream`;
    let s = '%PDF-1.4\n'; const off = []; o.forEach((x, i) => { off.push(s.length); s += `${i + 1} 0 obj\n${x}\nendobj\n`; });
    const x = s.length; s += `xref\n0 ${o.length + 1}\n0000000000 65535 f \n${off.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${o.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`; return s; };
  writeFileSync(join(PR, 'entrees', 'page-a.pdf'), pdf('Page A')); writeFileSync(join(PR, 'entrees', 'page-b.pdf'), pdf('Page B'));
  writeFileSync(join(PR, 'entrees', 'archi.mmd'), 'flowchart LR\n  PC[PC Windows] -->|SSH| NAS[(NAS)]\n  NAS --> J[Jacquard] --> A[Atelier]\n');
  const voix = join(ROOT, 'scripts', 'fixtures', 'parole-fr.mp3');
  if (existsSync(voix)) copyFileSync(voix, join(PR, 'entrees', 'parole-fr.mp3'));

  titre('B1. PDF (Stirling-PDF, OCRmyPDF)');
  let r = await outil('pdf_operation', { action: 'fusionner', fichiers: ['entrees/page-a.pdf', 'entrees/page-b.pdf'], dossier_sortie: 'sorties' }, p.id);
  vrai(r.ok && r.fichiers?.[0] === 'sorties/page-a-fusion.pdf' && taille(join(PR, r.fichiers[0])) > 500 && r.affiche === r.fichiers[0], `fusionner 2 PDF → ${r.fichiers?.[0]} (${r._s} s), ouvert dans l’aperçu`, JSON.stringify(r));
  { const t = existsSync(join(PR, 'sorties', 'page-a-fusion.pdf')) ? readFileSync(join(PR, 'sorties', 'page-a-fusion.pdf'), 'latin1') : ''; vrai((t.match(/\/Type\s*\/Page[^s]/g) || []).length === 2, 'le PDF fusionné a 2 pages', (t.match(/\/Type\s*\/Page[^s]/g) || []).length); }
  r = await outil('pdf_operation', { action: 'ocr', fichiers: ['sorties/page-a-fusion.pdf'] }, p.id);
  vrai(r.ok && r.fichiers?.[0]?.endsWith('-ocr.pdf') && taille(join(PR, r.fichiers[0])) > 500, `OCR (OCRmyPDF) → ${r.fichiers?.[0]} (${r._s} s)`, JSON.stringify(r));
  r = await outil('pdf_operation', { action: 'en_images', fichiers: ['entrees/page-a.pdf'], dpi: 72, dossier_sortie: 'sorties' }, p.id);
  vrai(r.ok && r.fichiers?.some(x => /\.png$/.test(x)), `PDF → images (${r.fichiers?.length} fichier(s), ${r._s} s)`, JSON.stringify(r));

  titre('B2. Diagramme (Kroki : Mermaid, D2, Graphviz)');
  r = await outil('diagramme', { langage: 'mermaid', fichier: 'entrees/archi.mmd', nom: 'architecture', dossier_sortie: 'sorties' }, p.id);
  vrai(r.ok && r.fichiers?.includes('sorties/architecture.svg') && r.affiche === 'sorties/architecture.png' && taille(join(PR, 'sorties/architecture.png')) > 2000, `Mermaid → SVG + PNG, PNG dans l’aperçu (${r._s} s)`, JSON.stringify(r));
  vrai(existsSync(join(PR, 'sorties/architecture.svg')) && /<svg/.test(readFileSync(join(PR, 'sorties/architecture.svg'), 'utf8')), 'le SVG est un vrai SVG');
  { const s = existsSync(join(PR, 'sorties/architecture.svg')) ? readFileSync(join(PR, 'sorties/architecture.svg'), 'utf8') : '';
    vrai(!/<foreignObject/.test(s) && /<text[\s>][\s\S]*Jacquard/.test(s), 'Mermaid : étiquettes en <text> SVG (le PNG montre le texte, rsvg ne dessine pas le HTML)', `${(s.match(/<foreignObject/g) || []).length} foreignObject`); }
  r = await outil('diagramme', { langage: 'mermaid', source: "%%{init: {'theme':'base','themeVariables':{'primaryColor':'#dbe4f3'}}}%%\nclassDiagram\n class Robot {\n +docker()\n }", nom: 'classes', dossier_sortie: 'sorties' }, p.id);
  { const s = existsSync(join(PR, 'sorties/classes.svg')) ? readFileSync(join(PR, 'sorties/classes.svg'), 'utf8') : '';
    vrai(r.ok && !/<foreignObject/.test(s) && /#dbe4f3/i.test(s), 'Mermaid avec thème de l’agent : thème gardé, texte en SVG', `${(s.match(/<foreignObject/g) || []).length} foreignObject`); }
  const r2 = await outil('diagramme', { langage: 'mermaid', fichier: 'entrees/archi.mmd', nom: 'architecture', dossier_sortie: 'sorties' }, p.id);
  vrai(r2.ok && r2.fichiers?.includes('sorties/architecture-2.svg') && taille(join(PR, 'sorties/architecture.svg')) > 0, 'jamais d’écrasement : la seconde sortie devient architecture-2.svg', JSON.stringify(r2.fichiers));
  r = await outil('diagramme', { langage: 'd2', source: 'nas -> jacquard: SSH\njacquard -> atelier', nom: 'd2', dossier_sortie: 'sorties' }, p.id);
  vrai(r.ok && r.fichiers?.includes('sorties/d2.png'), `D2 → PNG (${r._s} s)`, JSON.stringify(r));
  r = await outil('diagramme', { langage: 'graphviz', source: 'digraph { a -> b -> c }', nom: 'graphe', dossier_sortie: 'sorties' }, p.id);
  vrai(r.ok && r.fichiers?.includes('sorties/graphe.png'), `Graphviz → PNG (${r._s} s)`, JSON.stringify(r));
  r = await outil('diagramme', { langage: 'mermaid', source: 'flowchart LR\n A--> --> B[', dossier_sortie: 'sorties' }, p.id);
  vrai(!r.ok && r._code === 422 && /Kroki/.test(r.error || ''), 'erreur de syntaxe : message clair (à corriger par l’agent)', JSON.stringify(r).slice(0, 300));

  titre('B3. Image (rembg, libvips, ImageMagick)');
  r = await outil('image_traiter', { action: 'retirer_fond', fichiers: ['sorties/architecture.png'], dossier_sortie: 'sorties' }, p.id);
  vrai(r.ok && r.fichiers?.[0] === 'sorties/architecture-detoure.png' && taille(join(PR, r.fichiers[0])) > 1000, `retirer le fond → PNG transparent (${r._s} s)`, JSON.stringify(r));
  r = await outil('image_traiter', { action: 'redimensionner', fichiers: ['sorties/architecture.png'], largeur: 400, dossier_sortie: 'sorties' }, p.id);
  vrai(r.ok && taille(join(PR, r.fichiers?.[0] || 'x')) > 500, `redimensionner (vips) → ${r.fichiers?.[0]}`, JSON.stringify(r));
  r = await outil('image_traiter', { action: 'convertir', fichiers: ['sorties/architecture.png'], format: 'webp', dossier_sortie: 'sorties' }, p.id);
  vrai(r.ok && r.fichiers?.[0]?.endsWith('.webp'), `convertir en webp (ImageMagick) → ${r.fichiers?.[0]}`, JSON.stringify(r));
  r = await outil('image_traiter', { action: 'convertir', fichiers: ['sorties/architecture.png', 'sorties/d2.png', 'sorties/graphe.png'], format: 'jpg', dossier_sortie: 'sorties' }, p.id);
  vrai(r.ok && r.fichiers?.filter(x => x.endsWith('.jpg')).length === 3, `convertir 3 fichiers d'un coup → ${r.fichiers?.length} sorties (un appel à l'atelier par fichier)`, JSON.stringify(r).slice(0, 400));
  r = await outil('image_traiter', { action: 'magick', fichiers: ['sorties/architecture.png'], options: ['@/etc/passwd'] }, p.id);
  vrai(!r.ok && /refus/.test(r.error || ''), 'magick : option qui lit un fichier refusée', JSON.stringify(r).slice(0, 200));

  titre('B4. Animation (Remotion, Manim)');
  r = await outil('animation_rendre', { texte: 'Jacquard', sous_titre: 'Atelier médias', duree_s: 2, qualite: 'legere', nom: 'titre', dossier_sortie: 'sorties' }, p.id, 1200);
  vrai(r.ok && r.fichiers?.[0] === 'sorties/titre.mp4' && taille(join(PR, 'sorties/titre.mp4')) > 5000 && r.affiche === 'sorties/titre.mp4', `titre animé Remotion → MP4 dans l’aperçu (${r._s} s)`, JSON.stringify(r).slice(0, 600));
  r = await outil('animation_rendre', { moteur: 'manim', code: 'from manim import *\nclass Essai(Scene):\n    def construct(self):\n        t = Text("PPO")\n        self.play(Write(t), run_time=1)\n', qualite: 'legere', nom: 'manim', dossier_sortie: 'sorties' }, p.id, 1200);
  vrai(r.ok && taille(join(PR, 'sorties/manim.mp4')) > 2000, `Manim → MP4 (${r._s} s)`, JSON.stringify(r).slice(0, 600));

  titre('B5. Vidéo (FFmpeg + Quick Sync, auto-editor) et sous-titres (whisper.cpp)');
  if (existsSync(join(PR, 'sorties/titre.mp4'))) {
    r = await outil('video_monter', { action: 'infos', fichiers: ['sorties/titre.mp4'] }, p.id);
    vrai(r.ok && /h264/.test(existsSync(join(PR, r.fichiers?.[0] || 'x')) ? readFileSync(join(PR, r.fichiers[0]), 'utf8') : ''), 'infos (ffprobe)', JSON.stringify(r).slice(0, 300));
    r = await outil('video_monter', { action: 'convertir', fichiers: ['sorties/titre.mp4'], format: 'gif', largeur: 320 }, p.id);
    vrai(r.ok && r.fichiers?.[0]?.endsWith('.gif') && r.affiche?.endsWith('.gif'), `MP4 → GIF (${r._s} s)`, JSON.stringify(r).slice(0, 300));
    r = await outil('video_monter', { action: 'couper', fichiers: ['sorties/titre.mp4'], debut: '0.5', fin: '1.5' }, p.id);
    vrai(r.ok && r.fichiers?.[0]?.endsWith('-coupe.mp4') && taille(join(PR, r.fichiers[0])) > 1000, `couper (encodage Quick Sync si dispo) (${r._s} s)`, JSON.stringify(r).slice(0, 400));
    if (existsSync(join(PR, 'sorties/manim.mp4'))) {
      r = await outil('video_monter', { action: 'assembler', fichiers: ['sorties/titre.mp4', 'sorties/manim.mp4'], taille: '640x360', qualite: 'legere' }, p.id);
      vrai(r.ok && taille(join(PR, r.fichiers?.[0] || 'x')) > 2000, `assembler 2 vidéos (${r._s} s)`, JSON.stringify(r).slice(0, 400));
    }
  } else vrai(false, 'vidéo de test absente (rendu Remotion en échec)');
  if (existsSync(join(PR, 'entrees', 'parole-fr.mp3'))) {
    r = await outil('sous_titrer', { fichier: 'entrees/parole-fr.mp3', langue: 'fr', dossier_sortie: 'sorties' }, p.id, 900);
    const srt = existsSync(join(PR, 'sorties/parole-fr.srt')) ? readFileSync(join(PR, 'sorties/parole-fr.srt'), 'utf8') : '';
    vrai(r.ok && /-->/.test(srt) && /robot/i.test(srt) && /gauche/i.test(srt), `transcription whisper.cpp (fr) → SRT juste (${r._s} s)`, srt.slice(0, 300) || JSON.stringify(r).slice(0, 300));
    if (existsSync(join(PR, 'sorties/titre.mp4'))) {
      r = await outil('video_monter', { action: 'ajouter_musique', fichiers: ['sorties/titre.mp4', 'entrees/parole-fr.mp3'], volume: 0.8 }, p.id);
      vrai(r.ok, `ajouter une piste son (${r._s} s)`, JSON.stringify(r).slice(0, 300));
      const av = r.fichiers?.[0];
      if (av) { r = await outil('sous_titrer', { fichier: av, incruster: true, qualite: 'legere' }, p.id, 900); vrai(r.ok && r.fichiers?.some(x => x.endsWith('-sous-titree.mp4')) && r.affiche?.endsWith('-sous-titree.mp4'), `sous-titres gravés dans la vidéo (${r._s} s)`, JSON.stringify(r).slice(0, 400)); }
    }
  } else { console.log('  (voix de test absente : scripts/fixtures/parole-fr.mp3)'); saute++; }

  titre('B6. 3D (build123d, OpenSCAD, Blender sans écran)');
  r = await outil('modele_3d', { code: 'from build123d import *\nresultat = Box(40, 30, 10) - Cylinder(5, 10)\n', nom: 'support', formats: 'stl,step', dossier_sortie: 'sorties' }, p.id, 1200);
  vrai(r.ok && r.fichiers?.includes('sorties/support.stl') && r.fichiers?.includes('sorties/support.step') && r.affiche === 'sorties/support-apercu.png', `build123d → STL + STEP + aperçu PNG (${r._s} s)`, JSON.stringify(r).slice(0, 600));
  vrai(/40\.00 x 30\.00 x 10\.00/.test(r.journal || ''), 'dimensions annoncées (40 x 30 x 10 mm)', r.journal);
  r = await outil('modele_3d', { moteur: 'openscad', code: 'difference(){cube(20,center=true);sphere(12);}', nom: 'scad', apercu: false, dossier_sortie: 'sorties' }, p.id, 900);
  vrai(r.ok && taille(join(PR, 'sorties/scad.stl')) > 1000, `OpenSCAD → STL (${r._s} s)`, JSON.stringify(r).slice(0, 400));
  r = await outil('modele_3d', { moteur: 'blender', code: 'import bpy\nbpy.ops.mesh.primitive_monkey_add(location=(0,0,0))\nbpy.context.scene.render.resolution_x = 480\nbpy.context.scene.render.resolution_y = 360\n', nom: 'singe', formats: 'glb', echantillons: 8, dossier_sortie: 'sorties' }, p.id, 1200);
  vrai(r.ok && taille(join(PR, 'sorties/singe.glb')) > 1000 && r.affiche === 'sorties/singe-apercu.png', `Blender sans écran → GLB + rendu (${r._s} s)`, JSON.stringify(r).slice(0, 600));
  r = await outil('modele_3d', { code: 'x = 1\n', nom: 'vide' }, p.id);
  vrai(!r.ok && /resultat/.test(r.error || ''), 'script sans « resultat » : erreur claire', JSON.stringify(r).slice(0, 300));

  titre('C1. Sécurité côté Jacquard : chemins, sorties, projet');
  r = await outil('image_traiter', { action: 'infos', fichiers: ['../../../etc/passwd'] }, p.id);
  vrai(r._code === 404 || r._code === 403, 'entrée hors du projet refusée', JSON.stringify(r));
  r = await outil('image_traiter', { action: 'infos', fichiers: ['/etc/hostname'] }, p.id);
  vrai(r._code === 403, 'chemin absolu hors du projet refusé', JSON.stringify(r));
  writeFileSync(join(PR, '.env'), 'CLE=1');
  r = await outil('image_traiter', { action: 'infos', fichiers: ['.env'] }, p.id);
  vrai(r._code === 403, 'fichier de secrets refusé', JSON.stringify(r));
  r = await outil('diagramme', { source: 'flowchart LR\nA-->B', dossier_sortie: '../../ailleurs' }, p.id);
  vrai(r._code === 403, 'dossier de sortie hors du projet refusé', JSON.stringify(r));
  r = await outil('outil_bidon', {}, p.id);
  vrai(r._code === 400, 'outil d’atelier inconnu refusé', JSON.stringify(r));
} catch (e) { ko++; console.log('ÉCHEC (exception)', e.stack); }
finally { srv?.kill(); }

titre('C2. Sécurité côté atelier (depuis le réseau de Jacquard, celui du bac à sable)');
if (joignable) {
  const sans = await fetch(URL_AT + '/fichiers', { method: 'POST', headers: { 'x-nom': 'x.txt', 'content-length': '1' }, body: 'x' }).catch(e => ({ status: e.message }));
  vrai(sans.status === 403, 'dépôt sans jeton : refusé (403)', sans.status);
  const faux = await fetch(URL_AT + '/travaux', { method: 'POST', headers: { 'x-atelier-jeton': 'f'.repeat(48), 'content-type': 'application/json' }, body: '{"op":"diagramme"}' }).catch(e => ({ status: e.message }));
  vrai(faux.status === 403, 'travail avec un faux jeton : refusé (403)', faux.status);
  for (const h of ['atelier-pdf:8080', 'atelier-kroki:8000', 'atelier-motion:8791', 'atelier-3d:8791']) {
    const x = await fetch(`http://${h}/`, { signal: AbortSignal.timeout(4000) }).then(r => r.status).catch(e => e.cause?.code || e.name);
    vrai(typeof x !== 'number', `${h} invisible depuis le réseau de Jacquard (${x})`);
  }
} else { console.log('  (sauté : atelier injoignable)'); saute++; }

console.log(`\n${ok} réussis, ${ko} échecs${saute ? `, ${saute} partie(s) sautée(s)` : ''}`);
process.exit(ko ? 1 : 0);
