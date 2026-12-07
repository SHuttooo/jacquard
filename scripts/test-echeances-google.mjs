// #107 (lot G, 30/11) : l'échéance des jetons Google (client en mode Test, 7 jours) est visible hors de la page
// Connecteurs : une entrée « En attente de toi » (geste, pas un accord) et une notification, UNE seule fois par jeton,
// même si l’utilisateur l'efface ; un nouveau jeton (reconnexion) repart à zéro. Base jetable, sans serveur.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { createAttente } from '../server/attente.mjs';
import { echeanceJeton } from '../server/gmail.mjs';
import { entreesEcheances, deposerEcheances } from '../server/echeances-google.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };

const dir = mkdtempSync(join(tmpdir(), 'jacquard-echeances-'));
const db = openDb(join(dir, 'jacquard.db'));
db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
  priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte',
  cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT, vivante INTEGER NOT NULL DEFAULT 1, par_appareil TEXT)`);
const notifs = [];
const runner = { emit: () => {}, logActivity: () => {}, running: new Set(), enqueue: () => {}, runTurn: async () => {} };
const attente = createAttente({ db, runner, notifier: (qui, n) => notifs.push(n), auto: () => false });

const H = 36e5, T0 = Date.parse('2026-11-24T09:00:00Z');
const compte = (connecte_le, maintenant) => { const t = { refresh_token: 'x', connecte_le }; const ech = echeanceJeton(t, { maintenant }); return { compte: 'pro', adresse: 'm@example.org', connecte: true, connecte_le, expire: !!ech?.depasse, ...(ech ? { echeance: ech } : {}) }; };
const ouvertes = () => db.raw.prepare(`SELECT * FROM demandes WHERE statut = 'ouverte'`).all();
const passe = (maintenant, c1 = new Date(T0).toISOString()) => deposerEcheances([compte(c1, maintenant)], { deposer: s => attente.deposer(s) });

// Module : rien avant l'alerte, une alerte 24 h avant, « expirée » après.
check('J+5 : aucune entrée', entreesEcheances([compte(new Date(T0).toISOString(), T0 + 5 * 24 * H)]).length === 0);
const e = entreesEcheances([compte(new Date(T0).toISOString(), T0 + (7 * 24 - 20) * H)]);
check('J+6 h04 : une entrée « Reconnecter … avant <jour, heure> », clé liée au jeton', e.length === 1 && e[0].sorte === 'alerte' && /^Reconnecter le compte Google « pro » avant .+\d{2}:\d{2}$/.test(e[0].titre) && e[0].cle === `google-echeance:pro:${new Date(T0).toISOString()}`, JSON.stringify(e));
check('Compte non connecté ou client publié (pas d’échéance) : rien', entreesEcheances([{ compte: 'perso', connecte: false }, { compte: 'pro', connecte: true }]).length === 0);

// Dépôt réel dans « En attente de toi ».
check('Alerte déposée une fois', passe(T0 + (7 * 24 - 20) * H) === 1);
const q = ouvertes()[0];
check('Entrée : geste (pas un accord), dans « En attente de toi », lien vers la messagerie', q && q.type === 'geste' && JSON.parse(q.detail).attente === 1 && JSON.parse(q.detail).lien === '#/messagerie' && q.owner === 'proprio', JSON.stringify(q));
check('Une notification', notifs.length === 1 && /Reconnecter le compte Google « pro »/.test(notifs[0].corps), JSON.stringify(notifs));
for (let h = 1; h <= 5; h++) passe(T0 + (7 * 24 - 20 + h) * H);
check('Contrôles horaires suivants : pas de doublon, pas de nouvelle notification', ouvertes().length === 1 && notifs.length === 1, JSON.stringify({ n: ouvertes().length, notifs: notifs.length }));
attente.ecarter(q.id);
check('L’utilisateur efface l’entrée', ouvertes().length === 0);
passe(T0 + (7 * 24 - 10) * H); passe(T0 + (7 * 24 - 9) * H);
check('Effacée : elle ne revient pas (une seule fois par jeton), aucune notification de plus', ouvertes().length === 0 && notifs.length === 1, JSON.stringify({ n: ouvertes().length, notifs: notifs.length }));

// Échéance passée : « autorisation expirée », une fois.
check('Échéance passée : entrée « autorisation expirée » déposée', passe(T0 + (7 * 24 + 2) * H) === 1 && ouvertes().some(d => d.titre === 'Reconnecter le compte Google « pro » (autorisation expirée)'));
check('… notifiée une fois', notifs.length === 2);
attente.ecarter(ouvertes()[0].id);
passe(T0 + (7 * 24 + 3) * H); passe(T0 + (8 * 24) * H);
check('« Expirée » effacée : ne revient pas toutes les heures', ouvertes().length === 0 && notifs.length === 2, JSON.stringify({ n: ouvertes().length, notifs: notifs.length }));

// Nouveau jeton (reconnexion) : nouvelle échéance, nouvelle alerte le moment venu.
const T1 = T0 + 8 * 24 * H, c2 = new Date(T1).toISOString();
check('Reconnexion : rien tout de suite', passe(T1 + H, c2) === 0);
check('Nouveau jeton à J+6 : nouvelle alerte et nouvelle notification', passe(T1 + (7 * 24 - 12) * H, c2) === 1 && notifs.length === 3, JSON.stringify({ notifs: notifs.length }));

// Branchement dans le serveur.
const idx = readFileSync(join(ROOT, 'server', 'index.mjs'), 'utf8');
check('server/index.mjs : contrôle horaire par deposerEcheances (clé par jeton)', /deposerEcheances\(et\.comptes, \{ deposer: s => attente\.deposer\(s\), titreExpire: TITRES_GOOGLE\.expire \}\)/.test(idx) && /setInterval\(verifierEcheancesGoogle, 3600e3\)/.test(idx));

db.raw.close?.(); rmSync(dir, { recursive: true, force: true });
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
