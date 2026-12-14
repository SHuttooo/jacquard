// Capacités séparées de Codex sur le NAS (11/12) : conversation par le superviseur, commandes natives par le bac.
// Le statut dit laquelle manque ; un tour natif échoue avant tout lancement ; la chaîne abandonne les autres modèles du
// même lanceur. Aucun fournisseur appelé : lanceur, bac et connexion sont remplacés.
import assert from 'node:assert/strict';
import { retirerMemeLanceur } from '../server/runner.mjs';
import { classerErreur, sansEffet } from '../server/fiabilite.mjs';
import { createCodexCli, chantierCodexNas } from '../server/providers/codex-cli.mjs';

let ok = 0;
const check = (nom, cond, detail = '') => { assert.ok(cond, nom + (detail ? ' — ' + detail : '')); ok++; console.log('ok', nom); };
const PROC = "Bac Codex indisponible : bwrap: Can't mount proc on /newroot/proc: Operation not permitted";

// Chaîne Auto du 11/12 : Sol puis Astra (même lanceur Codex), puis Claude.
const codex = { id: 'codex' }, claude = { id: 'claude' };
const chain = [{ provider: codex, model: 'sol' }, { provider: codex, model: 'astra' }, { provider: claude, model: 'opus' }];
check('Panne du bac classée « isolement »', classerErreur(PROC) === 'isolement');
check('Aucune action avant la panne : secours permis', sansEffet([]));
check('Les autres modèles du même lanceur sortent de la chaîne', retirerMemeLanceur(chain, 0, codex) === 1 && chain.map(c => c.model).join() === 'sol,opus');
check('Les rangs déjà passés et les autres fournisseurs restent', chain[0].model === 'sol' && chain[1].provider === claude);

const ch = d => ({ chantierFil: true, env: { JACQUARD_CHANTIER: d } });
check('Chantier : identifiant tiré du dossier du chantier', chantierCodexNas(ch('/app/data/chantiers/abc12345')) === 'abc12345');
check('Chantier : dossier hors de la racine refusé', chantierCodexNas(ch('/app/data/chantiers/../x')) === '' && chantierCodexNas(ch('/mnt/nas/Projets/x')) === '');
check('Chantier : session reprise ou sortie structurée exclues', chantierCodexNas(ch('/app/data/chantiers/abc12345'), 'sess') === '' && chantierCodexNas({ ...ch('/app/data/chantiers/abc12345'), jsonSchema: {} }) === '');
check('Fil sans chantier : pas de route chantier', chantierCodexNas({ env: { JACQUARD_CHANTIER: '/app/data/chantiers/abc12345' } }) === '');

const nasPossible = process.platform === 'linux' && !process.env.JACQUARD_TEST_DIR;
if (nasPossible) {
  process.env.CODEX_HOME = '/home/node/.codex';
  const appels = [];
  const etatBac = async (_b, nas) => { appels.push(nas ? 'superviseur' : 'natif'); return nas ? { ok: true } : { ok: false, detail: PROC.replace('Bac Codex indisponible : ', '') }; };
  const etatConnexion = async () => ({ out: 'Logged in using ChatGPT' });
  const p = createCodexCli({ commande: 'sh' }, { routeNas: () => true, etatBac, etatConnexion });
  const st = await p._status('/home/node/.codex');
  check('Route allumée : Codex disponible pour la conversation', st.ok === true && st.capacites?.conversation?.ok === true, JSON.stringify(st));
  check('Le statut nomme les routes et la cause du refus natif', st.capacites?.natif?.ok === false && /conversation et tâches hors code via MCP/.test(st.detail) && /mount proc/.test(st.detail) && /Contexte NAS désactivé/.test(st.detail), st.detail);
  const active = createCodexCli({ commande:'sh', verification_nas:true, contexte_nas:true, chantiers_nas:true }, {routeNas:()=>true, etatBac, etatConnexion});
  const complet = await active._status('/home/node/.codex');
  check('Une route configurée ne valide pas le bac natif', complet.capacites.contexteNas && complet.capacites.verificationNas && !complet.capacites.natif.ok && /Chantier NAS configuré/.test(complet.detail));
  check('Conversation éligible : route du superviseur (transcription complète)', p.fullTranscriptEachTurn === true);

  // Tour de code : il demande le bac natif, refusé avant tout lancement de Codex.
  let lance = false;
  const p2 = createCodexCli({ commande: 'sh' }, { routeNas: () => true, etatBac, etatConnexion, tourServeur: async function* () { lance = true; } });
  let err = null;
  try { for await (const _ of p2.chat({ prompt: 'corrige le test', cwd: '/tmp', agent: { code: true } })) { /* rien */ } } catch (e) { err = e; }
  check('Tour natif : refus avant lancement, cause isolement', !lance && err && classerErreur(err.message) === 'isolement', err?.message);

  const p3 = createCodexCli({ commande: 'sh' }, { routeNas: () => false, etatBac, etatConnexion });
  const st3 = await p3._status('/home/node/.codex');
  check('Route éteinte et bac rouge : Codex indisponible (Auto ne le choisit pas)', st3.ok === false && /Bac Codex indisponible/.test(st3.detail), JSON.stringify(st3));
  check('Route éteinte : transport historique', p3.fullTranscriptEachTurn === false);
  let allume = false;
  const p4 = createCodexCli({ commande: 'sh' }, { routeNas: () => allume, etatBac, etatConnexion });
  const avant = p4.fullTranscriptEachTurn; allume = true;
  const st4 = await p4._status('/home/node/.codex');
  check('Interrupteur allumé après le démarrage : pris en compte sans redémarrer', !avant && p4.fullTranscriptEachTurn === true && st4.ok === true, JSON.stringify(st4));
} else console.log('SKIP partie NAS (Linux hors banc requis)');
console.log(`OK ${ok}/${ok} capacités Codex NAS`);
