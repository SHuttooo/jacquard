// Pas de budget par fil (07/12) : le Pilote Astrolab a annoncé « j'ai dépassé le budget prévu pour ce fil aujourd'hui
// (≈1,3×), je confie le reste à des modèles moins chers ». Règles de l’utilisateur : aucun plafond de tokens par-dessus l'agent
// (seulement un filet contre les vrais emballements) et jamais de méthode dégradée à cause d'un budget ; un changement de
// moteur ne se fait que pour le quota d'abonnement réel (seuils-quota.mjs), et il est dit.
// Vérifie : un fil à 1,3× puis 3× son allocation garde le même modèle et la même méthode, sans message de dépassement ni
// consigne « modèle moins cher » ; le filet anti-emballement se déclenche toujours sur une vraie boucle.
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 500)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-sans-budget-'));
process.env.JACQUARD_TEST_DIR = join(tmp, 'unit'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });

const { createPartQuota, CONSIGNE_REPERE } = await imp('part-quota.mjs');
const { openDb } = await imp('db.mjs');
const { createContexte } = await imp('contexte.mjs');
const { createArchive } = await imp('archive.mjs');
const { createRunner } = await imp('runner.mjs');
const { MARQUEUR_FICHE } = await imp('fil-contexte.mjs');
const YAML = (await import(pathToFileURL(join(ROOT, 'node_modules', 'yaml', 'dist', 'index.js')).href).catch(() => import('yaml'))).default;

// Ce qui pousserait un agent à réduire sa méthode ou à changer de modèle à cause d'un budget.
const DEGRADE = /moins chers?|confie le reste|rends la main|résume|C'est une cible|dis-lui en une phrase ce que ce travail a coûté|budget prévu|dépassé le budget/i;

