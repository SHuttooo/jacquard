// Retour d'une porte qui refuse un lot (10/12, server/retour-porte.mjs) : la sortie EXACTE revient dans la fiche et au fil du
// chantier, qui est relancé ; un dépôt JSON d'une porte hors serveur (intégration groupée) est traité une fois.
// Sans le correctif : le recalage ne transmet que le nom du test, aucun fil n'est relancé, aucun dépôt n'est lu.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRecalageFile } from '../server/recalage-file.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let ok = 0, ko = 0;
const verifie = (c, m) => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m); } };
const SORTIE = 'AssertionError [ERR_ASSERTION]: attendu 3 lots, reçu 2\n    at scripts/test-ui-panneau.mjs:41:3';

// 1. Recalage : tests rouges → aRefaire reçoit la sortie exacte (pas seulement le nom du test).
{
  const lot = { id: 7, titre: 'Panneau', branche: 'chantier/abc', fil: 'fil-abc', fiche: 'aaaaaaaaaaaa', etat: 'en_attente' };
  const recus = [];
  const fileNext = { verrou: () => null, voir: () => ({ lots: [lot] }), changerEtat: () => ({ ok: true }) };
  const r = createRecalageFile({ fileNext, root: '.', base: 'master', recaler: async () => ({ etat: 'recale', avant: '1111111', apres: '2222222', nettoyer: async () => {} }),
    relancerTests: async () => ({ ok: false, resultats: [{ test: 'scripts/test-ui-panneau.mjs', ok: false, fin: SORTIE }] }),
    aRefaire: (l, raison, o) => recus.push({ l, raison, o }) });
  await r.passe();
  verifie(recus.length === 1, 'recalage rouge : lot à refaire');
  verifie(String(recus[0]?.o?.sortie || '').includes('attendu 3 lots, reçu 2'), 'recalage rouge : la sortie exacte du test est transmise');
}

// 2. signaler : fiche (constat avec la sortie exacte) + fil du chantier relancé, une seule fois par refus.
let createRetourPorte = null;
try { ({ createRetourPorte } = await import('../server/retour-porte.mjs')); } catch { }
verifie(typeof createRetourPorte === 'function', 'module retour-porte présent');
const base = mkdtempSync(join(tmpdir(), 'jacquard-eg-porte-'));
try {
  if (createRetourPorte) {
    const fiches = join(base, 'evolution'); mkdirSync(fiches);
    writeFileSync(join(fiches, 'aaaaaaaaaaaa.json'), JSON.stringify({ id: 'aaaaaaaaaaaa', statut: 'fait', constats: [] }));
    const prevenus = [], suivis = [];
    const lot = { id: 7, titre: 'Panneau', branche: 'chantier/abc', fil: 'fil-abc', fiche: 'aaaaaaaaaaaa' };
    const depots = join(base, 'depots');
    const rp = createRetourPorte({ dossier: () => depots, dossierFiches: () => fiches, prevenir: (fil, texte) => { prevenus.push({ fil, texte }); return true; },
      suivreFiche: (id, o) => suivis.push({ id, o }), trouverLot: ({ id, branche }) => (id === 7 || branche === 'chantier/abc' ? lot : null) });
    const r1 = rp.signaler({ lot, porte: 'intégration groupée', raison: 'banc rouge', sortie: SORTIE });
    verifie(r1.fil === true && prevenus[0]?.fil === 'fil-abc', 'le fil du chantier est relancé');
    verifie(prevenus[0]?.texte.includes('attendu 3 lots, reçu 2') && /livrer_chantier/.test(prevenus[0]?.texte), 'le fil reçoit la sortie exacte et la consigne de relivrer');
    const f = JSON.parse(readFileSync(join(fiches, 'aaaaaaaaaaaa.json'), 'utf8'));
    verifie(suivis[0]?.o?.statut === 'nouveau' && (f.constats || []).some(c => c.includes('attendu 3 lots, reçu 2')), 'fiche rouverte avec la sortie exacte en constat');
    rp.signaler({ lot, porte: 'intégration groupée', raison: 'banc rouge', sortie: SORTIE });
    verifie(prevenus.length === 1, 'un même refus n’est signalé qu’une fois');

    // 3. Dépôt d'une porte hors serveur.
    mkdirSync(depots);
    writeFileSync(join(depots, '001.json'), JSON.stringify({ branche: 'chantier/abc', porte: 'intégration groupée', raison: 'garde rouge', sortie: 'test-garde : 2 échecs' }));
    const p = rp.passer();
    verifie(p[0]?.ok && prevenus.length === 2 && prevenus[1].texte.includes('test-garde : 2 échecs'), 'dépôt JSON traité : fil relancé avec la sortie');
    verifie(!existsSync(join(depots, '001.json')) && readdirSync(join(depots, 'traites')).includes('001.json'), 'dépôt rangé, pas relu');
    verifie(rp.passer().length === 0, 'second passage : rien de neuf');
  }
} finally { try { rmSync(base, { recursive: true, force: true }); } catch {} }

