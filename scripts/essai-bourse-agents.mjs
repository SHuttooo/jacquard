// Essai RÉEL de la lecture bourse (04/12/2026), à lancer sur le NAS : vrai Wealthfolio, base en mémoire, accord simulé
// côté test seulement (aucune carte dans la vraie instance). N'affiche AUCUN montant : seulement des comptes, des formes
// et des vrai/faux. Usage : JACQUARD_SERVICES_CLES=<fichier secret> node --no-warnings scripts/essai-bourse-agents.mjs
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
const { createWealthfolio, routeBourse, ENTREE_ACCORD, OUTIL_ACCORD } = await imp('bourse-agents.mjs');
const { confServices, lireCles } = await imp('services-nas.mjs');
const { empreinte } = await imp('accords.mjs');
const forme = o => Array.isArray(o) ? `[${o.length}] ${o[0] ? forme(o[0]) : ''}` : o && typeof o === 'object' ? `{${Object.keys(o).map(k => `${k}${o[k] && typeof o[k] === 'object' && !Array.isArray(o[k]) ? `:{${Object.keys(o[k]).join(',')}}` : ''}`).join(', ')}}` : typeof o;

const s = confServices(ROOT).services.wealthfolio;
const k = lireCles()?.wealthfolio || {};
console.log('url', s?.url, '| mot de passe rangé :', !!(k.mot_de_passe || k.cle));
const wf = createWealthfolio({ url: s.url, motDePasse: () => k.mot_de_passe || k.cle || null });
const comptes = await wf.comptes();
console.log('comptes :', comptes.length, '| forme :', forme(comptes));
console.log('portée de profil :', wf._etat().scope ? 'oui' : 'non (version sans profils)');
const actifs = comptes.filter(c => c.isActive !== false && !c.isArchived).map(c => c.id);
const pos = actifs.length ? await wf.positions(actifs) : [];
console.log('positions :', pos.length, '| types :', [...new Set(pos.map(p => p.holdingType))].join(','), '| forme :', forme(pos));
const valos = actifs.length ? await wf.valorisations(actifs).catch(e => (console.log('valorisations : erreur', e.message), [])) : [];
console.log('valorisations :', valos.length, '| forme :', forme(valos));

// Route complète, base en mémoire.
const raw = new DatabaseSync(':memory:');
raw.exec(`CREATE TABLE demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT, priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT, vivante INTEGER DEFAULT 1, par_appareil TEXT)`);
const db = { raw, getThread: () => null };
const accords = { deposer: () => ({ numero: 'Q0', texte: '' }), consommer: () => 1 };
const ctx = { root: ROOT, from: 'jacquard', th: 'essai', proprio: 'proprio', accords, db, journalGarde: { noter: () => {} }, client: wf };
const montant = o => /"(quantite|valeur|valeur_totale|prix|cout|plus_value)"/.test(JSON.stringify(o));
for (const a of ['positions', 'comptes', 'resume']) {
  const [c, r] = await routeBourse({ action: a }, ctx);
  console.log(`${a} sans montants : HTTP ${c}, source ${r.source || '-'}, ${r.vide ? `VIDE (${r.info}; ${r.detail})` : `lignes ${r.positions?.length ?? r.comptes?.length ?? r.nombre_positions}`}, montant visible : ${montant(r)}${r.repli ? `, repli : ${r.repli}` : ''}`);
}
raw.prepare(`INSERT INTO demandes(cle, type, thread_id, titre, detail, statut, cree_le) VALUES ('t', 'permission', 'essai', 'essai', ?, 'executee', ?)`).run(JSON.stringify({ empreinte: empreinte(OUTIL_ACCORD, ENTREE_ACCORD) }), new Date().toISOString());
const [c, r] = await routeBourse({ action: 'resume', montants: true }, ctx);
console.log(`resume avec accord simulé : HTTP ${c}, montants présents : ${montant(r)}, valeur totale renseignée : ${r.valeur_totale != null}, devise ${r.devise || '-'}`);
