// Lecture seule d'un fichier du PC pour l'outil pc_lire (01/12/2026, après Q104-Q106).
//
// Avant, pour LIRE un fichier (ou une discussion exportée en zip), un agent passait par executer_sur_pc : une commande
// PowerShell qui décompressait dans $env:TEMP, filtrait, puis supprimait le dossier temporaire. Résultat : une carte
// d'accord par essai, et des refus du garde sur la suppression. Ici : lecture directe, sans rien écrire, sans dossier
// temporaire, sans programme lancé. Un zip est lu en mémoire (membres « stockés » ou « deflate », comme les exports de
// discussions). Le chemin est contrôlé par l'exécuteur (dossiers permis par l’utilisateur, zones protégées) AVANT l'appel.
//
// Sortie bornée : 300 lignes au plus, 300 caractères par ligne, 60 000 caractères en tout ; le reste est compté, pas montré.
'use strict';
const fs = require('node:fs');
const zlib = require('node:zlib');
const path = require('node:path');

const TAILLE_MAX = 64 * 1024 * 1024;        // fichier ou zip lu
const DECOMP_MAX = 64 * 1024 * 1024;        // membre décompressé
const LIGNE_MAX = 300, TOTAL_MAX = 60000, LIGNES_MAX = 300;

// ---------- zip (répertoire central, sans dépendance) ----------
function membresZip(buf) {
  // Fin du répertoire central : signature 0x06054b50 dans les 64 Ko de la fin.
  let e = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('zip illisible (fin du répertoire introuvable)');
  const n = buf.readUInt16LE(e + 10), debut = buf.readUInt32LE(e + 16);
  const out = []; let p = debut;
  for (let k = 0; k < n; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('zip illisible (répertoire central)');
    const methode = buf.readUInt16LE(p + 10), taillec = buf.readUInt32LE(p + 20), taille = buf.readUInt32LE(p + 24);
    const ln = buf.readUInt16LE(p + 28), le = buf.readUInt16LE(p + 30), lc = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
    const drap = buf.readUInt16LE(p + 8);
    const nom = buf.slice(p + 46, p + 46 + ln).toString(drap & 0x800 ? 'utf8' : 'latin1');
    out.push({ nom, methode, taillec, taille, local, chiffre: !!(drap & 1) });
    p += 46 + ln + le + lc;
  }
  return out;
}
function extraireZip(buf, m) {
  if (m.chiffre) throw new Error('membre chiffré : illisible');
  if (m.taille > DECOMP_MAX) throw new Error('membre trop gros (plus de 64 Mo décompressé)');
  const l = m.local;
  if (buf.readUInt32LE(l) !== 0x04034b50) throw new Error('zip illisible (entête locale)');
  const d = l + 30 + buf.readUInt16LE(l + 26) + buf.readUInt16LE(l + 28);
  const brut = buf.slice(d, d + m.taillec);
  if (m.methode === 0) return brut;
  if (m.methode === 8) return zlib.inflateRawSync(brut, { maxOutputLength: DECOMP_MAX });
  throw new Error(`méthode de compression ${m.methode} non lue (seulement stockée ou deflate)`);
}

// ---------- texte ----------
function texteDe(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.slice(2).toString('utf16le');
  if (buf[0] === 0xfe && buf[1] === 0xff) { const b = Buffer.from(buf.slice(2)); b.swap16(); return b.toString('utf16le'); }
  const t = buf.toString('utf8');
  return t.charCodeAt(0) === 0xfeff ? t.slice(1) : t;
}
// UTF-16 (07/12, preuve Q253 : compilation.log d'Unreal pris pour un binaire) : un texte UTF-16 a un octet nul sur deux,
// ce qui le faisait passer pour un binaire. Reconnu par son BOM, ou sans BOM par ses octets nuls tous du même côté.
function encodageUtf16(buf) {
  if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) return buf[0] === 0xff ? 'le' : 'be';
  const n = Math.min(buf.length, 8000) & ~1; if (n < 4) return null;
  let pair = 0, impair = 0; for (let i = 0; i < n; i += 2) { if (buf[i] === 0) pair++; if (buf[i + 1] === 0) impair++; }
  const m = n / 2;
  if (impair / m > 0.4 && pair / m < 0.05) return 'le';
  if (pair / m > 0.4 && impair / m < 0.05) return 'be';
  return null;
}
function versUtf8SiUtf16(buf) {
  const e = encodageUtf16(buf); if (!e) return buf;
  let b = buf.length >= 2 && (buf[0] === 0xff || buf[0] === 0xfe) && (buf[1] === 0xfe || buf[1] === 0xff) ? buf.slice(2) : buf;
  if (e === 'be') { b = Buffer.from(b.slice(0, b.length & ~1)); b.swap16(); }
  return Buffer.from(b.slice(0, b.length & ~1).toString('utf16le'), 'utf8');
}
const binaire = buf => { const n = Math.min(buf.length, 8000); let z = 0; for (let i = 0; i < n; i++) if (buf[i] === 0) z++; return n > 0 && z / n > 0.01; };
const sansAccents = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const couper = s => s.length > LIGNE_MAX ? s.slice(0, LIGNE_MAX) + '…' : s;

