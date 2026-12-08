// pc_lire (01/12, après Q104-Q106) : lecture seule d'un fichier du PC, texte ou membre de zip, sans dossier temporaire,
// seulement dans les dossiers permis par l’utilisateur (NAS simulé par un fetch de test, comme test-pc-outils.mjs).
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, rmSync, readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { creerExecuteur } = require('../electron/executeur-pc.cjs');
const { lireFichier } = require('../electron/lecture-pc.cjs');

let ok = 0, ko = 0;
const vrai = (c, m, i = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, i); } };
const base = mkdtempSync(join(tmpdir(), 'jacquard-pclire-'));
const projets = join(base, 'Projets'), dehors = join(base, 'Ailleurs'), tmpPC = join(base, 'TempPC');
for (const d of [projets, dehors, tmpPC]) mkdirSync(d, { recursive: true });
writeFileSync(join(base, 'jeton'), 'j');

// Discussion d'essai (inventée) : dates au format des exports, accents, une ligne longue.
const lignes = ['01/09/2026 10:00 - A: bonjour', '12/10/2026 18:30 - B: j’adore ce parfum', '13/10/2026 09:00 - A: rien', '02/11/2026 20:00 - B: un CADEAU pour Noël ?', '05/12/2026 08:00 - A: ' + 'x'.repeat(500)];
writeFileSync(join(projets, 'discussion.txt'), '﻿' + lignes.join('\r\n'));
writeFileSync(join(dehors, 'secret.txt'), 'non');
writeFileSync(join(projets, 'image.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 1, 2, 0, 0]));
// Zip fait à la main (deflate), comme un export de discussion : un .txt et une image.
function zip(entrees) {
  const locaux = [], central = []; let off = 0;
  for (const [nom, donnees, stocke] of entrees) {
    const n = Buffer.from(nom, 'utf8'), c = stocke ? donnees : deflateRawSync(donnees);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(0x800, 6); l.writeUInt16LE(stocke ? 0 : 8, 8); l.writeUInt32LE(c.length, 18); l.writeUInt32LE(donnees.length, 22); l.writeUInt16LE(n.length, 26);
    const ce = Buffer.alloc(46); ce.writeUInt32LE(0x02014b50, 0); ce.writeUInt16LE(20, 6); ce.writeUInt16LE(0x800, 8); ce.writeUInt16LE(stocke ? 0 : 8, 10); ce.writeUInt32LE(c.length, 20); ce.writeUInt32LE(donnees.length, 24); ce.writeUInt16LE(n.length, 28); ce.writeUInt32LE(off, 42);
    locaux.push(l, n, c); central.push(ce, n); off += 30 + n.length + c.length;
  }
  const cd = Buffer.concat(central), fin = Buffer.alloc(22); fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(entrees.length, 8); fin.writeUInt16LE(entrees.length, 10); fin.writeUInt32LE(cd.length, 12); fin.writeUInt32LE(off, 16);
  return Buffer.concat([...locaux, cd, fin]);
}
writeFileSync(join(projets, 'export discussion.zip'), zip([['Discussion avec B.txt', Buffer.from(lignes.join('\n'))], ['IMG-0001.jpg', Buffer.from([1, 2, 3]), true]]));
writeFileSync(join(projets, 'deux.zip'), zip([['a.txt', Buffer.from('a')], ['b.txt', Buffer.from('b')]]));

// ---------- 1. Le lecteur seul ----------
let r = lireFichier({ chemin: join(projets, 'discussion.txt'), chercher: 'cadeau|parfum' });
vrai(r.trouvees === 2 && r.resultats.map(x => x.n).join() === '2,4', 'chercher : mots séparés par |, sans casse ni accents, numéros de ligne', JSON.stringify(r));
r = lireFichier({ chemin: join(projets, 'discussion.txt'), chercher: '^(\\d\\d)/(10|11)/2026', regex: true });
vrai(r.trouvees === 3, 'chercher : expression (dates d’octobre-novembre)', JSON.stringify(r));
r = lireFichier({ chemin: join(projets, 'discussion.txt'), debut: 5, lignes: 1 });
vrai(r.resultats.length === 1 && r.resultats[0].texte.length <= 301 && r.resultats[0].texte.endsWith('…'), 'ligne longue coupée à 300 caractères');
r = lireFichier({ chemin: join(projets, 'discussion.txt'), chercher: 'a:', depuis_la_fin: true, max: 1 });
vrai(r.resultats.length === 1 && r.resultats[0].n === 5 && r.tronque, 'depuis_la_fin + max : la plus récente d’abord', JSON.stringify(r).slice(0, 200));
r = lireFichier({ chemin: join(projets, 'export discussion.zip'), chercher: 'cadeau' });
vrai(r.membre === 'Discussion avec B.txt' && r.trouvees === 1, 'zip : le seul .txt est lu en mémoire (deflate)', JSON.stringify(r));
r = lireFichier({ chemin: join(projets, 'deux.zip') });
vrai(!r.resultats && r.membres?.length === 2 && /membre/.test(r.info), 'zip à plusieurs textes : la liste des membres, rien lu', JSON.stringify(r));
r = lireFichier({ chemin: join(projets, 'deux.zip'), membre: 'b.txt' });
vrai(r.resultats?.[0]?.texte === 'b', 'zip : membre choisi');
r = lireFichier({ chemin: join(projets, 'image.png') });
vrai(/binaire/.test(r.erreur || ''), 'fichier binaire : refusé (texte seulement)');
r = lireFichier({ chemin: join(projets, 'discussion.txt'), chercher: '(', regex: true });
vrai(/expression invalide/.test(r.erreur || ''), 'expression invalide : erreur claire');

// ---------- 2. Par l'exécuteur du PC (dossiers permis, rien d'écrit) ----------
async function lancer(job) {
  const res = { fin: null, fichiers: 0 };
  let donne = false;
  const reponse = (obj, ok2 = true) => ({ ok: ok2, status: ok2 ? 200 : 404, json: async () => obj });
  const fetchTest = async (url, opt = {}) => {
    const u = new URL(url);
    if (u.pathname === '/api/pc/travail' && (opt.method || 'GET') === 'GET') { if (donne) { await new Promise(x => setTimeout(x, 50)); return reponse({}); } donne = true; return reponse({ id: 9, mode: 'executer', origine: 'pc_outil', action: 'pcoutil', acces: { preset: 'projets', dossiers: [] }, ...job }); }
    if (u.pathname.startsWith('/api/pc/travail/9/')) { res.fichiers++; return reponse({ ok: true }); }
    if (u.pathname === '/api/pc/travail/9') { res.fin = JSON.parse(opt.body); return reponse({}); }
    return reponse({}, false);
  };
  const ex = creerExecuteur({ origin: 'http://nas.test', jetonFichier: join(base, 'jeton'), racine: projets, root: base, node: process.execPath, journal: join(base, 'j.jsonl'), plateforme: process.platform === 'win32' ? 'win32' : 'linux', fetch: fetchTest });
  vrai(ex.capacites.includes('lecture'), 'capacité « lecture » annoncée au NAS');
  ex.demarrer();
  for (let i = 0; i < 100 && !res.fin; i++) await new Promise(x => setTimeout(x, 50));
  ex.arreter();
  let s = {}; try { s = JSON.parse(res.fin?.sortie || '{}'); } catch {}
  return { ...res, s, code: res.fin?.code };
}
// UTF-16 (07/12, Q253 : compilation.log d'Unreal pris pour un binaire), avec BOM, sans BOM, et big-endian.
{
  const log = 'LogInit: Build lancé\r\nOroMatiereG.h(12): error C2065: identificateur non déclaré\r\nFin\r\n';
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(log, 'utf16le')]);
  const sansBom = Buffer.from(log, 'utf16le');
  const be = Buffer.from(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(log, 'utf16le')])); be.swap16();
  for (const [nom, buf] of [['UTF-16 LE avec BOM', le], ['UTF-16 LE sans BOM', sansBom], ['UTF-16 BE avec BOM', be]]) {
    const f = join(projets, `compilation-${nom.replace(/\W+/g, '-')}.log`); writeFileSync(f, buf);
    const r = lireFichier({ chemin: f, chercher: 'error' });
    vrai(!r.erreur && r.trouvees === 1 && /C2065/.test(r.resultats?.[0]?.texte || ''), `pc_lire : log ${nom} lu comme du texte`, JSON.stringify(r).slice(0, 200));
    rmSync(f);
  }
  const bin = join(projets, 'vrai.bin'); writeFileSync(bin, Buffer.from([0, 1, 2, 0, 0, 7, 0, 0, 255, 0, 3, 0, 0, 0, 9, 0x10, 0, 0, 4, 0]));
  vrai(/binaire/.test(lireFichier({ chemin: bin }).erreur || ''), 'pc_lire : un vrai binaire reste refusé');
  rmSync(bin);
}
const avant = readdirSync(projets).join('|');
try {
  r = await lancer({ outil: 'lire', params: { chemin: join(projets, 'export discussion.zip'), chercher: 'parfum|cadeau' } });
  vrai(r.code === 0 && r.s.trouvees === 2 && r.fichiers === 0, 'pc_lire d’un zip dans Projets : lu, rien envoyé en fichier', JSON.stringify(r.s));
  r = await lancer({ outil: 'lire', params: { chemin: join(dehors, 'secret.txt') } });
  vrai(r.code === 1 && /non permis/.test(r.s.erreur || '') && !r.s.resultats, 'pc_lire hors des dossiers permis : refusé sur le PC', JSON.stringify(r.s));
  r = await lancer({ outil: 'lire', params: { chemin: join(projets, 'discussion.txt') }, acces: { preset: 'aucun' } });
  vrai(r.code === 1 && /coupé/.test(r.s.erreur || ''), 'accès au PC « Aucun » : pc_lire refusé', JSON.stringify(r.s));
  vrai(readdirSync(projets).join('|') === avant, 'aucun fichier créé dans les dossiers du PC');
  const j = readFileSync(join(base, 'j.jsonl'), 'utf8');
  vrai(/"etape":"pc_lire"/.test(j) && !/parfum|CADEAU|bonjour/.test(j.replace(/"chercher":"[^"]*"/g, '')), 'journal du PC : la lecture est notée, jamais le contenu lu');
} finally { rmSync(base, { recursive: true, force: true }); }
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
