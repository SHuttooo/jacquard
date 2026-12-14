// Test (lot 3, 29/11) : boucle d'outils des modèles locaux réglée pour Qwen à 32 k, contre un FAUX LM Studio (aucun GPU).
// Fenêtre réelle lue par la sonde, modèle absent remplacé par le modèle chargé, réflexion basse, réflexion coupée relancée
// sans « continue », appel d'outil écrit en texte (tool shim), arguments JSON invalides, bilan forcé près de la limite,
// sorties d'outils bornées, élagage et seuils de compaction tirés de la fenêtre.
import http from 'node:http';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = p => import(pathToFileURL(join(ROOT, 'server', p)).href);
const { createOpenAILocal } = await imp('providers/openai-local.mjs');
const { reglagesFenetre, reflexionPlusBasse, appelsDepuisTexte, lireArguments, bornerSortie } = await imp('local-reglages.mjs');
const { ciblesCompaction } = await imp('fil-contexte.mjs');
const { elaguerMessagesOutils } = await imp('elagage.mjs');
const { avecOutilsFichiers } = await imp('outils-fichiers-local.mjs');

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };

// ---------- Faux LM Studio ----------
let script = [];           // réponses à rendre, dans l'ordre (objets message + finish_reason + usage)
const recus = [];          // corps des requêtes /chat/completions reçues
let charge = { id: 'qwen/qwen3.8-27b', ctx: 32768 };
const srv = http.createServer((req, res) => {
  let b = ''; req.on('data', d => b += d); req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/v0/models') return res.end(JSON.stringify({ data: [
      { id: charge.id, type: 'llm', state: 'loaded', loaded_context_length: charge.ctx },
      { id: 'text-embedding-nomic', type: 'embeddings', state: 'not-loaded' }] }));
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: charge.id }] }));
    if (req.url === '/v1/chat/completions') {
      const corps = JSON.parse(b); recus.push(corps);
      const r = script.shift() || { message: { content: 'fin' } };
      if (corps.stream) {
        res.setHeader('content-type', 'text/event-stream');
        // Comme LM Studio : réflexion, texte, puis appels d'outils dont les arguments arrivent en morceaux.
        const env = o => res.write(`data: ${JSON.stringify(o)}\n\n`);
        if (r.message.reasoning_content) env({ choices: [{ delta: { reasoning_content: r.message.reasoning_content } }] });
        if (r.message.content) for (const part of r.message.content.match(/[\s\S]{1,7}/g)) env({ choices: [{ delta: { content: part } }] });
        (r.message.tool_calls || []).forEach((tc, index) => {
          const a = tc.function.arguments, m = Math.ceil(a.length / 2);
          env({ choices: [{ delta: { tool_calls: [{ index, id: tc.id, type: 'function', function: { name: tc.function.name, arguments: a.slice(0, m) } }] } }] });
          env({ choices: [{ delta: { tool_calls: [{ index, function: { arguments: a.slice(m) } }] } }] });
        });
        env({ choices: [{ delta: {}, finish_reason: r.finish_reason || (r.message.tool_calls ? 'tool_calls' : 'stop') }] });
        env({ choices: [], usage: r.usage || { prompt_tokens: 1000, completion_tokens: 50 } });
        return res.end('data: [DONE]\n\n');
      }
      return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', ...r.message }, finish_reason: r.finish_reason || (r.message.tool_calls ? 'tool_calls' : 'stop') }], usage: r.usage || { prompt_tokens: 1000, completion_tokens: 50 } }));
    }
    res.statusCode = 404; res.end('{}');
  });
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${srv.address().port}/v1`;

// ---------- Outils factices ----------
const dir = mkdtempSync(join(tmpdir(), 'jacquard-qwen-'));
const executes = [];
const outils = (sortie = 'contenu') => ({
  defs: [{ name: 'lire_fichier', description: 'Lit', parameters: { type: 'object', properties: { chemin: { type: 'string' } } } },
    { name: 'ecrire_fichier', description: 'Écrit', parameters: { type: 'object', properties: { chemin: { type: 'string' }, contenu: { type: 'string' } } } }],
  exec: async (name, a) => { executes.push({ name, a }); return typeof sortie === 'function' ? sortie(name, a) : sortie; },
  phrase: n => n,
});
const appel = (name, args, id = 'c' + Math.random().toString(36).slice(2, 7)) => ({ id, type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } });
async function tour(p, { history = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'go' }], agent = {}, model = 'qwen/qwen3.6-27b' } = {}) {
  const evs = []; for await (const e of p.chat({ history, model, agent: { dossierSorties: join(dir, 'sorties'), ...agent } })) evs.push(e);
  return { evs, texte: evs.filter(e => e.type === 'text').map(e => e.text).join(''), usage: evs.find(e => e.type === 'done')?.usage };
}
const p = createOpenAILocal({ url, modele_defaut: 'qwen/qwen3.6-27b' });

try {
  // Le délai du tour doit aussi couper l'initialisation des outils, avant tout appel au modèle.
  const controleur = new AbortController();
  const raison = new Error('délai du tour');
  let signalerDemarrage, finirPreparation;
  const demarrage = new Promise(resolve => { signalerDemarrage = resolve; });
  const preparation = new Promise(resolve => { finirPreparation = resolve; });
  let ferme = false;
  const chat = p.chat({
    history: [{ role: 'user', content: 'go' }],
    signal: controleur.signal,
    agent: { localTools: {
      ...outils(),
      preparer: () => { signalerDemarrage(); return preparation; },
      fermer: () => { ferme = true; finirPreparation(); },
    } },
  });
  const resultat = chat.next().then(() => null, e => e);
  await demarrage;
  controleur.abort(raison);
  const fermeAuDelai = ferme;
  finirPreparation(); // débloque la régression si le pont est resté ouvert
  check('Le délai ferme le pont MCP pendant son initialisation', fermeAuDelai && await resultat === raison);

  // 1. Fonctions pures
  const R = reglagesFenetre(32768);
  check('Fenêtre 32 k : 25 % protégés, gain 5 %, limite 85 %', R.protegerTokens === 8192 && R.gainMinTokens === 1638 && R.limiteTokens === 27853, JSON.stringify(R));
  check('Fenêtre 32 k : sortie d\'outil bornée à ≈ 13 700 caractères', R.maxSortieCar === 13763, R.maxSortieCar);
  check('Fenêtre inconnue : anciens réglages (40 k / 20 k / 20 000 car.)', reglagesFenetre(null).protegerTokens === 40000 && reglagesFenetre(0).maxSortieCar === 20000);
  check('Échelle de réflexion : défaut→medium→low→off→rien', reflexionPlusBasse(null) === 'medium' && reflexionPlusBasse('xhigh') === 'medium' && reflexionPlusBasse('medium') === 'low' && reflexionPlusBasse('low') === 'off' && reflexionPlusBasse('off') === null);
  const s1 = appelsDepuisTexte('Je lis.\n<tool_call>\n{"name": "lire_fichier", "arguments": {"chemin": "a.md"}}\n</tool_call>', new Set(['lire_fichier']));
  check('Tool shim : format Hermes reconnu', s1.appels.length === 1 && JSON.parse(s1.appels[0].function.arguments).chemin === 'a.md' && s1.reste === 'Je lis.', JSON.stringify(s1));
  const s2 = appelsDepuisTexte('<tool_call><function=ecrire_fichier><parameter=chemin>b.md</parameter><parameter=contenu>\n# Titre\n</parameter></function></tool_call>', new Set(['ecrire_fichier']));
  check('Tool shim : format Qwen3-Coder (XML) reconnu', s2.appels.length === 1 && JSON.parse(s2.appels[0].function.arguments).contenu === '# Titre', JSON.stringify(s2));
  check('Tool shim : outil inconnu ignoré, texte gardé', appelsDepuisTexte('<tool_call>{"name":"rm_rf","arguments":{}}</tool_call>', new Set(['lire_fichier'])).appels.length === 0);
  check('Tool shim : texte ordinaire intact', appelsDepuisTexte('Bonjour').reste === 'Bonjour');
  check('Arguments JSON invalides détectés', !!lireArguments('{"chemin": "a.md"').erreur && lireArguments('{"a":1}').args.a === 1 && lireArguments('').args && !!lireArguments('[1]').erreur);
  const b = bornerSortie('x'.repeat(50000), 13763);
  check('Sortie bornée : début + fin + renvoi', b.length < 14000 && b.includes('caractères coupés'), b.length);

  // 2. Seuils de compaction tirés de la fenêtre réelle (32 k) : passation AVANT la fin de la fenêtre
  const c = ciblesCompaction({ provider: 'lmstudio', fenetre: 32768, socle: 5000, regles: { compaction_tokens: 140000, passation_tokens: 160000 } });
  check('Compaction 32 k : seuil 70 %, passation 90 % (avant : 100 %)', c.seuil === 22938 && c.passation === 29491, `${c.seuil} / ${c.passation}`);
  const cg = ciblesCompaction({ provider: 'claude-cli', fenetre: 1000000, regles: {} });
  check('Grande fenêtre inchangée (1 M : marge 50 k)', cg.seuil === 700000 && cg.passation === 900000, `${cg.seuil} / ${cg.passation}`);

  // 3. Élagage à 32 k : se déclenche (avant : jamais sous 60 k)
  const msgs = [{ role: 'system', content: 's' }];
  for (let i = 0; i < 6; i++) { msgs.push({ role: 'assistant', content: '', tool_calls: [appel('lire_fichier', { chemin: `f${i}` }, `t${i}`)] }); msgs.push({ role: 'tool', tool_call_id: `t${i}`, content: 'y'.repeat(12000) }); }
  const e1 = elaguerMessagesOutils(msgs.map(m => ({ ...m })), { protegerTokens: 40000, gainMinTokens: 20000 });
  const e2 = elaguerMessagesOutils(msgs, { protegerTokens: R.protegerTokens, gainMinTokens: R.gainMinTokens, dossier: join(dir, 'sorties') });
  check('Élagage : rien avec les anciens seuils, élagage avec ceux de la fenêtre', e1.elagues === 0 && e2.elagues >= 3, `${e1.elagues} / ${e2.elagues}`);

  // 4. Tour réel contre le faux LM Studio : modèle absent remplacé, fenêtre rendue, réflexion « low »
  script = [{ message: { content: '', tool_calls: [appel('lire_fichier', { chemin: 'a.md' })] } }, { message: { content: 'Résumé fait.' } }];
  recus.length = 0; executes.length = 0;
  let r = await tour(p, { agent: { localTools: outils() } });
  check('Modèle absent (qwen3.6) → modèle chargé (qwen3.8)', recus.every(c => c.model === 'qwen/qwen3.8-27b'), recus.map(c => c.model).join(','));
  check('Fenêtre réelle rendue dans l\'usage (32 768)', r.usage?.fenetre === 32768, JSON.stringify(r.usage));
  check('Réflexion « low » envoyée dans la boucle d\'outils', recus.every(c => c.reasoning_effort === 'low'), recus.map(c => c.reasoning_effort).join(','));
  check('Outil exécuté puis réponse', executes.length === 1 && r.texte === 'Résumé fait.', r.texte);
  check('Boucle d\'outils en flux (pas de coupure à 5 min), arguments recomposés', recus.every(c => c.stream === true) && executes[0]?.a?.chemin === 'a.md', JSON.stringify(executes));
  check('Remplacement annoncé', r.evs.some(e => e.type === 'thinking' && /absent de LM Studio/.test(e.text)));

  // 5. Réglage « serveur » : aucun reasoning_effort envoyé
  const pServ = createOpenAILocal({ url, modele_defaut: 'qwen/qwen3.8-27b', reflexion: 'serveur' });
  script = [{ message: { content: 'ok' } }]; recus.length = 0;
  await tour(pServ, { agent: { localTools: outils() } });
  check('reflexion: serveur → rien n\'est imposé', recus.length === 1 && !('reasoning_effort' in recus[0]));

  // 6. Tool shim dans la boucle
  script = [{ message: { content: 'Je lis.\n<tool_call>\n{"name": "lire_fichier", "arguments": {"chemin": "b.md"}}\n</tool_call>' } }, { message: { content: 'Lu.' } }];
  recus.length = 0; executes.length = 0;
  r = await tour(p, { agent: { localTools: outils() } });
  check('Appel écrit en texte exécuté (shim)', executes.length === 1 && executes[0].a.chemin === 'b.md' && r.usage.format.texte === 1, JSON.stringify(r.usage.format));
  check('Shim : l\'historique renvoyé contient un vrai tool_calls + réponse d\'outil', recus[1].messages.some(m => m.role === 'assistant' && m.tool_calls?.[0]?.function?.name === 'lire_fichier') && recus[1].messages.some(m => m.role === 'tool'));

  // 7. Arguments invalides : pas d'exécution, erreur renvoyée au modèle, qui corrige
  script = [{ message: { content: '', tool_calls: [appel('ecrire_fichier', '{"chemin": "c.md", "contenu": "x')] } },
    { message: { content: '', tool_calls: [appel('ecrire_fichier', { chemin: 'c.md', contenu: 'x' })] } }, { message: { content: 'Écrit.' } }];
  recus.length = 0; executes.length = 0;
  r = await tour(p, { agent: { localTools: outils() } });
  check('JSON invalide : pas exécuté avec {} (avant : exécuté sans arguments)', executes.length === 1 && executes[0].a.chemin === 'c.md', JSON.stringify(executes));
  check('JSON invalide : erreur de format renvoyée au modèle', recus[1].messages.some(m => m.role === 'tool' && /Erreur de format/.test(m.content)) && r.usage.format.invalides === 1);

  // 8. Réflexion coupée : relance UNE fois, réflexion plus basse, JAMAIS de « continue »
  script = [{ message: { content: '', reasoning_content: 'je réfléchis…' }, finish_reason: 'length' }, { message: { content: 'Réponse.' } }];
  recus.length = 0;
  r = await tour(p, { agent: { localTools: outils() } });
  check('Réflexion coupée : relancée avec « off » (depuis low)', recus.length === 2 && recus[1].reasoning_effort === 'off', recus.map(c => c.reasoning_effort).join(','));
  check('Réflexion coupée : aucun message « continue » ajouté', recus[1].messages.length === recus[0].messages.length && !recus[1].messages.some(m => /continu/i.test(m.content || '')));
  check('Réflexion coupée : la réponse de la relance est rendue', r.texte === 'Réponse.', r.texte);
  script = [{ message: { content: '' }, finish_reason: 'length' }, { message: { content: '' }, finish_reason: 'length' }];
  recus.length = 0;
  r = await tour(p, { agent: { localTools: outils() } });
  check('Deux coupures : une seule relance, message clair', recus.length === 2 && /Réponse coupée/.test(r.texte), r.texte);

  // 9. Contexte presque plein : plus d'outil, bilan demandé (passation dans le tour)
  script = [{ message: { content: '', tool_calls: [appel('lire_fichier', { chemin: 'gros' })] }, usage: { prompt_tokens: 30000, completion_tokens: 10 } }, { message: { content: 'Bilan : …' } }];
  recus.length = 0;
  r = await tour(p, { agent: { localTools: outils() } });
  check('Près de la limite (30 k / 32 k) : appel suivant sans outils', recus.length === 2 && !recus[1].tools && /presque plein/.test(recus[1].messages.at(-1).content), JSON.stringify(recus[1]?.messages?.at(-1)).slice(0, 120));

  // 10. Sortie d'outil énorme : bornée dans l'historique envoyé
  script = [{ message: { content: '', tool_calls: [appel('lire_fichier', { chemin: 'gros' })] } }, { message: { content: 'ok' } }];
  recus.length = 0;
  await tour(p, { agent: { localTools: outils('z'.repeat(60000)) } });
  const t2 = recus[1].messages.find(m => m.role === 'tool');
  check('Sortie de 60 000 caractères bornée (≈ 13 800)', t2 && t2.content.length < 14000, t2?.content.length);

  // 11. Limite d'appels : bilan forcé, sans outils
  const p2 = createOpenAILocal({ url, modele_defaut: 'qwen/qwen3.8-27b', max_appels_outils: 2 });
  script = [1, 2, 3].map(() => ({ message: { content: '', tool_calls: [appel('lire_fichier', { chemin: 'a' })] } }));
  recus.length = 0;
  r = await tour(p2, { agent: { localTools: outils() } });
  check('Limite d\'appels : 3e appel sans outils, bilan demandé', recus.length === 3 && !recus[2].tools && /Limite d'appels/.test(recus[2].messages.at(-1).content));

  // 12. Sans outils (chemin en flux) : modèle remplacé, fenêtre rendue, pas de réflexion imposée
  script = [{ message: { content: 'Salut' } }]; recus.length = 0;
  r = await tour(p, { agent: {} });
  check('Flux sans outils : modèle chargé, fenêtre rendue, réflexion du serveur', recus[0].model === 'qwen/qwen3.8-27b' && r.usage?.fenetre === 32768 && !('reasoning_effort' in recus[0]) && r.texte === 'Salut', JSON.stringify(r.usage));

  // 13. Fenêtre forcée par la config (LM Studio ancien sans /api/v0)
  const p3 = createOpenAILocal({ url, modele_defaut: 'qwen/qwen3.8-27b', fenetre: 16384 });
  script = [{ message: { content: 'ok' } }];
  r = await tour(p3, { agent: { localTools: outils() } });
  check('fenetre: de la config prioritaire', r.usage?.fenetre === 16384);

  // 14. Recherche et commandes SOUS LE GARDE (serveur jacquard-fichiers, vrai garde) : chercher, commande, refus.
  const proj = join(dir, 'projet'); mkdirSync(join(proj, 'src'), { recursive: true });
  writeFileSync(join(proj, 'src', 'a.mjs'), 'export const TVA_REDUITE = 0.055;\n');
  writeFileSync(join(proj, 'notes.md'), 'Le code TVA_REDUITE vaut 5,5 %.\n');
  writeFileSync(join(proj, 'echec.mjs'), 'process.exit(3);\n');
  const base = { defs: [{ name: 'lire_fichier', description: 'Lit', parameters: { type: 'object', properties: {} } }], exec: async () => 'local', phrase: n => n };
  const tf = avecOutilsFichiers(base, { mcp: join(ROOT, 'server', 'mcp-fichiers.mjs'), cwd: proj,
    env: { JACQUARD_DIRS: proj, JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: join(dir, 'garde-refus.log'), JACQUARD_OUTILS: 'Read,Glob,Grep,Write,Edit,Bash', JACQUARD_SHELL: 'large' } });
  try {
    await tf.preparer();
    check('Pont jacquard-fichiers : chercher, modifier_fichier, commande ajoutés ; lire_fichier reste local', tf.defs.map(x => x.name).join(',') === 'lire_fichier,chercher,modifier_fichier,commande', tf.defs.map(x => x.name).join(','));
    const trouve = await tf.exec('chercher', { motif: 'TVA_REDUITE' });
    check('chercher : trouve le mot dans tout le projet', /src\/a\.mjs:1/.test(trouve) && /notes\.md:1/.test(trouve), trouve);
    check('lire_fichier : version locale gardée', await tf.exec('lire_fichier', {}) === 'local');
    const cmd = await tf.exec('commande', { commande: 'node echec.mjs' });
    check('commande en échec : résultat lisible (pas un refus), ou bac à sable exigé sur Linux', /^code 3/.test(cmd) || /bac à sable indisponible/.test(cmd), cmd.slice(0, 120));
    let refus = ''; try { await tf.exec('commande', { commande: 'curl https://example.com' }); } catch (e) { refus = e.message; }
    check('commande réseau refusée par le garde', /Garde Jacquard/.test(refus), refus.slice(0, 120));
    refus = ''; try { await tf.exec('commande', { commande: 'touch ../hors-projet.txt' }); } catch (e) { refus = e.message; }
    check('commande hors du projet refusée par le garde', /Garde Jacquard/.test(refus) && !existsSync(join(dir, 'hors-projet.txt')), refus.slice(0, 120));
    const mod = await tf.exec('modifier_fichier', { chemin: 'src/a.mjs', ancien: '0.055', nouveau: '0.06' });
    check('modifier_fichier : remplacement exact sous le garde', /modifié/.test(mod) && readFileSync(join(proj, 'src', 'a.mjs'), 'utf8').includes('0.06'), mod);
  } finally { tf.fermer(); }
} catch (e) { ko++; console.log('ERREUR', e.stack); }
finally {
  srv.closeAllConnections?.(); srv.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`);
  process.exitCode = ko ? 1 : 0;
}