/**
 * p = { chemin (déjà contrôlé), membre?, chercher?, regex?, debut?, lignes?, contexte?, max? }
 * Rend { fichier, membre?, membres?, lignes_total, resultats: [{ n, texte }], trouvees?, tronque } ou { erreur }.
 */
function lireFichier(p) {
  const chemin = p.chemin;
  let st; try { st = fs.statSync(chemin); } catch { return { erreur: 'fichier introuvable sur le PC' }; }
  if (st.isDirectory()) return { erreur: 'c’est un dossier : donne un fichier (pour lister un dossier, pc_ouvrir ou l’explorateur)' };
  if (st.size > TAILLE_MAX) return { erreur: 'fichier de plus de 64 Mo : lecture refusée (trop lourd pour le PC)' };
  let buf = fs.readFileSync(chemin), membre = null, membres = null;
  if (/\.zip$/i.test(chemin) || (buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50)) {
    let l; try { l = membresZip(buf); } catch (e) { return { erreur: e.message }; }
    membres = l.filter(m => !m.nom.endsWith('/')).map(m => ({ nom: m.nom, taille: m.taille }));
    let m = null;
    if (p.membre) m = l.find(x => x.nom === p.membre) || l.find(x => x.nom.toLowerCase().endsWith(String(p.membre).toLowerCase()));
    else { const textes = l.filter(x => /\.(txt|csv|json|md|log|xml|html?)$/i.test(x.nom)); if (textes.length === 1) m = textes[0]; }
    if (!m) return { fichier: chemin, membres: membres.slice(0, 200), info: p.membre ? `membre « ${p.membre} » absent du zip` : 'zip : choisis le membre à lire (paramètre membre)' };
    try { buf = extraireZip(buf, m); } catch (e) { return { erreur: e.message }; }
    membre = m.nom;
  }
  buf = versUtf8SiUtf16(buf);
  if (binaire(buf)) return { erreur: 'fichier binaire (image, programme, document Office…) : pc_lire ne lit que du texte. Pour le garder, pc_recuperer_fichier.' };
  const toutes = texteDe(buf).split(/\r?\n/);
  const max = Math.max(1, Math.min(Number(p.max) || 100, LIGNES_MAX));
  const resultats = []; let total = 0, trouvees = 0, tronque = false;
  const pousser = (n) => { const t = couper(toutes[n] ?? ''); if (resultats.length >= max || total + t.length > TOTAL_MAX) { tronque = true; return false; } resultats.push({ n: n + 1, texte: t }); total += t.length; return true; };
  if (p.chercher) {
    let test;
    if (p.regex) { let rx; try { rx = new RegExp(String(p.chercher), 'i'); } catch (e) { return { erreur: `expression invalide : ${e.message}` }; } test = l => rx.test(l); }
    else { const alt = String(p.chercher).split('|').map(sansAccents).map(s => s.trim()).filter(Boolean); test = l => { const x = sansAccents(l); return alt.some(a => x.includes(a)); }; }
    const ctx = Math.max(0, Math.min(Number(p.contexte) || 0, 3));
    const vues = new Set();
    const depart = p.depuis_la_fin ? Math.max(0, toutes.length - 1) : 0;
    const ordre = p.depuis_la_fin ? (i => depart - i) : (i => i);
    for (let i = 0; i < toutes.length; i++) {
      const k = ordre(i);
      if (!test(toutes[k])) continue;
      trouvees++;
      if (tronque) continue;
      for (let j = Math.max(0, k - ctx); j <= Math.min(toutes.length - 1, k + ctx); j++) { if (vues.has(j)) continue; vues.add(j); if (!pousser(j)) break; }
    }
    resultats.sort((a, b) => a.n - b.n);
  } else {
    const debut = Math.max(1, Number(p.debut) || 1) - 1, n = Math.max(1, Math.min(Number(p.lignes) || 200, LIGNES_MAX));
    for (let k = debut; k < Math.min(toutes.length, debut + n); k++) if (!pousser(k)) break;
    if (debut + n < toutes.length) tronque = true;
  }
  return { fichier: chemin, ...(membre ? { membre } : {}), lignes_total: toutes.length, resultats, ...(p.chercher ? { trouvees } : {}), tronque };
}

module.exports = { lireFichier, membresZip, extraireZip, encodageUtf16 };
