// #84 : images collées lisibles par TOUS les agents. Claude les lit avec Read (vérifié avant) ; ici Gemini (agy) et le
// modèle local : image jointe au message si le modèle voit, sinon description automatique par un modèle qui voit (modèle
// de vision local d'abord, puis abonnement ; jamais pour un projet sensible ni un fil incognito), gardée à côté de l'image.
// Faux LM Studio et faux agy : aucun vrai modèle, aucun réseau extérieur.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, readFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { imagesJointes, historiqueAvecImages, fichierDescription, descripteurAbonnement, piecesAnnoncees } from '../server/images-jointes.mjs';
import { estimerTokens } from '../server/local-reglages.mjs';
import { preparerAppelAgy } from '../server/providers/agy-cli.mjs';
import { createOpenAILocal } from '../server/providers/openai-local.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 500)); } };

// Projet d'essai avec une image collée (vrai PNG 1×1) et un texte.
const dir = mkdtempSync(join(tmpdir(), 'jacquard-images-'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const pj = join(dir, 'donnees', 'pieces-jointes', 'fil1'); mkdirSync(pj, { recursive: true });
writeFileSync(join(pj, 'collage.png'), PNG); writeFileSync(join(pj, 'notes.txt'), 'texte');
const dehors = mkdtempSync(join(tmpdir(), 'jacquard-images-dehors-')); writeFileSync(join(dehors, 'secret.png'), PNG);
try { symlinkSync(join(dehors, 'secret.png'), join(pj, 'lien.png')); } catch {}
const annonce = rels => `Regarde ça\n\n[Pièces jointes, dans le dossier du projet : ${rels.join(', ')}. Lis-les avec Read si besoin.]`;
const MSG = annonce(['donnees/pieces-jointes/fil1/collage.png', 'donnees/pieces-jointes/fil1/notes.txt', '../dehors.png', 'donnees/pieces-jointes/fil1/lien.png']);

try {
  // ---------- 1. Repérage des images jointes ----------
  check('annonce des pièces jointes lue', piecesAnnoncees(MSG).length === 4);
  const imgs = imagesJointes(MSG, [dir]);
  check('seule l\'image du projet est retenue (ni texte, ni « .. », ni lien vers dehors)', imgs.length === 1 && imgs[0].rel.endsWith('collage.png') && imgs[0].mime === 'image/png', JSON.stringify(imgs));

  // ---------- 2. Historique pour un modèle compatible OpenAI ----------
  const hist = [{ role: 'system', content: 'sys' }, { role: 'user', content: MSG }];
  const hv = await historiqueAvecImages(hist, { bases: [dir], vision: true });
  const parts = hv[1].content;
  check('modèle qui voit : image jointe en image_url (base64)', Array.isArray(parts) && parts.some(p => p.type === 'image_url' && p.image_url.url === `data:image/png;base64,${PNG.toString('base64')}`) && parts[0].type === 'text', JSON.stringify(parts).slice(0, 300));
  check('historique d\'origine intact', typeof hist[1].content === 'string');
  check('estimation de taille : une image ≈ 1 000 tokens (pas la longueur du base64)', Math.abs(estimerTokens([{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,' + 'A'.repeat(400000) } }] }]) - 1000) < 5);
  let appels = 0;
  const decrire = async img => { appels++; return { texte: `un carré rouge (${img.rel})`, par: 'Faux voyant' }; };
  const hd = await historiqueAvecImages(hist, { bases: [dir], vision: false, decrire });
  check('modèle qui ne voit pas : description automatique ajoutée au message', /description automatique par Faux voyant : un carré rouge/.test(hd[1].content) && appels === 1, hd[1].content);
  check('description gardée à côté de l\'image', existsSync(fichierDescription(join(pj, 'collage.png'))));
  await historiqueAvecImages(hist, { bases: [dir], vision: false, decrire });
  check('deuxième tour : description relue, pas refaite', appels === 1);
  rmSync(fichierDescription(join(pj, 'collage.png')));
  const hn = await historiqueAvecImages(hist, { bases: [dir], vision: false });
  check('sans modèle qui voit : le message le dit clairement', /ne voit pas les images et aucune description/.test(hn[1].content));

  // ---------- 3. Gemini (agy) ----------
  const abs = imgs[0].abs;
  const a1 = preparerAppelAgy('consigne', { outilsJacquard: true, images: [abs] });
  const reglages = JSON.parse(a1.args[a1.args.indexOf('--settings') + 1]);
  check('agy (outils de Jacquard) : read_file permis pour CETTE image seulement, le reste toujours refusé', reglages.permissions.allow.includes(`read_file(${abs})`) && reglages.permissions.deny.includes('read_file(*)') && !reglages.permissions.allow.some(x => x === `read_file(${pj})`), JSON.stringify(reglages.permissions));
  check('agy : dossier de l\'image ouvert (--add-dir) et consigne de l\'ouvrir', a1.args.includes('--add-dir') && a1.args[a1.args.indexOf('--add-dir') + 1] === pj && JSON.parse(a1.stdin).message.content.includes(abs));
  const a2 = preparerAppelAgy('consigne', { images: [abs] });
  check('agy (mode Plan) : image annoncée et lisible aussi', a2.args.includes('--add-dir') && JSON.parse(a2.stdin).message.content.includes('read_file'));
  const a3 = preparerAppelAgy('consigne', { outilsJacquard: true });
  check('agy sans image : rien de changé', !a3.args.includes('--add-dir') && !JSON.parse(a3.stdin).message.content.includes('Images jointes'));
  const src = readFileSync(join(ROOT, 'server', 'providers', 'agy-cli.mjs'), 'utf8');
  check('agy : les images du message du tour sont passées au premier appel', /imagesPourAgy\(prompt, agent\.imagesBases\)/.test(src) && /images: etape === 0 \? imagesTour : \[\]/.test(src));

  // jacquard-fichiers lire_fichier : une image revient en image (contenu MCP), sous le garde.
  {
    const mcp = spawn(process.execPath, [join(ROOT, 'server', 'mcp-fichiers.mjs')], { cwd: dir, env: { ...process.env, JACQUARD_DIRS: dir, JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '', JACQUARD_OUTILS: 'Read' }, stdio: ['pipe', 'pipe', 'ignore'] });
    let buf = ''; const rep = new Map();
    mcp.stdout.on('data', d => { buf += d; const l = buf.split('\n'); buf = l.pop(); for (const x of l) { try { const m = JSON.parse(x); rep.set(m.id, m); } catch {} } });
    const appel = async (id, method, params) => { mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); for (let i = 0; i < 100 && !rep.has(id); i++) await new Promise(r => setTimeout(r, 50)); return rep.get(id); };
    await appel(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'essai', version: '1' } });
    const r = await appel(2, 'tools/call', { name: 'lire_fichier', arguments: { chemin: abs } });
    const c = r?.result?.content || [];
    check('jacquard-fichiers lire_fichier : image rendue en contenu « image »', c.some(x => x.type === 'image' && x.mimeType === 'image/png' && x.data === PNG.toString('base64')), JSON.stringify(r).slice(0, 300));
    const r2 = await appel(3, 'tools/call', { name: 'lire_fichier', arguments: { chemin: join(dehors, 'secret.png') } });
    check('jacquard-fichiers : image hors des dossiers permis refusée par le garde', r2?.result?.isError === true && !(r2.result.content || []).some(x => x.type === 'image'), JSON.stringify(r2).slice(0, 300));
    mcp.kill();
  }

  // ---------- 4. Modèle local de bout en bout (faux LM Studio) ----------
  const recus = []; let modeles = [];
  const faux = http.createServer((req, res) => {
    let b = ''; req.on('data', d => b += d); req.on('end', () => {
      if (req.url.includes('/api/v0/models')) { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ data: modeles })); }
      if (req.url.endsWith('/models')) { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ data: modeles.map(m => ({ id: m.id })) })); }
      const corps = JSON.parse(b || '{}'); recus.push(corps);
      const voit = (corps.messages || []).some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image_url'));
      const texte = voit && corps.model === 'vision-locale' && !corps.stream ? 'capture d\'écran avec le message « Erreur 42 »' : 'réponse';
      if (corps.stream) { res.setHeader('content-type', 'text/event-stream'); res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: texte } }] })}\n\n`); res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } })}\n\n`); return res.end('data: [DONE]\n\n'); }
      res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: texte }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2 } }));
    });
  });
  await new Promise(r => faux.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${faux.address().port}/v1`;
  const tour = async (agent, cfg = {}) => { recus.length = 0; const p = createOpenAILocal({ url, modele_defaut: 'qwen', ...cfg }); let t = ''; for await (const ev of p.chat({ history: [{ role: 'system', content: 'sys' }, { role: 'user', content: MSG }], model: 'qwen', agent })) if (ev.type === 'text') t += ev.text; return t; };
  const imagesDe = c => (c?.messages || []).flatMap(m => Array.isArray(m.content) ? m.content.filter(p => p.type === 'image_url') : []);
  // a) modèle chargé de type « vlm » : l'image part dans le message.
  modeles = [{ id: 'qwen', type: 'vlm', state: 'loaded', loaded_context_length: 32768 }];
  await tour({ imagesBases: [dir] });
  check('local qui voit (type vlm) : l\'image part dans le message', recus.length === 1 && imagesDe(recus[0]).length === 1, JSON.stringify(recus.map(c => c.model)));
  // b) modèle texte + un modèle de vision dans LM Studio : description locale d'abord (rien ne quitte la machine).
  modeles = [{ id: 'qwen', type: 'llm', state: 'loaded', loaded_context_length: 32768 }, { id: 'vision-locale', type: 'vlm', state: 'not-loaded' }];
  let nuage = 0;
  await tour({ imagesBases: [dir], decrireImage: async () => { nuage++; return { texte: 'x', par: 'nuage' }; } });
  const dernier = recus.at(-1);
  check('local texte : description par le modèle de vision local, avec l\'image', recus.some(c => c.model === 'vision-locale' && imagesDe(c).length === 1) && nuage === 0);
  check('local texte : il reçoit la description, pas l\'image', dernier.model === 'qwen' && imagesDe(dernier).length === 0 && /description automatique par vision-locale \(local\) : capture d'écran avec le message « Erreur 42 »/.test(JSON.stringify(dernier.messages)), JSON.stringify(dernier.messages).slice(-400));
  rmSync(fichierDescription(abs), { force: true });
  // c) aucun modèle de vision local : l'abonnement donné par le runner décrit.
  modeles = [{ id: 'qwen', type: 'llm', state: 'loaded', loaded_context_length: 32768 }];
  await tour({ imagesBases: [dir], decrireImage: async img => { nuage++; return { texte: `vu par l'abonnement : ${img.rel}`, par: 'Claude' }; } });
  check('sans vision locale : description par l\'abonnement (décrireImage du runner)', nuage === 1 && /description automatique par Claude : vu par l'abonnement/.test(JSON.stringify(recus.at(-1).messages)));
  rmSync(fichierDescription(abs), { force: true });
  // d) vision forcée par fournisseurs.yaml (vision: true) ; et vision: false coupe l'envoi d'image.
  await tour({ imagesBases: [dir] }, { vision: true });
  check('vision: true dans fournisseurs.yaml : image envoyée', imagesDe(recus.at(-1)).length === 1);
  modeles = [{ id: 'qwen', type: 'vlm', state: 'loaded', loaded_context_length: 32768 }];
  await tour({ imagesBases: [dir] }, { vision: false });
  check('vision: false : pas d\'image envoyée (note claire à la place)', imagesDe(recus.at(-1)).length === 0 && /ne voit pas les images/.test(JSON.stringify(recus.at(-1).messages)));
  // e) sans imagesBases (ancien appel) : rien ne change.
  await tour({});
  check('sans dossier d\'images : message inchangé', JSON.stringify(recus.at(-1).messages).includes('Lis-les avec Read si besoin.]"'));
  faux.close();

  // ---------- 5. Descripteur par abonnement et garde-fous du runner ----------
  {
    const vus = [];
    const faux = (type, nom, sortie) => ({ type, nom, chat: async function* (o) { vus.push({ type, cwd: o.cwd, tools: o.agent?.tools, prompt: o.prompt }); if (sortie instanceof Error) throw sortie; yield { type: 'text', text: sortie }; } });
    const d = descripteurAbonnement([faux('openai-local', 'local', 'non'), faux('claude-cli', 'Claude', new Error('quota')), faux('agy-cli', 'Gemini', 'une capture')]);
    const r = await d(imgs[0]);
    check('abonnement : Claude d\'abord (Read seul), Gemini en secours, jamais un modèle local', r.par === 'Gemini' && r.texte === 'une capture' && vus.length === 2 && vus[0].type === 'claude-cli' && JSON.stringify(vus[0].tools) === '["Read"]' && vus.every(v => v.prompt.includes(abs) && v.cwd === pj), JSON.stringify(vus));
    check('aucun abonnement qui voit : pas de descripteur', descripteurAbonnement([faux('openai-local', 'l', 'x')]) === null);
    const rn = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
    check('runner : dossiers d\'images donnés à l\'agent ; description par abonnement jamais en projet sensible ni incognito', /agent\.imagesBases = /.test(rn) && /provider\.type === 'openai-local' && !thread\.incognito && !db\.getProject\(thread\.project_id\)\?\.sensible && !db\.ancestors\(thread\.project_id\)\.some\(a => a\.sensible\)\) agent\.decrireImage = descripteurAbonnement/.test(rn));
  }
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { for (const d of [dir, dehors]) try { rmSync(d, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
