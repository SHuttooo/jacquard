// Reprise bornée (03/12) : une session Claude Code au-dessus du seuil de compaction (compaction non faite) n'est plus reprise ;
// le tour repart d'une session neuve, à contexte de départ bien plus petit, sans perdre les outils indispensables du rôle.
// Base et dossiers jetables, aucun modèle, aucun réseau.   node --no-warnings scripts/test-reprise-bornee.mjs
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decisionReprise, texteRepriseBornee, contexteDeSession } from '../server/reprise-bornee.mjs';
import { mesurerContexte } from './mesure-contexte.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };

// 1. Décision
const cibles = { seuil: 120000, budgetVueTokens: 40000 };
const sess = { session_id: 's', last_message_id: 1 };
check('Pas de session → rien à décider', !decisionReprise({ sess: null, contexteTokens: 500000, cibles }).neuve);
check('Session sous le seuil → reprise normale (cache gardé)', !decisionReprise({ sess, contexteTokens: 110000, cibles }).neuve);
check('Contexte non mesuré → reprise normale', !decisionReprise({ sess, contexteTokens: null, cibles }).neuve);
const d = decisionReprise({ sess, contexteTokens: 234000, cibles });
check('Session à 234 k au-dessus du seuil de 120 k → session neuve', d.neuve && /234 k/.test(d.raison) && /120 k/.test(d.raison), JSON.stringify(d));
check('Réglage compaction.reprise_bornee: false → ancien comportement', !decisionReprise({ sess, contexteTokens: 234000, cibles, reglages: { reprise_bornee: false } }).neuve);
check('Phrase du journal : dit que rien n\'est supprimé et la taille visée', /session neuve/.test(texteRepriseBornee(d)) && /40 k/.test(texteRepriseBornee(d)) && /rien n'est supprimé/.test(texteRepriseBornee(d)));

// 2. Branchement dans runner.mjs : AVANT l'élagage à froid (second audit du 03/12, défaut 13) et avant le prompt ; seule la
//    session reprise est oubliée, contexte et seuil de CETTE session ; socle remesuré.
const src = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
const iFroid = src.indexOf('filCtx.elaguerAFroid('), iBorne = src.indexOf('decisionReprise({'), iPrompt = src.indexOf('let prompt = nouveau;');
check('runner.mjs : décision avant l\'élagage à froid et avant le prompt', iBorne > 0 && iFroid > iBorne && iPrompt > iFroid);
const ligne = src.slice(src.lastIndexOf('\n', iBorne), src.indexOf('\n', iBorne));
check('runner.mjs : SEULE la session reprise oubliée (clé fournisseur:modèle), sess remis à null, socle remesuré, journal', /db\.clearProviderSession\(thread\.id, cleSession\(provider, model\)\)/.test(ligne) && !/oublierSessions/.test(ligne) && /sess = null/.test(ligne) && /soclesAttente\.add/.test(ligne) && /texteRepriseBornee/.test(ligne));
check('runner.mjs : contexte de la session (contexteDeSession) et seuil de son modèle avec le socle mesuré', /contexteDeSession\(db\.raw, \{ threadId: thread\.id, sessionId: sess\.session_id/.test(ligne) && /contexteTokens: mes\?\.tokens/.test(ligne) && /ciblesFil\(thread, \{ provider, model: mes\?\.model \?\? model, socle: socles\.get\(thread\.id\) \|\| 0 \}\)/.test(ligne));

// 2 bis. Mesure par session (base jetable) : le dernier tour d'un AUTRE modèle ne compte pas.
{
  const { DatabaseSync } = await import('node:sqlite');
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE runs (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT, provider TEXT, model TEXT, session_id TEXT, contexte_tokens INTEGER)`);
  const ins = raw.prepare(`INSERT INTO runs(thread_id, provider, model, session_id, contexte_tokens) VALUES (?, ?, ?, ?, ?)`);
  ins.run('F', 'claude', 'sonnet', 'S-sonnet', 60000);
  ins.run('F', 'claude', 'opus', 'S-opus', 500000);
  const s1 = contexteDeSession(raw, { threadId: 'F', sessionId: 'S-sonnet', provider: 'claude', model: 'sonnet', contexteFil: 500000 });
  check('Session Sonnet à 60 k après un tour d\'Opus à 500 k : 60 k mesurés (pas le contexte du fil)', s1?.tokens === 60000 && s1.model === 'sonnet', JSON.stringify(s1));
  check('… donc reprise normale sous le seuil de Sonnet', !decisionReprise({ sess, contexteTokens: s1.tokens, cibles }).neuve);
  check('Session sans run connu, dernier tour d\'un autre modèle : non mesurée (null)', contexteDeSession(raw, { threadId: 'F', sessionId: 'S-x', provider: 'claude', model: 'sonnet', contexteFil: 500000 }) === null);
  check('Session sans run connu, dernier tour du même modèle : contexte du fil', contexteDeSession(raw, { threadId: 'F', sessionId: 'S-x', provider: 'claude', model: 'opus', contexteFil: 500000 })?.tokens === 500000);
  raw.close();
}
const avant = await mesurerContexte({ contexteRepris: 234000, reglagesCompaction: { reprise_bornee: false } });
const apres = await mesurerContexte({ contexteRepris: 234000 });
const pa = avant.find(x => x.role === 'pilote_code'), pb = apres.find(x => x.role === 'pilote_code');
check(`Pilote de jacquard-next : départ ${pa.total} → ${pb.total} tokens (au moins 40 % de moins)`, pb.total < pa.total * 0.6, `${pa.total} → ${pb.total}`);
check('Pilote : l\'historique repart borné (≤ 2 × la vue des coordinateurs)', pb.morceaux.historique <= 2 * pb.budget_vue && pb.morceaux.historique < pa.morceaux.historique, JSON.stringify(pb.morceaux));
check('Pilote : socle inchangé (système, outils, skills identiques)', ['systeme_jacquard', 'outils_mcp_jacquard', 'outils_natifs_estimes', 'skills'].every(k => pa.morceaux[k] === pb.morceaux[k]));
const ca = avant.find(x => x.role === 'coordination'), cb = apres.find(x => x.role === 'coordination');
check(`Conversation principale : départ ${ca.total} → ${cb.total}`, cb.total < ca.total * 0.6);
const fa = avant.find(x => x.role === 'code'), fb = apres.find(x => x.role === 'code');
check('Fil codeur (seuil 700 k sur Opus) : sous son seuil, la session est reprise comme avant', fa.total === fb.total && /reprise/.test(fb.reprise));
const indisp = { pilote_code: ['lancer_fil', 'lire_fil', 'demander_a_utilisateur', 'chercher_outil', 'utiliser_outil'], code: ['chercher_outil', 'utiliser_outil'], coordination: ['lancer_fil', 'lire_fil', 'chercher_outil', 'utiliser_outil'] };
for (const [role, noms] of Object.entries(indisp)) {
  const x = apres.find(y => y.role === role);
  check(`Outils indispensables toujours listés (${role}) : ${noms.join(', ')}`, noms.every(n => x.outils_mcp.includes(n)), noms.filter(n => !x.outils_mcp.includes(n)).join(', '));
}
check('Pilote de code : outils natifs de code présents (Read, Edit, Bash, Grep)', ['Read', 'Edit', 'Bash', 'Grep'].every(o => pb.natifs.includes(o)));
check('Outils MCP de Jacquard par rôle (mode différé), pas tout le catalogue : pilote ≤ 40 listés', pb.nb_outils_mcp > 0 && pb.nb_outils_mcp <= 40, pb.nb_outils_mcp);

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
