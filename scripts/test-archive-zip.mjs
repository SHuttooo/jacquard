// Archive .zip vue comme un dossier (04/12/2026, server/archive-zip.mjs) : liste par le répertoire central, dossiers
// implicites, noms UTF-8 et anciens noms, entrée lue seule (stockée ou deflate), bombe de décompression refusée, « ../ »
// sans effet, réponses HTTP (?zip=liste, ?entree=…, téléchargement, Office par copie temporaire) ; largeur de l'aperçu
// du module Fichiers (web/fichiers.js : bornerLargeur). Pur, sans réseau.
import { writeFileSync, mkdtempSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { deflateRawSync, crc32 } from 'node:zlib';
import { listerZip, lireEntreeZip, servirZip, MAX_ENTREE } from '../server/archive-zip.mjs';
import { ecrireZip } from '../server/bureautique-zip.mjs';
import { bornerLargeur } from '../web/fichiers.js';

let ok = 0, ko = 0;
const t = (nom, v, info = '') => { if (v) { ok++; console.log('  ok  ', nom); } else { ko++; console.log('  ÉCHEC', nom, info); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-zip-'));

// Zip écrit à la main : contrôle des drapeaux (UTF-8 ou non), de la méthode, et des entrées « dossier/ ».
function zipMain(entrees) {
  const loc = [], cen = []; let pos = 0;
  for (const e of entrees) {
    const nom = e.latin1 ? Buffer.from(e.nom, 'latin1') : Buffer.from(e.nom, 'utf8');
    const d = Buffer.isBuffer(e.donnees) ? e.donnees : Buffer.from(e.donnees || '');
    const methode = e.stocke ? 0 : 8, comp = methode ? deflateRawSync(d) : d;
    const tailleD = e.mentirTaille ?? d.length;
    const flags = (e.latin1 ? 0 : 0x800) | (e.chiffre ? 1 : 0);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(flags, 6); h.writeUInt16LE(methode, 8);
    h.writeUInt16LE(0x6000, 10); h.writeUInt16LE(0x5984, 12); h.writeUInt32LE(crc32(d) >>> 0, 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(tailleD, 22); h.writeUInt16LE(nom.length, 26);
    loc.push(h, nom, comp);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(flags, 8); c.writeUInt16LE(methode, 10);
    c.writeUInt16LE(0x6000, 12); c.writeUInt16LE(0x5984, 14); c.writeUInt32LE(crc32(d) >>> 0, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(tailleD, 24); c.writeUInt16LE(nom.length, 28); c.writeUInt32LE(pos, 42);
    cen.push(c, nom);
    pos += 30 + nom.length + comp.length;
  }
  const rep = Buffer.concat(cen);
  const fin = Buffer.alloc(22); fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(entrees.length, 8); fin.writeUInt16LE(entrees.length, 10); fin.writeUInt32LE(rep.length, 12); fin.writeUInt32LE(pos, 16);
  return Buffer.concat([...loc, rep, fin]);
}

try {
  console.log('Liste');
  const tp = join(dir, 'TP3_M2_NOM.zip');
  writeFileSync(tp, ecrireZip([
    { nom: 'TP3/rapport.pdf', donnees: Buffer.from('%PDF-1.4 faux') },
    { nom: 'TP3/tp3.py', donnees: 'import numpy as np\nprint(1)\n' },
    { nom: 'TP3/figures/fig1.png', donnees: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
    { nom: 'TP3/résultats.json', donnees: '{"a":1}' },
  ]));
  const L = listerZip(tp);
  const chemins = L.entrees.map(e => e.chemin);
  t('4 fichiers comptés', L.total === 4, JSON.stringify(L));
  t('dossiers implicites ajoutés (TP3, TP3/figures)', chemins.includes('TP3') && chemins.includes('TP3/figures') && L.entrees.find(e => e.chemin === 'TP3').dossier);
  t('nom accentué lu en UTF-8', chemins.includes('TP3/résultats.json'));
  t('taille décompressée de chaque fichier', L.entrees.find(e => e.chemin === 'TP3/tp3.py').taille === 28);
  t('taille totale', L.taille === 13 + 28 + 4 + 7, String(L.taille));

  const vieux = join(dir, 'vieux.zip');
  writeFileSync(vieux, zipMain([{ nom: 'Dossier/', donnees: '' }, { nom: 'Dossier/caf\xe9.txt', donnees: 'x', latin1: true, stocke: true }, { nom: '../../etc/passwd', donnees: 'non' }]));
  const V = listerZip(vieux);
  t('entrée « dossier/ » vue comme dossier', V.entrees.some(e => e.chemin === 'Dossier' && e.dossier));
  t('ancien nom (sans drapeau UTF-8) lu', V.entrees.some(e => e.chemin === 'Dossier/café.txt'), JSON.stringify(V.entrees));
  t('« ../ » écarté de la liste', !V.entrees.some(e => e.chemin.includes('..')));
  t('date MS-DOS lue', /^20\d\d-/.test(V.entrees.find(e => e.chemin === 'Dossier/café.txt')?.modifie || ''));

  console.log('Entrées');
  t('fichier deflate lu', lireEntreeZip(tp, 'TP3/tp3.py').toString() === 'import numpy as np\nprint(1)\n');
  t('fichier stocké lu', lireEntreeZip(vieux, 'Dossier/café.txt').toString() === 'x');
  const erreur = f => { try { f(); return null; } catch (e) { return e; } };
  t('entrée absente : 404', erreur(() => lireEntreeZip(tp, 'TP3/absent.txt'))?.status === 404);
  t('pas un zip : 422 lisible', erreur(() => { const f = join(dir, 'faux.zip'); writeFileSync(f, 'pas une archive du tout, juste du texte'); listerZip(f); })?.status === 422);
  const bombe = join(dir, 'bombe.zip');
  writeFileSync(bombe, zipMain([{ nom: 'gros.bin', donnees: Buffer.alloc(MAX_ENTREE + 1024), mentirTaille: 10 }]));
  const eb = erreur(() => lireEntreeZip(bombe, 'gros.bin'));
  t('bombe de décompression refusée (taille annoncée fausse)', eb?.status === 422 && /trop gros/.test(eb.message), eb?.message);
  const chiffre = join(dir, 'chiffre.zip');
  writeFileSync(chiffre, zipMain([{ nom: 'secret.txt', donnees: 'x', chiffre: true }]));
  t('fichier protégé par mot de passe : message clair', /mot de passe/.test(erreur(() => lireEntreeZip(chiffre, 'secret.txt'))?.message || ''));

  console.log('HTTP');
  const appel = async (fichier, params, o = {}) => {
    const q = k => params[k] ?? null;
    const r = { status: 0, headers: {}, corps: null, writeHead(s, h) { this.status = s; this.headers = h || {}; }, end(b) { this.corps = b; } };
    const json = (res, s, j) => { res.status = s; res.corps = j; };
    const fait = await servirZip({ method: 'GET' }, r, fichier, q, { json, cacheDir: join(dir, 'cache'), apercuBureautique: async f => ({ type: 'document', lu: f }), pagePdf: () => Buffer.from('png'), ...o });
    return { fait, ...r };
  };
  const pasZip = await appel(join(dir, 'a.pdf'), { zip: 'liste' });
  t('autre chose qu’un .zip : pas pour lui', pasZip.fait === false);
  const sans = await appel(tp, {});
  t('archive sans paramètre : servie normalement (pas pour lui)', sans.fait === false);
  const l = await appel(tp, { zip: 'liste' });
  t('?zip=liste rend la liste', l.status === 200 && l.corps.total === 4);
  const e = await appel(tp, { entree: 'TP3/tp3.py' });
  t('?entree= rend le fichier en texte', e.status === 200 && /^text\/plain/.test(e.headers['content-type']) && e.corps.toString().startsWith('import'));
  t('… en ligne, cadre isolé (sandbox)', /inline/.test(e.headers['content-disposition']) && /sandbox/.test(e.headers['content-security-policy']));
  const img = await appel(tp, { entree: 'TP3/figures/fig1.png' });
  t('image servie comme image', img.headers['content-type'] === 'image/png');
  const dl = await appel(tp, { entree: 'TP3/tp3.py', telecharger: '1' });
  t('&telecharger=1 : pièce jointe', dl.headers['content-type'] === 'application/octet-stream' && /attachment/.test(dl.headers['content-disposition']));
  const absent = await appel(tp, { entree: 'TP3/rien' });
  t('entrée absente : 404 JSON', absent.status === 404 && absent.corps.error);
  const off = await appel(tp, { entree: 'TP3/rapport.pdf', office: '1' });
  t('aperçu Office/PDF : copie temporaire dans le cache, jamais à côté de l’archive', off.status === 200 && off.corps.lu.startsWith(join(dir, 'cache')) && existsSync(off.corps.lu));
  t('rien d’écrit à côté de l’archive', readdirSync(dir).every(f => /\.zip$/.test(f) || f === 'cache'), readdirSync(dir).join(','));

  console.log('Largeur de l’aperçu (module Fichiers)');
  t('trop étroit → 280 px au moins', bornerLargeur(100, 1600) === 280);
  t('trop large → laisse 480 px à la liste et aux emplacements', bornerLargeur(1500, 1600) === 1120);
  t('valeur normale gardée', bornerLargeur(640, 1600) === 640);
} finally { rmSync(dir, { recursive: true, force: true }); }

console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
