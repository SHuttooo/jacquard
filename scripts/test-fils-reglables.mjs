// Fils en même temps réglables (30/11) : calcul de la limite, route réservée à l’utilisateur, orchestration qui la suit.
import { DatabaseSync } from 'node:sqlite';
import { limiteEffective, createFilsReglables } from '../server/fils-reglables.mjs';

let ok = 0, ko = 0;
const vrai = (c, m) => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m); } };

// Calcul pur
vrai(limiteEffective({}).effectif === 8, 'sans choix : départ 8');
vrai(limiteEffective({ choix: 20 }).effectif === 12, 'jamais au-dessus du plafond dur 12');
vrai(limiteEffective({ choix: 0 }).effectif === 1, 'au moins 1');
vrai(limiteEffective({ choix: 10, memLibreMo: 1200 }).effectif === 5, 'mémoire basse : moitié du choix');
vrai(limiteEffective({ choix: 10, memLibreMo: 500 }).effectif === 2, 'mémoire très basse : 2');
vrai(limiteEffective({ choix: 10, quotaPct: 92 }).effectif === 5, 'quota haut : moitié');
vrai(limiteEffective({ choix: 10, quotaPct: 99 }).effectif === 1, 'quota presque épuisé : 1');
vrai(limiteEffective({ choix: 3, memLibreMo: 1200 }).effectif === 2, 'mémoire basse avec choix 3 : 2');
vrai(limiteEffective({ choix: 1, memLibreMo: 500 }).effectif === 1, 'jamais au-dessus du choix de l’utilisateur, même pour adapter');
vrai(limiteEffective({ choix: 6, memLibreMo: 4000, quotaPct: 40 }).raison === null, 'tout va bien : pas de raison, choix appliqué');

// Route
const db = { raw: new DatabaseSync(':memory:') };
let q = null;
const F = createFilsReglables({ db, json: (res, code, body) => { res.code = code; res.body = body; }, readBody: async req => req.body, getRegles: () => ({ orchestration: { fils_simultanes: 8, fils_plafond: 12 } }), quotaPct: () => q, memLibreMo: () => 4000 });
const appel = async (method, body, { U = { id: 'proprio' }, headers = {} } = {}) => { const res = {}; await F.routes({ method, body, headers }, res, { p: '/api/fils-simultanes', U }); return res; };
let r = await appel('GET');
vrai(r.code === 200 && r.body.effectif === 8 && r.body.defaut, 'GET : 8 par défaut');
r = await appel('POST', { choix: 10 });
vrai(r.code === 200 && r.body.effectif === 10 && F.effectif() === 10, 'L’utilisateur choisit 10');
r = await appel('POST', { choix: 13 });
vrai(r.code === 400 && F.effectif() === 10, 'au-dessus du plafond : refus');
r = await appel('POST', { choix: 4 }, { headers: { 'x-jacquard-interne': '1' } });
vrai(r.code === 403 && F.effectif() === 10, 'jeton interne (agent, outil) : refus');
r = await appel('POST', { choix: 4 }, { headers: { authorization: 'Bearer x' } });
vrai(r.code === 403 && F.effectif() === 10, 'Authorization : refus');
r = await appel('POST', { choix: 4 }, { U: { id: 'invite' } });
vrai(r.code === 403 && F.effectif() === 10, 'autre compte : refus');
q = 95; vrai(F.effectif() === 5, 'quota haut : Jacquard descend à 5 tout seul'); q = null;
vrai(F.effectif() === 10, 'quota revenu : remonte à 10');
r = await appel('POST', { choix: 'defaut' });
vrai(r.code === 200 && r.body.effectif === 8 && r.body.defaut, 'retour au défaut');

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
