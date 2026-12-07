// Images et choix de modèle (26/11) sur une instance isolée, avec de FAUX CLI Codex et Antigravity (aucun modèle appelé) :
// génération par fournisseur, secours en « auto », bibliothèque (favori, retrait, fichier), clés API jamais transmises,
// modèle mémorisé par fil (sélecteur et outil changer_modele), consultation d'un autre abonnement, garde-fous.
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync, writeFileSync, chmodSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-img-'));
const HOME = join(dir, 'home');
const PORT = 7791, B = `http://127.0.0.1:${PORT}`, TOKEN = 'jeton-test-images';
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const pause = ms => new Promise(r => setTimeout(r, ms));

// ---------- Faux CLI ----------
const PNG = "Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), Buffer.alloc(3000, 7)])";
const fauxCodex = `#!${process.execPath}
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2);
if (a[0] === 'login') { process.stderr.write('Logged in using ChatGPT\\n'); process.exit(0); }
if (a[0] === '--version') { console.log('codex 0.0.0-faux'); process.exit(0); }
let stdin = ''; process.stdin.on('data', d => stdin += d); process.stdin.on('end', () => {
  const ev = o => console.log(JSON.stringify(o));
  const cle = process.env.OPENAI_API_KEY ? 'cle:presente' : 'cle:absente';
  ev({ type: 'thread.started', thread_id: 'th-faux' });
  if (/image_generation/.test(stdin)) {
    const d = a[a.indexOf('-C') + 1];
    const sandbox = a[a.indexOf('-s') + 1];
    if (/ECHEC_CODEX/.test(stdin)) { ev({ type: 'item.completed', item: { type: 'agent_message', text: 'je ne peux pas' } }); ev({ type: 'turn.completed', usage: {} }); return; }
    fs.writeFileSync(path.join(d, 'image.png'), ${PNG});
    ev({ type: 'item.completed', item: { type: 'agent_message', text: cle + ' sandbox:' + sandbox + ' refs:' + a.filter(x => x === '-i').length } });
  } else ev({ type: 'item.completed', item: { type: 'agent_message', text: 'réponse codex ' + cle + ' modele:' + (a.includes('-m') ? a[a.indexOf('-m') + 1] : 'defaut') } });
  ev({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } });
});
`;
const fauxAgy = `#!${process.execPath}
const fs = require('fs'), path = require('path'), os = require('os');
const a = process.argv.slice(2);
if (a[0] === '--version') { console.log('1.2.3'); process.exit(0); }
if (a[0] === 'models') { console.log('gemini-4-neon-high\\tGemini 4 Neon (High)\\ngemini-4-neon-low\\tGemini 4 Neon (Low)'); process.exit(0); }
const t = a[a.indexOf('-p') + 1] || '';
const modele = a.includes('--model') ? a[a.indexOf('--model') + 1] : 'defaut';
if (/generate_image/.test(t)) {
  if (/ECHEC_AGY/.test(t)) { console.log(JSON.stringify({ conversation_id: 'c-echec', status: 'SUCCESS', response: 'refusé', denied_actions: [{ tool: 'generate_image' }] })); process.exit(0); }
  const d = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain', 'cid-faux');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'banane.png'), ${PNG});
  console.log(JSON.stringify({ conversation_id: 'cid-faux', status: 'SUCCESS', response: 'image faite ' + (process.env.GEMINI_API_KEY ? 'cle:presente' : 'cle:absente') + ' sandbox:' + a.includes('--sandbox') }));
} else console.log(JSON.stringify({ conversation_id: 'c2', status: 'SUCCESS', response: 'réponse gemini modele:' + modele, usage: {} }));
`;
const fc = join(dir, 'codex'), fa = join(dir, 'agy');
writeFileSync(fc, fauxCodex); writeFileSync(fa, fauxAgy); chmodSync(fc, 0o755); chmodSync(fa, 0o755);