// 3 bis. Sortie nettoyée (10/12) : bornée, secrets masqués, jetons et chemins privés retirés, dans le fil et la fiche.
if (createRetourPorte) {
  const base2 = mkdtempSync(join(tmpdir(), 'jacquard-eg-porte2-'));
  try {
    const fiches = join(base2, 'evolution'); mkdirSync(fiches); writeFileSync(join(fiches, 'bbbbbbbbbbbb.json'), JSON.stringify({ id: 'bbbbbbbbbbbb', constats: [] }));
    const recu = [];
    const rp = createRetourPorte({ dossierFiches: () => fiches, prevenir: (fil, texte) => { recu.push(texte); return true; } });
    const sale = 'x'.repeat(9000) + '\nclé sk\u002dant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef0123\nJACQUARD_TOKEN=4f1d2c3b4a5968778899aabbccddeeff\nlu /mnt/nas/Suivi/_prive/sante.md et /app/data/archive/Brut/conv.jsonl\nfin du test';
    rp.signaler({ lot: { id: 9, branche: 'chantier/b', fil: 'f', fiche: 'bbbbbbbbbbbb' }, porte: 'banc', raison: 'rouge Bearer abcdefghijklmnopqrstuvwxyz', sortie: sale });
    const fiche = readFileSync(join(fiches, 'bbbbbbbbbbbb.json'), 'utf8');
    for (const [nom, t] of [['fil', recu[0] || ''], ['fiche', fiche]]) {
      verifie(!t.includes('sk\u002dant-api03') && !t.includes('4f1d2c3b4a59') && !t.includes('abcdefghijklmnopqrstuvwxyz'), `${nom} : secrets et jetons masqués`);
      verifie(!t.includes('_prive') && !t.includes('Brut/') && t.includes('[chemin privé]'), `${nom} : chemins privés retirés`);
      verifie(t.includes('fin du test') && t.length < 6000, `${nom} : sortie bornée, fin gardée`);
    }
  } finally { try { rmSync(base2, { recursive: true, force: true }); } catch {} }
}

// 3 ter. Lot refusé avant d'entrer dans la file next (10/12) : fil retrouvé par sa branche chantier/<id>.
if (createRetourPorte) {
  const { lotHorsFile } = await import('../server/retour-porte.mjs');
  const base3 = mkdtempSync(join(tmpdir(), 'jacquard-eg-porte3-'));
  try {
    const fils = { '36b96927-aaaa-bbbb-cccc-dddddddddddd': { id: '36b96927-aaaa-bbbb-cccc-dddddddddddd', title: 'Ponts MCP locaux' } };
    const resoudre = id => { const t = Object.values(fils).find(f => f.id.startsWith(id)); return t ? { thread: t } : null; };
    const l = lotHorsFile({ branche: 'chantier/36b96927', resoudre });
    verifie(l?.fil === '36b96927-aaaa-bbbb-cccc-dddddddddddd' && l.branche === 'chantier/36b96927' && l.fiche === null, 'lot hors file : fil retrouvé par sa branche');
    verifie(lotHorsFile({ branche: 'master', resoudre }) === null && lotHorsFile({ branche: 'chantier/zzzzzzzz', resoudre }) === null && lotHorsFile({ branche: 'chantier/36b9', resoudre }) === null, 'lot hors file : autre branche, fil inconnu ou id trop court → rien');
    const depots = join(base3, 'depots'); mkdirSync(depots);
    const prevenus = [];
    const rp = createRetourPorte({ dossier: () => depots, resoudreFil: resoudre, prevenir: (fil, texte) => { prevenus.push({ fil, texte }); return true; }, trouverLot: () => null });
    writeFileSync(join(depots, 'hors-file.json'), JSON.stringify({ branche: 'chantier/36b96927', porte: 'porte des lots', raison: 'conflit de fusion', sortie: 'CONFLICT (content): server/runner.mjs' }));
    const p = rp.passer();
    verifie(p[0]?.ok && prevenus[0]?.fil === '36b96927-aaaa-bbbb-cccc-dddddddddddd' && prevenus[0].texte.includes('server/runner.mjs'), 'dépôt d\'un lot hors file : fil du chantier prévenu avec la sortie');
  } finally { try { rmSync(base3, { recursive: true, force: true }); } catch {} }
}

// 4. Branchement dans le serveur : recalage → retourPorte.signaler avec la sortie, dépôts lus périodiquement.
{
  const s = readFileSync(join(ROOT, 'server', 'index.mjs'), 'utf8');
  verifie(/aRefaire: \(l, raison, \{ sortie[^)]*\) =>[\s\S]{0,300}retourPorte\.signaler\(\{ lot: l,[^}]*sortie/.test(s), 'index : le recalage passe la sortie à retourPorte.signaler');
  verifie(/setInterval\(\(\) => \{ try \{ retourPorte\.passer\(\)/.test(s), 'index : dépôts de porte lus chaque minute');
  verifie(/createRetourPorte\(\{ resoudreFil: id => resoudreFil\(db, id\)/.test(s), 'index : lot hors file résolu par resoudreFil (branche chantier/<id>)');
  verifie(/dossier: \(\) => join\(ROOT, 'data', 'deploiements', 'retours-porte'\)/.test(s), 'index : dépôts dans data/deploiements (intouchable par les agents)');
  verifie(readFileSync(join(ROOT, 'config', 'protege.yaml'), 'utf8').includes("'/data/deploiements(/|$)'"), 'protege.yaml : data/deploiements reste intouchable');
}
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