// ---------- 1. Bloc <consommation> (part-quota.mjs) : l'allocation n'est qu'une information ----------
const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'f.db'));
{
  const pq = createPartQuota({ db, getAbonnements: () => ({ claude: { plan: 'ultra' } }) });
  const quotas = [{ provider: 'claude', fenetres: [{ id: 'seven_day', nom: 'Semaine, tous modèles', usedPct: 30, confiance: 'mesure' }] }];
  for (const [fois, tokens] of [['1,3×', 130], ['3×', 300]]) {
    for (const direct of [false, true]) {
      for (const jour of [false, true]) { // jour = Pilote ou conversation principale (24 h glissantes)
        const l = pq.ligneAgent({ quotas, fil: { usd: 1, tours: 4, tokens, allocation: { tokens: 100 }, jour, direct }, provider: 'claude', noms: { claude: 'Claude' } });
        const cas = `${fois}${direct ? ', l’utilisateur dans le fil' : ''}${jour ? ', Pilote (24 h)' : ''}`;
        check(`Bloc <consommation> à ${cas} : part affichée (utilisé ${tokens} %), pour information seulement`, l.includes(`utilisé ${tokens} %`) && l.includes(CONSIGNE_REPERE) && /jamais un budget ni un plafond/.test(l), l);
        check(`Bloc <consommation> à ${cas} : aucune consigne de réduire, de changer de modèle ou d'annoncer un dépassement`, !DEGRADE.test(l), l);
      }
    }
  }
  check('Consigne : seul un quota d\'abonnement réel fait changer de moteur, et Jacquard le dit', /quota d'abonnement réellement serré ou épuisé fait changer de moteur : Jacquard le fait lui-même et le dit/.test(CONSIGNE_REPERE));
}

// ---------- 2. Consignes écrites (prompts et coordinateur) ----------
{
  const proc = readFileSync(join(ROOT, 'prompts', 'jacquard-procedures.md'), 'utf8');
  const ligne = proc.split('\n').find(l => (l.startsWith('Consommation :') || l.startsWith('Usage:'))) || '';
  check('consignes-jacquard : ni plafond ni budget par fil, pas de modèle moins cher ni d\'arrêt « pour économiser »', /ni plafond ni budget par fil|no cap and no budget per thread/.test(ligne) && /Ne change jamais de modèle, ne réduis jamais la méthode|Never change model, never cut the method/.test(ligne) && !/si ton travail consomme beaucoup/.test(ligne) && !/décide toi-même de ralentir/.test(ligne), ligne);
  check('consignes-jacquard : le filet anti-emballement est toujours décrit', /filet de sécurité|safety net/.test(ligne) && /vraie boucle|real loop/.test(ligne), ligne);
  const jm = readFileSync(join(ROOT, 'prompts', 'jacquard.md'), 'utf8').split('\n').find(l => l.startsWith('Consommation :') || l.startsWith('Usage:')) || '';
  check('jacquard.md : le bloc <consommation> est une information, pas un budget', /pas un budget|not a budget/.test(jm) && /ne change ni de modèle ni de méthode pour économiser|change neither model nor method to save/.test(jm), jm);
  const ctx = readFileSync(join(ROOT, 'server', 'contexte.mjs'), 'utf8');
  check('Coordinateur : plus de « réduis les allocations et préfère Sonnet, Haiku » ni de « respecte de lui-même »', !/réduis les allocations/.test(ctx) && !/respecte de lui-même/.test(ctx) && /repère affiché, jamais un budget/.test(ctx));
  const mcp = readFileSync(join(ROOT, 'server', 'mcp.mjs'), 'utf8') + readFileSync(join(ROOT, 'server', 'mcp-socle.mjs'), 'utf8');
  check('Outils lancer_fil / creer_tache : allocation décrite comme repère, pas comme cible à respecter', !/respecte de lui-même/.test(mcp) && !/cible \(pas un arrêt\)/.test(mcp) && /jamais un plafond/.test(mcp));
}

// ---------- 3. Runner : 1,3× puis 3× l'allocation, même modèle, même méthode ; filet sur une vraie boucle ----------
{
  const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
  regles.roles.chat = ['faux:modele'];
  regles.moteur.budgets = { fil: { tokens: 100 } }; // allocation : 100 tokens comptés
  let scenario = 'normal', tour = 0;
  const appels = [], injections = [];
  // Tokens comptés par tour (neufs + sortie) : 130 puis 170 → 1,3× après le 1er tour, 3× après le 2e.
  const COUT = [120, 160, 50, 50, 50, 50];
  const faux = {
    id: 'faux', nom: 'Faux', type: 'faux-cli', modele_defaut: 'modele', supportsHistory: false,
    status: async () => ({ ok: true }),
    async *chat(req) {
      const { agent, signal, ...vu } = req;
      appels.push({ model: req.model, systemPrompt: req.systemPrompt, texte: JSON.stringify(vu) });
      let arret = false;
      const inj = agent?.injection;
      inj?.brancher({ surNouveau: () => { const l = inj.prendre(); for (const x of l) { injections.push(x.texte); if (/ARRÊT PROPRE/.test(x.texte)) arret = true; } inj.livre(l.map(x => x.id)); }, retirer: () => false });
      yield { type: 'session', id: 'S-' + Math.random() };
      const n = scenario === 'boucle' ? 12 : 3;
      for (let i = 0; i < n; i++) {
        if (arret) break;
        yield { type: 'tool', id: 't' + i, name: 'Bash', input: { command: scenario === 'boucle' ? 'npm test' : `echo ${i}` } };
        yield { type: 'tool_result', id: 't' + i, text: scenario === 'boucle' ? 'Error: same failure' : `${i}` };
      }
      yield { type: 'text', text: arret ? `Je m'arrête.\n\n${MARQUEUR_FICHE}\n### Objectif\nfaire passer les tests\n### État\nbloqué` : 'Fait.' };
      yield { type: 'done', usage: { input_tokens: COUT[tour] || 50, output_tokens: 10, cost_equiv_usd: 0.01, neufs: COUT[tour++] || 50 } };
    },
  };
  const contexte = createContexte({ root: ROOT, projetsDir: join(process.env.JACQUARD_TEST_DIR, 'projets'), db, getRegles: () => regles });
  const runner = createRunner({ db, archive: createArchive({ localDir: join(process.env.JACQUARD_TEST_DIR, 'archive') }), contexte, getRegles: () => regles, getProviders: () => ({ list: [faux], byId: { faux }, abonnements: {} }), root: ROOT, token: 'x', port: 1 });
  const th = db.createThread({ project_id: 'jacquard', title: 'essai sans budget' });
  // Fil lancé par un coordinateur (pas de message de l’utilisateur) : c'était le cas qui recevait « confie le reste à un modèle moins cher ».
  for (let i = 0; i < 3; i++) await runner.runTurn({ thread: db.getThread(th.id), sel: 'faux:modele', author: 'agent', text: `étape ${i}` });
  const ratios = [runner.budgets.etatFil(th.id)?.ratio];
  check('Le fil a bien dépassé son allocation (≥ 3×) : la part reste mesurée et affichée', ratios[0] >= 3, JSON.stringify(runner.budgets.etatFil(th.id)));
  check('Tour 2 (fil à 1,3×) : bloc <consommation> « utilisé 130 % », pour information', /utilisé 130 %/.test(appels[1]?.texte || '') && (appels[1]?.texte || '').includes('Information seulement'), (appels[1]?.texte || '').slice(-700));
  check('Tour 3 (fil à 3×) : bloc <consommation> « utilisé 300 % », pour information', /utilisé 300 %/.test(appels[2]?.texte || '') && (appels[2]?.texte || '').includes('Information seulement'), (appels[2]?.texte || '').slice(-700));
  check('Même modèle à 1×, 1,3× et 3× (aucune bascule vers un modèle moins cher)', appels.length === 3 && appels.every(a => a.model === appels[0].model), JSON.stringify(appels.map(a => a.model)));
  check('Même méthode : consignes système identiques d\'un tour à l\'autre', appels.every(a => a.systemPrompt === appels[0].systemPrompt));
  const blocs = appels.map(a => (JSON.parse(a.texte).conso || a.texte.match(/<consommation>[\s\S]*?<\/consommation>/)?.[0] || ''));
  check('Bloc <consommation> de chaque tour : aucune consigne de réduire, résumer ou confier à un modèle moins cher', blocs.every(b => b && !DEGRADE.test(b)), blocs.join(' || ').slice(0, 900));
  check('Anciennes consignes absentes de tout ce que voit l\'agent', !appels.some(a => /C'est une cible|confie le reste à un modèle moins cher|si ton travail consomme beaucoup|réduis les allocations/.test(a.texte + a.systemPrompt)));
  const msgs = db.listMessages(th.id);
  check('Pas de message de dépassement, pas d\'arrêt : 3 réponses, fil actif', msgs.filter(m => m.role === 'assistant').length === 3 && !db.getThread(th.id).etat && !msgs.some(m => m.role !== 'user' && /budget|dépass/i.test(m.content || '')), JSON.stringify(msgs.filter(m => m.role !== 'user').map(m => String(m.content).slice(0, 80))));
  check('Le filet ne dit rien sur un usage normal, même au-delà de l\'allocation', injections.length === 0, injections.join(' | '));

  scenario = 'boucle';
  const r = await runner.runTurn({ thread: db.getThread(th.id), sel: 'faux:modele', author: 'proprio', text: 'fais passer les tests' });
  check('Vraie boucle : le filet prévient l\'agent puis demande un arrêt propre', /FILET/.test(injections[0] || '') && /boucle/.test(injections[0] || '') && injections.some(t => /ARRÊT PROPRE/.test(t)), injections.join(' | '));
  check('Vraie boucle : fil mis en pause par le filet (pause_filet), pas par un budget', r.bloque === 'pause' && db.getThread(th.id).etat === 'pause_filet', JSON.stringify({ bloque: r.bloque, etat: db.getThread(th.id).etat }));
}

// ---------- 4. Pilote Astrolab (07/12) : 12,94 $ sur 8 $/jour → plus « épuisé » ; filet à 10× ; changement de moteur dit ----------
{
  const { createBudgets, FILET_FACTEUR } = await imp('budgets.mjs');
  const { ligneChangementMoteur, raisonChangement } = await imp('changement-moteur.mjs');
  const regles4 = { moteur: { budgets: { pilote: { usd: 8, periode: 'jour' }, fil: { usd: 5 } } } };
  const b = createBudgets({ db, getRegles: () => regles4 });
  const parent = db.createProject ? (() => { try { return db.createProject({ name: 'Astrolab essai', parent_id: 'jacquard' }); } catch { return null; } })() : null;
  const th = db.createThread({ project_id: parent?.id || 'jacquard', title: 'Pilote essai', kind: 'coordinateur' });
  const run = usd => db.raw.prepare(`INSERT INTO runs (kind, thread_id, project_id, provider, model, started_at, cost_equiv_usd, neufs, cache_ecrit, output_tokens, input_tokens, cache_tokens) VALUES ('chat', ?, ?, 'faux', 'modele', ?, ?, 0, 0, 0, 0, 0)`).run(th.id, th.project_id, new Date().toISOString(), usd);
  run(12.94);
  const e = b.etatFil(th.id);
  check(`Pilote à 12,94 $ pour 8 $/jour (type ${e?.type}) : allocation dépassée affichée, mais PAS épuisé`, e && e.allocation_depassee === true && e.epuise === false && e.filet?.facteur === FILET_FACTEUR, JSON.stringify(e));
  check(`Filet du Pilote = ${FILET_FACTEUR}× l'allocation`, e?.filet?.usd === +(e.limite.usd * FILET_FACTEUR).toFixed(4), JSON.stringify(e?.filet));
  run(e.limite.usd * FILET_FACTEUR);
  check('Au-delà de 10× : jamais épuisé (08/12 : plus de filet en argent ni en tokens, seuil affiché pour information)', b.etatFil(th.id).epuise === false && b.etatFil(th.id).filet.atteint === false, JSON.stringify(b.etatFil(th.id)));

  check('Ligne de changement de moteur : avant, après, raison', ligneChangementMoteur({ avant: 'Opus', apres: 'gemini-4-argon (Antigravity)', raison: 'quota Claude : 30 % restant (semaine), réserve 40 %' }) === '↔ Moteur : Opus → gemini-4-argon (Antigravity) (quota Claude : 30 % restant (semaine), réserve 40 %)');
  check('Raison : quota d\'abonnement réel', /^quota Claude : 30 % restant \(semaine\), réserve 40 %$/.test(raisonChangement({ basculeQuota: { de: { provider: { nom: 'Claude (abonnement)' } }, pct: 70, fenetre: 'semaine', reserve: 40 } })));
  check('Raison : panne', /^panne : délai dépassé/.test(raisonChangement({ bascule: { raison: 'délai dépassé' } })));
  check('Raison : choix de modèle / Auto', raisonChangement({ choixAvant: null, choixMaintenant: 'claude:sonnet' }) === 'modèle choisi : claude:sonnet' && raisonChangement({ choixMaintenant: 'auto' }) === 'routage Auto du tour');
  const fil = readFileSync(join(ROOT, 'server', 'filet.mjs'), 'utf8');
  check('Filet de consommation : ne pousse plus vers un modèle moins cher', !/moins cher/.test(fil) && /Ne change pas de modèle/.test(fil));

  // Runner : fil au filet → pause avec notice, sans appel au moteur ; changement de moteur annoncé dans le fil.
  const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
  regles.roles.chat = ['faux:modele'];
  regles.moteur.budgets = { fil: { usd: 1 } };
  let appelsR = [];
  const mk = (id, nom) => ({ id, nom, type: id + '-cli', modele_defaut: 'modele', supportsHistory: false, status: async () => ({ ok: true }),
    async *chat(req) { appelsR.push(id); yield { type: 'session', id: 'S-' + Math.random() }; yield { type: 'text', text: 'Fait.' }; yield { type: 'done', usage: { input_tokens: 10, output_tokens: 5, cost_equiv_usd: 0.001, neufs: 10 } }; } });
  const fa = mk('faux', 'Faux'), fb = mk('autre', 'Autre');
  const contexte = createContexte({ root: ROOT, projetsDir: join(process.env.JACQUARD_TEST_DIR, 'projets4'), db, getRegles: () => regles });
  const runner = createRunner({ db, archive: createArchive({ localDir: join(process.env.JACQUARD_TEST_DIR, 'archive4') }), contexte, getRegles: () => regles, getProviders: () => ({ list: [fa, fb], byId: { faux: fa, autre: fb }, abonnements: {} }), root: ROOT, token: 'x', port: 1 });
  const t2 = db.createThread({ project_id: 'jacquard', title: 'changement de moteur' });
  await runner.runTurn({ thread: db.getThread(t2.id), sel: 'faux:modele', author: 'agent', text: 'un' });
  await runner.runTurn({ thread: db.getThread(t2.id), sel: 'autre:modele', author: 'agent', text: 'deux' });
  const ev = db.listMessages(t2.id).map(m => String(m.content || '')).find(c => c.startsWith('↔ Moteur'));
  check('Changement de moteur annoncé dans le fil en une ligne (avant → après, raison)', !!ev && /↔ Moteur : .*modele.*→.*\(modèle choisi/.test(ev) && !ev.includes('\n'), ev || JSON.stringify(db.listMessages(t2.id).map(m => String(m.content).slice(0, 80))));
  // 10× l'allocation (1 $) → filet.
  db.raw.prepare(`INSERT INTO runs (kind, thread_id, project_id, provider, model, started_at, cost_equiv_usd, neufs, cache_ecrit, output_tokens, input_tokens, cache_tokens) VALUES ('chat', ?, 'jacquard', 'autre', 'modele', ?, 10.5, 0, 0, 0, 0, 0)`).run(t2.id, new Date().toISOString());
  const avant = appelsR.length;
  let err = null; try { await runner.runTurn({ thread: db.getThread(t2.id), sel: 'auto', author: 'jacquard', text: 'relance auto' }); } catch (x) { err = x; }
  const notice = db.listMessages(t2.id).map(m => String(m.content || '')).find(c => /Filet anti-emballement/.test(c));
  check('Fil à 10× (08/12) : la relance automatique tourne, sans pause ni notice d\'argent', !err && !db.getThread(t2.id).etat && !notice && appelsR.length === avant + 1, `${err?.message} | ${db.getThread(t2.id).etat} | ${notice}`);
  // Un fil resté « budget atteint » d'avant le 08/12 reprend au tour suivant, sans l’utilisateur.
  const t3 = db.createThread({ project_id: 'jacquard', title: 'ancien budget atteint' });
  db.raw.prepare(`UPDATE threads SET etat = 'budget_atteint' WHERE id = ?`).run(t3.id);
  await runner.runTurn({ thread: db.getThread(t3.id), sel: 'autre:modele', author: 'jacquard', text: 'reprise' });
  check('Ancien « budget atteint » : levé, le fil reprend seul (relance automatique)', appelsR.length === avant + 2 && appelsR.at(-1) === 'autre' && !db.getThread(t3.id).etat, JSON.stringify({ appelsR, etat: db.getThread(t3.id).etat }));
  const run2 = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
  check('runner : plus aucun arrêt sur le coût ni les tokens (filetBudget retiré)', !/e\.filetBudget = true/.test(run2) && !/eb\?\.filet\?\.atteint/.test(run2));
  const fil2 = readFileSync(join(ROOT, 'server', 'filet.mjs'), 'utf8');
  check('filet : la consommation ne met jamais en pause ; une pause de boucle reprend seule (sans montant)', !/une\('pause', 'conso'/.test(fil2) && /reprise automatique/.test(fil2) && !/€|eurTexte|cout|usd|\d ?\$/i.test(fil2.slice(fil2.indexOf('export function textePause'))));
  const chien2 = readFileSync(join(ROOT, 'server', 'chien-de-garde.mjs'), 'utf8');
  check('chien de garde : pause du filet levée après REPRISE_FILET_MIN minutes', /depuis >= REPRISE_FILET_MIN \* 60e3/.test(chien2));
}

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