const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], {
  env: { ...process.env, HOME, USERPROFILE: HOME, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_TEST_CODEX: fc, JACQUARD_TEST_AGY: fa, OPENAI_API_KEY: 'sk\u002dne-doit-jamais-passer', GEMINI_API_KEY: 'ne-doit-jamais-passer' },
  stdio: ['ignore', 'ignore', 'pipe'],
});
let errSrv = ''; srv.stderr.on('data', d => { errSrv += d; });
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return { status: r.status, ...j }; };
const agent = async (action, body, th, projet = 'jacquard') => { const r = await fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify({ ...body, _project: projet, _thread: th }) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
const attendreImage = async id => { for (let i = 0; i < 100; i++) { const l = (await f('/api/images?limite=50')).images || []; const im = l.find(x => x.id === id); if (im && im.statut !== 'en_cours') return im; await pause(150); } return null; };

try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });

  // ---------- Fournisseurs d'images ----------
  const fo = await f('/api/images/fournisseurs');
  check('Deux fournisseurs d’images prêts (Gemini, ChatGPT)', fo.fournisseurs?.length === 2 && fo.fournisseurs.every(x => x.ok), JSON.stringify(fo));
  check('Bibliothèque à côté des projets (dossier images)', /[\\/]images$/.test(fo.dossier || ''), fo.dossier);

  // ---------- Génération Gemini ----------
  let r = await f('/api/images', { method: 'POST', body: { prompt: 'Un robot humanoïde qui court, style croquis', fournisseur: 'gemini' } });
  check('Génération lancée : 202, statut en_cours', r.status === 202 && r.image?.statut === 'en_cours', JSON.stringify(r));
  let im = await attendreImage(r.image.id);
  check('Gemini (Antigravity) : image prête, récupérée dans son dossier brain', im?.statut === 'pret' && im.fournisseur === 'antigravity' && /\.png$/.test(im.fichier), JSON.stringify(im));
  const rf = await fetch(`${B}${im.url}`, { headers: { cookie } });
  const buf = Buffer.from(await rf.arrayBuffer());
  check('Fichier servi en image/png', rf.status === 200 && rf.headers.get('content-type') === 'image/png' && buf[1] === 0x50, rf.status);
  const fiche = JSON.parse(readFileSync(join(fo.dossier, im.fichier.replace(/\.png$/, '.json')), 'utf8'));
  check('Fiche .json à côté de l’image (prompt exact, fournisseur)', fiche.prompt === 'Un robot humanoïde qui court, style croquis' && fiche.fournisseur === 'antigravity');
  check('Antigravity : aucune clé API transmise, bac à sable demandé', /cle:absente/.test(fiche.note) && /sandbox:true/.test(fiche.note), fiche.note);
  check('Dossier de travail jetable supprimé (dans le dossier de l’instance)', !readdirSync(join(dir, 'images-travail')).includes(im.id) && !existsSync(join(ROOT, 'data', 'images-travail', im.id)));

  // ---------- Génération ChatGPT + référence ----------
  r = await f('/api/images', { method: 'POST', body: { prompt: 'Même robot, en couleur', fournisseur: 'chatgpt', references: [im.id] } });
  const im2 = await attendreImage(r.image.id);
  const fiche2 = im2?.fichier ? JSON.parse(readFileSync(join(fo.dossier, im2.fichier.replace(/\.png$/, '.json')), 'utf8')) : {};
  check('ChatGPT (Codex) : image prête', im2?.statut === 'pret' && im2.fournisseur === 'codex', JSON.stringify(im2));
  check('Codex : OPENAI_API_KEY retirée (abonnement, jamais l’API)', /cle:absente/.test(fiche2.note || ''), fiche2.note);
  check('Codex : bac à sable workspace-write limité au dossier jetable, 1 référence passée', /sandbox:workspace-write/.test(fiche2.note || '') && /refs:1/.test(fiche2.note || ''), fiche2.note);

  // ---------- Auto : secours ----------
  r = await f('/api/images', { method: 'POST', body: { prompt: 'ECHEC_AGY un logo', fournisseur: 'auto' } });
  const im3 = await attendreImage(r.image.id);
  check('Auto : Antigravity refuse → ChatGPT prend le relais', im3?.statut === 'pret' && im3.fournisseur === 'codex', JSON.stringify(im3));
  r = await f('/api/images', { method: 'POST', body: { prompt: 'ECHEC_AGY ECHEC_CODEX', fournisseur: 'auto' } });
  const im4 = await attendreImage(r.image.id);
  check('Les deux échouent : statut échec avec la raison (actions refusées citées)', im4?.statut === 'echec' && /actions refusées/.test(im4.erreur) && /Codex n'a pas produit/.test(im4.erreur), JSON.stringify(im4));
  r = await f('/api/images', { method: 'POST', body: { prompt: 'x', fournisseur: 'midjourney' } });
  check('Fournisseur inconnu refusé (400)', r.status === 400, JSON.stringify(r));
  r = await f('/api/images', { method: 'POST', body: { prompt: 'x', references: ['../../etc/passwd'] } });
  check('Référence hors bibliothèque refusée (400)', r.status === 400, JSON.stringify(r));

  // ---------- Bibliothèque ----------
  await f(`/api/images/${im.id}`, { method: 'PATCH', body: { favori: true } });
  let l = (await f('/api/images?favoris=1')).images;
  check('Favori : filtre', l.length === 1 && l[0].id === im.id);
  l = (await f('/api/images?q=couleur')).images;
  check('Recherche dans les descriptions', l.length === 1 && l[0].id === im2.id);
  await f(`/api/images/${im4.id}`, { method: 'PATCH', body: { masque: true } });
  l = (await f('/api/images')).images;
  check('Retirer masque l’image (rien n’est supprimé)', !l.some(x => x.id === im4.id) && l.length === 3, l.length);

  // ---------- Modèle par fil ----------
  const t = await f('/api/threads', { method: 'POST', body: { project_id: 'jacquard' } });
  r = await f(`/api/threads/${t.id}`, { method: 'PATCH', body: { choix_modele: 'antigravity:gemini-4-neon', choix_effort: 'low' } });
  check('Sélecteur : choix mémorisé côté serveur', r.choix_modele === 'antigravity:gemini-4-neon' && r.choix_effort === 'low', JSON.stringify(r));
  r = await f(`/api/threads/${t.id}`, { method: 'PATCH', body: { choix_modele: 'rm -rf /' } });
  check('Choix invalide refusé', r.status === 400);
  r = await f(`/api/threads/${t.id}`, { method: 'PATCH', body: { choix_modele: 'inconnu:x' } });
  check('Fournisseur inexistant refusé', r.status === 400, JSON.stringify(r));
  // Message envoyé en Auto : le fil répond avec le modèle mémorisé (Gemini, famille résolue au niveau d'effort « low »)
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Bonjour', sel: 'antigravity:gemini-4-neon', effort: 'low' } });
  let msgs = [];
  for (let i = 0; i < 60; i++) { msgs = (await f(`/api/threads/${t.id}`)).messages || []; if (msgs.some(m => m.role === 'assistant')) break; await pause(200); }
  const rep1 = msgs.find(m => m.role === 'assistant')?.content || '';
  check('Fil sur Gemini : famille « gemini-4-neon » → modèle réel gemini-4-neon-low (bug corrigé)', /modele:gemini-4-neon-low/.test(rep1), rep1 || errSrv.slice(-400));

  // Outil changer_modele (L’utilisateur : « passe sur ChatGPT »)
  r = await agent('changer_modele', { modele: 'chatgpt' }, t.id);
  check('changer_modele « chatgpt » → codex, mémorisé', r.ok && r.modele === 'codex:' && (await f(`/api/threads/${t.id}`)).thread.choix_modele === 'codex:', JSON.stringify(r));
  r = await agent('changer_modele', { modele: 'n’importe quoi' }, t.id);
  check('changer_modele inconnu refusé avec la liste', r.status === 400 && /chatgpt, gemini/.test(r.error), JSON.stringify(r));
  // Tour lancé par Jacquard en « auto » : il suit le modèle du fil
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Et maintenant ?', sel: 'codex:' } });
  for (let i = 0; i < 60; i++) { msgs = (await f(`/api/threads/${t.id}`)).messages || []; if (msgs.filter(m => m.role === 'assistant').length >= 2) break; await pause(200); }
  const rep2 = msgs.filter(m => m.role === 'assistant')[1]?.content || '';
  check('Fil passé sur ChatGPT : répond via Codex, sans clé API', /réponse codex cle:absente/.test(rep2), rep2);

  // Outil consulter_modele
  r = await agent('consulter_modele', { modele: 'gemini', question: 'Ton avis ?' }, t.id);
  check('consulter_modele Gemini depuis un fil : réponse texte', /réponse gemini/.test(r.reponse || ''), JSON.stringify(r));
  r = await agent('consulter_modele', { modele: 'chatgpt', question: 'Relis ça' }, t.id);
  check('consulter_modele ChatGPT : réponse texte, sans clé API', /réponse codex cle:absente/.test(r.reponse || ''), JSON.stringify(r));
  r = await agent('consulter_modele', { modele: 'claude', question: 'x' }, t.id);
  check('consulter_modele Claude : renvoie vers lancer_fil', r.status === 400 && /lancer_fil/.test(r.error), JSON.stringify(r));

  // Outil generer_image
  r = await agent('generer_image', { description: 'Affiche du club astronomie', fournisseur: 'gemini' }, t.id);
  check('generer_image : attend et rend le lien à mettre dans la réponse', /^\[voir l'image\]\(#\/images\/[\w-]+\)$/.test(r.lien_pour_proprio || ''), JSON.stringify(r));
  r = await agent('generer_image', { description: 'Variante', references: [r.id] }, t.id);
  check('generer_image avec une image de la bibliothèque en référence', !!r.id && !r.error, JSON.stringify(r));
  r = await agent('lister_images', { recherche: 'Affiche' }, t.id);
  check('lister_images : recherche dans les descriptions', r['0']?.description === 'Affiche du club astronomie' && !r['1'], JSON.stringify(r));
  r = await agent('generer_image', { description: 'x', references: ['../../secret.png'] }, t.id);
  check('generer_image : référence hors projet refusée', r.status === 400, JSON.stringify(r));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message, errSrv.slice(-600)); }
finally {
  srv.kill(); await pause(600);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
