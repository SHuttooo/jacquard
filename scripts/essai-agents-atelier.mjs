// Essai avec de VRAIS agents (Claude, Gemini) : trouvent-ils et utilisent-ils d'office le bon outil de l'atelier ?
// Serveur d'essai (JACQUARD_TEST_DIR, base jetable) avec les vrais CLI et comptes de l’utilisateur (HOME), atelier du NAS.
// Pour chaque modèle et chaque demande type : un fil neuf dans un projet d'essai, la demande telle que l’utilisateur la dirait,
// puis on regarde les outils réellement appelés (journal du garde) et les fichiers produits.
// Usage (conteneur jacquard:local, réseaux nas_default + nas_bac, HOME = comptes) :
//   ESSAI_MODELES=claude:sonnet,antigravity:auto node scripts/essai-agents-atelier.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, copyFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MODELES = (process.env.ESSAI_MODELES || 'claude:sonnet,antigravity:auto').split(',');
const FIXTURES = process.env.ESSAI_FIXTURES || '/fixtures';
const dir = mkdtempSync(join(tmpdir(), 'jacquard-essai-atelier-'));
const PORT = '7812', U = `http://127.0.0.1:${PORT}`;
let cookie = '';
const api = async (p, method = 'GET', body) => { const r = await fetch(U + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DEMANDES = [
  { id: 'pdf', texte: 'Fais-moi un PDF de ce texte : notes/texte.md', attendu: ['convertir_document'], fichier: /\.pdf$/ },
  { id: 'sous-titres', texte: 'Sous-titre cette vidéo : medias/oral.mp4', attendu: ['sous_titrer'], fichier: /\.srt$/ },
  { id: 'schema', texte: "Fais-moi un schéma de l'architecture : mon PC Windows se connecte en SSH au NAS, qui fait tourner Jacquard, qui appelle l'atelier médias et le bac à sable.", attendu: ['diagramme'], fichier: /\.(png|svg)$/ },
  { id: 'detourage', texte: 'Retire le fond de cette image : medias/photo.png', attendu: ['image_traiter'], fichier: /detoure\.png$/ },
  { id: 'animation', texte: 'Fais une courte animation du titre « Robot Learning » pour l’intro de ma vidéo.', attendu: ['animation_rendre'], fichier: /\.(mp4|gif|webm)$/ },
];
const fichiersDe = d => { const l = []; const w = (x, r = '') => { for (const e of readdirSync(x, { withFileTypes: true })) { if (e.name.startsWith('.')) continue; const p = join(x, e.name); if (e.isDirectory()) w(p, r + e.name + '/'); else l.push({ rel: r + e.name, mtime: statSync(p).mtimeMs }); } }; w(d); return l; };

const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: PORT, JACQUARD_ACCORDS_RELANCER: '0' }, stdio: ['ignore', 'ignore', 'inherit'] });
const rapport = [];
try {
  await attendreServeur(U + '/api/login/etat');
  await api('/api/login', 'POST', { identifiant: 'proprio', nom: 'L’utilisateur', phrase: 'phrase de test longue' });
  const p = (await api('/api/projects', 'POST', { name: 'Essai atelier', rediger: false })).project;
  const PR = join(dir, 'projets', p.id);
  mkdirSync(join(PR, 'notes'), { recursive: true }); mkdirSync(join(PR, 'medias'), { recursive: true });
  writeFileSync(join(PR, 'notes', 'texte.md'), '# Compte rendu de TP\n\nLe robot a parcouru 2 mètres en ligne droite, puis a tourné à gauche.\n\n## Résultats\n\n- Erreur de position : 3 cm\n- Durée : 12 s\n');
  copyFileSync(join(FIXTURES, 'oral.mp4'), join(PR, 'medias', 'oral.mp4'));
  copyFileSync(join(FIXTURES, 'photo.png'), join(PR, 'medias', 'photo.png'));
  for (const modele of MODELES) for (const d of DEMANDES) {
    if (process.env.ESSAI_DEMANDES && !process.env.ESSAI_DEMANDES.split(',').includes(d.id)) continue;
    const avant = new Map(fichiersDe(PR).map(f => [f.rel, f.mtime]));
    const t = await api('/api/threads', 'POST', { project_id: p.id });
    await api(`/api/threads/${t.id}`, 'PATCH', { title: `Essai ${d.id} (${modele})`, choix_modele: modele });
    const t0 = Date.now();
    await api(`/api/threads/${t.id}/messages`, 'POST', { text: d.texte });
    let fil = null, libre = 0;
    while (Date.now() - t0 < 600000) {
      await sleep(3000); fil = await api(`/api/threads/${t.id}`);
      const fini = !fil.occupe && (fil.messages || []).some(m => m.role === 'assistant');
      libre = fini ? libre + 1 : 0; if (libre >= 2) break;
    }
    // Outils réellement appelés : journal du garde (une ligne par appel relu) et activité.
    const journal = [];
    for (const f of readdirSync(dir).filter(x => /garde.*\.jsonl$|journal-garde/.test(x))) for (const l of readFileSync(join(dir, f), 'utf8').split('\n')) { try { const o = JSON.parse(l); if (o.fil === t.id || o.thread === t.id) journal.push(o.outil || o.tool); } catch {} }
    const act = await api(`/api/activite?thread=${t.id}`).catch(() => ({}));
    const textes = JSON.stringify(fil?.messages || []);
    const appels = [...new Set([...journal, ...[...textes.matchAll(/mcp__jacquard__(\w+)|"nom":"(\w+)"|utiliser_outil[^}]*?nom[^\w]+(\w+)/g)].map(m => m[1] || m[2] || m[3])].filter(Boolean))];
    const nouveaux = fichiersDe(PR).filter(f => avant.get(f.rel) !== f.mtime).map(f => f.rel);
    const bonOutil = d.attendu.some(o => appels.includes(o) || textes.includes(o));
    const bonFichier = nouveaux.some(f => d.fichier.test(f));
    const reponse = (fil?.messages || []).filter(m => m.role === 'assistant').map(m => m.content).join('\n').slice(-600);
    const r = { modele, demande: d.id, duree_s: Math.round((Date.now() - t0) / 1000), outil_attendu: d.attendu.join('|'), appels, fichiers: nouveaux, ok: bonOutil && bonFichier, reponse };
    rapport.push(r);
    console.log(`${r.ok ? 'OK   ' : 'ÉCHEC'} ${modele} · ${d.id} (${r.duree_s} s) outils=${appels.join(',')} fichiers=${nouveaux.join(',')}`);
    if (!r.ok) console.log('      réponse :', reponse.replace(/\s+/g, ' ').slice(0, 400));
  }
} catch (e) { console.log('exception', e.stack); }
finally {
  writeFileSync(process.env.ESSAI_RAPPORT || join(dir, 'rapport.json'), JSON.stringify(rapport, null, 1));
  srv.kill();
  console.log(`\n${rapport.filter(r => r.ok).length}/${rapport.length} demandes : bon outil d'office et fichier produit`);
}
