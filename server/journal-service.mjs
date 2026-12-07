// Journal infalsifiable de Jacquard : service à part (conteneur jacquard-journal, autre utilisateur, système en lecture seule).
// Seul ce processus écrit dans son volume, qui n'est monté nulle part ailleurs (ni dans jacquard, ni dans le bac à sable).
//
// API (en-tête x-journal-jeton) :
//   POST /ajouter   jeton d'ajout. Corps : un objet { source, type, fil, projet, outil, entree, resultat, decision, donnees }
//                   ou { lignes: [ … ] } (au plus 200). source et type obligatoires. Ajout seul : aucune route ne modifie ni ne
//                   supprime. Le service horodate, numérote et enchaîne lui-même ; seq, at, hash et hash_precedent envoyés par
//                   le client sont ignorés (l'heure du client est gardée à part, dans « at_client »).
//   GET /verifier   jeton d'ajout ou de lecture. Recalcule toute la chaîne (et les ancres) et dit où elle casse.
//   GET /lire       jeton de lecture seulement (interface) : ?depuis=<seq>&limite=<n>.
//   GET /sante      sans jeton : { ok } (rien sur le contenu).
//
// Une ligne : { seq, at, source, type, fil, projet, outil, entree, resultat, decision, donnees, at_client, hash_precedent, hash }
// hash = sha256 du JSON de la ligne sans « hash » (hash_precedent compris). Un fichier par jour (heure de Paris) :
// AAAA-MM-JJ.jsonl ; la chaîne continue d'un jour à l'autre. Ancres (dernier seq et hash) dans ancres.jsonl au démarrage,
// toutes les heures et au changement de jour : deploy/nas/journal-ancre.sh en garde une copie hors des montages de Jacquard.
import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { openSync, writeSync, fsyncSync, closeSync, readFileSync, readdirSync, existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';

const DIR = process.env.JOURNAL_DIR || '/journal';
const PORT = Number(process.env.JOURNAL_PORT || 7791);
const lireSecret = (fichier, variable) => {
  try { if (fichier && existsSync(fichier)) return readFileSync(fichier, 'utf8').trim(); } catch {}
  return String(process.env[variable] || '').trim();
};
const JETON = lireSecret(process.env.JOURNAL_JETON_FICHIER || '/run/secrets/journal_jeton', 'JOURNAL_JETON');
const JETON_LECTURE = lireSecret(process.env.JOURNAL_JETON_LECTURE_FICHIER || '/run/secrets/journal_jeton_lecture', 'JOURNAL_JETON_LECTURE');
if (JETON.length < 16) { console.error('journal : jeton d\'ajout absent ou trop court (16 caractères au moins)'); process.exit(1); }
if (JETON_LECTURE && JETON_LECTURE === JETON) { console.error('journal : le jeton de lecture doit être différent du jeton d\'ajout'); process.exit(1); }

const MAX_CHAMP = 4096, MAX_COURT = 300, MAX_DONNEES = 8192, MAX_CORPS = 1024 * 1024, MAX_LOT = 200;
const ANCRES = join(DIR, 'ancres.jsonl');
const sha = s => createHash('sha256').update(s).digest('hex');
const ZERO = '0'.repeat(64);
const jourParis = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' }); // AAAA-MM-JJ
const fichierDuJour = j => join(DIR, `${j}.jsonl`);
const FICHIER_RE = /^\d{4}-\d{2}-\d{2}\.jsonl$/;

// Droits : dossier traversable (pour lire ancres.jsonl depuis l'hôte), journaux du jour lisibles par ce seul utilisateur.
try { chmodSync(DIR, 0o711); } catch (e) { console.error('journal : chmod du dossier', e.message); }

function tronque(v, max) {
  if (v == null) return null;
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  if (s == null) return null;
  return s.length > max ? s.slice(0, max) + `…[tronqué, ${s.length} caractères]` : s;
}
function donneesBornees(d) {
  if (d == null) return null;
  const s = JSON.stringify(d);
  if (s == null) return null;
  return s.length > MAX_DONNEES ? { tronque: s.slice(0, MAX_DONNEES), taille: s.length } : d;
}

// ---------- Lecture et vérification de la chaîne ----------
function fichiers() { try { return readdirSync(DIR).filter(n => FICHIER_RE.test(n)).sort(); } catch { return []; } }

function verifier() {
  let attenduSeq = 1, precedent = ZERO, lignes = 0;
  const parSeq = new Map(); // seq → hash (pour contrôler les ancres)
  let cassure = null;
  for (const f of fichiers()) {
    const texte = readFileSync(join(DIR, f), 'utf8');
    const brutes = texte.split('\n');
    if (brutes.at(-1) === '') brutes.pop();
    else if (brutes.length) { cassure ??= { fichier: f, ligne: brutes.length, seq: null, raison: 'dernière ligne incomplète (pas de fin de ligne)' }; }
    for (let i = 0; i < brutes.length && !cassure; i++) {
      const pos = { fichier: f, ligne: i + 1 };
      let o;
      try { o = JSON.parse(brutes[i]); } catch { cassure = { ...pos, seq: null, raison: 'ligne illisible (JSON invalide)' }; break; }
      const { hash, ...reste } = o;
      if (o.seq !== attenduSeq) { cassure = { ...pos, seq: o.seq ?? null, raison: `numéro attendu ${attenduSeq}, trouvé ${o.seq} (ligne supprimée, ajoutée ou déplacée)` }; break; }
      if (o.hash_precedent !== precedent) { cassure = { ...pos, seq: o.seq, raison: 'hash_precedent ne correspond pas à la ligne précédente (ligne supprimée ou modifiée avant celle-ci)' }; break; }
      if (sha(JSON.stringify(reste)) !== hash) { cassure = { ...pos, seq: o.seq, raison: 'contenu modifié (hash recalculé différent)' }; break; }
      parSeq.set(o.seq, hash);
      precedent = hash; attenduSeq++; lignes++;
    }
    if (cassure) break;
  }
  // Ancres : chaque point d'ancrage doit retrouver sa ligne, avec le même hash (une fin de journal tronquée se voit ici).
  const ancres = { total: 0, ok: 0, erreurs: [] };
  if (existsSync(ANCRES)) {
    let seqMax = 0;
    for (const [i, l] of readFileSync(ANCRES, 'utf8').split('\n').filter(Boolean).entries()) {
      ancres.total++;
      let a; try { a = JSON.parse(l); } catch { ancres.erreurs.push({ ligne: i + 1, raison: 'ancre illisible' }); continue; }
      if (a.seq < seqMax) ancres.erreurs.push({ ligne: i + 1, seq: a.seq, raison: 'ancre plus ancienne que la précédente' });
      seqMax = Math.max(seqMax, a.seq || 0);
      if (!a.seq) { ancres.ok++; continue; } // journal encore vide au moment de l'ancre
      if (cassure && a.seq >= attenduSeq) continue; // au-delà de la cassure : déjà signalé
      const h = parSeq.get(a.seq);
      if (!h) ancres.erreurs.push({ ligne: i + 1, seq: a.seq, raison: `la ligne ${a.seq} ancrée le ${a.at} n'existe plus (fin du journal supprimée ?)` });
      else if (h !== a.hash) ancres.erreurs.push({ ligne: i + 1, seq: a.seq, raison: 'hash différent de celui ancré' });
      else ancres.ok++;
    }
  }
  return { ok: !cassure && !ancres.erreurs.length, lignes, derniere: { seq: attenduSeq - 1, hash: precedent }, fichiers: fichiers().length, cassure, ancres };
}

// ---------- État courant (dernière ligne) ----------
// Au démarrage : on repart de la dernière ligne lisible, même si la chaîne est cassée plus haut (la cassure reste visible
// dans /verifier et une ligne « alerte » est ajoutée).
function dernierEtat() {
  const fs = fichiers();
  for (let k = fs.length - 1; k >= 0; k--) {
    const l = readFileSync(join(DIR, fs[k]), 'utf8').split('\n').filter(Boolean);
    for (let i = l.length - 1; i >= 0; i--) { try { const o = JSON.parse(l[i]); if (o.seq && o.hash) return { seq: o.seq, hash: o.hash }; } catch {} }
  }
  return { seq: 0, hash: ZERO };
}
let etat = dernierEtat();
let fd = null, jourOuvert = null;

function ecrireLigne(chemin, texte, mode) {
  const f = openSync(chemin, 'a', mode);
  try { writeSync(f, texte); fsyncSync(f); } finally { closeSync(f); }
}
function ajouter(e) {
  const maintenant = new Date();
  const j = jourParis(maintenant);
  if (j !== jourOuvert) {
    if (fd != null) { try { closeSync(fd); } catch {} }
    fd = openSync(fichierDuJour(j), 'a', 0o600); jourOuvert = j;
  }
  const ligne = {
    seq: etat.seq + 1,
    at: maintenant.toISOString(),
    source: tronque(e.source, MAX_COURT), type: tronque(e.type, MAX_COURT),
    fil: tronque(e.fil, MAX_COURT), projet: tronque(e.projet, MAX_COURT), outil: tronque(e.outil, MAX_COURT),
    entree: tronque(e.entree, MAX_CHAMP), resultat: tronque(e.resultat, MAX_CHAMP),
    decision: tronque(e.decision, MAX_COURT), donnees: donneesBornees(e.donnees),
    at_client: typeof e.at === 'string' ? e.at.slice(0, 40) : null,
    hash_precedent: etat.hash,
  };
  const hash = sha(JSON.stringify(ligne));
  writeSync(fd, JSON.stringify({ ...ligne, hash }) + '\n'); fsyncSync(fd);
  etat = { seq: ligne.seq, hash };
  return { seq: ligne.seq, hash };
}

// ---------- Ancres ----------
let derniereAncre = { heure: null, jour: null };
function ancrer(raison) {
  const at = new Date();
  ecrireLigne(ANCRES, JSON.stringify({ at: at.toISOString(), seq: etat.seq, hash: etat.hash, fichier: etat.seq ? `${jourOuvert || jourParis(at)}.jsonl` : null, raison }) + '\n', 0o644);
  try { chmodSync(ANCRES, 0o644); } catch {}
  derniereAncre = { heure: at.toISOString().slice(0, 13), jour: jourParis(at) };
}
setInterval(() => {
  const at = new Date();
  try {
    if (jourParis(at) !== derniereAncre.jour) ancrer('minuit');
    else if (at.toISOString().slice(0, 13) !== derniereAncre.heure) ancrer('heure');
  } catch (e) { console.error('journal : ancre impossible', e.message); }
}, 30e3).unref?.();

// ---------- HTTP ----------
const egal = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && x.length > 0 && timingSafeEqual(x, y); };
const json = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };

const serveur = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const jeton = req.headers['x-journal-jeton'];
  const ajout = egal(jeton, JETON), lecture = !!JETON_LECTURE && egal(jeton, JETON_LECTURE);
  if (req.method === 'GET' && url.pathname === '/sante') return json(res, 200, { ok: true });
  if (req.method === 'POST' && url.pathname === '/ajouter') {
    if (!ajout) return json(res, 401, { erreur: 'jeton' });
    let taille = 0; const morceaux = [];
    req.on('data', c => { taille += c.length; if (taille > MAX_CORPS) { json(res, 413, { erreur: 'trop gros' }); req.destroy(); } else morceaux.push(c); });
    req.on('end', () => {
      if (res.writableEnded) return;
      let b; try { b = JSON.parse(Buffer.concat(morceaux).toString('utf8')); } catch { return json(res, 400, { erreur: 'JSON invalide' }); }
      const lot = Array.isArray(b?.lignes) ? b.lignes : [b];
      if (!lot.length || lot.length > MAX_LOT) return json(res, 400, { erreur: `1 à ${MAX_LOT} lignes` });
      if (lot.some(e => !e || typeof e !== 'object' || !e.source || !e.type)) return json(res, 400, { erreur: 'source et type obligatoires' });
      try {
        const faits = lot.map(e => ajouter(e));
        json(res, 200, { ok: true, n: faits.length, seq: faits.at(-1).seq, hash: faits.at(-1).hash });
      } catch (e) { console.error('journal : écriture impossible', e.message); json(res, 500, { erreur: 'écriture impossible' }); }
    });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/verifier') {
    if (!ajout && !lecture) return json(res, 401, { erreur: 'jeton' });
    try { return json(res, 200, verifier()); } catch (e) { return json(res, 500, { erreur: e.message }); }
  }
  if (req.method === 'GET' && url.pathname === '/lire') {
    if (!lecture) return json(res, 401, { erreur: 'jeton de lecture' });
    const depuis = Math.max(1, Number(url.searchParams.get('depuis')) || 1), limite = Math.min(2000, Math.max(1, Number(url.searchParams.get('limite')) || 200));
    const sortie = [];
    for (const f of fichiers()) {
      for (const l of readFileSync(join(DIR, f), 'utf8').split('\n')) {
        if (!l) continue;
        try { const o = JSON.parse(l); if (o.seq >= depuis) sortie.push(o); } catch {}
        if (sortie.length >= limite) return json(res, 200, { lignes: sortie });
      }
    }
    return json(res, 200, { lignes: sortie });
  }
  json(res, 404, { erreur: 'route inconnue (ajout seul : POST /ajouter)' });
});

// Démarrage : vérification complète, alerte dans le journal lui-même si la chaîne est cassée, puis ancre.
const v = verifier();
console.log(`journal : ${v.lignes} ligne(s) valides, dernière seq ${etat.seq}${v.ok ? ', chaîne intacte' : ' — CHAÎNE CASSÉE : ' + JSON.stringify(v.cassure || v.ancres.erreurs[0])}`);
ajouter({ source: 'journal', type: 'demarrage', decision: v.ok ? 'chaine_ok' : 'chaine_cassee', donnees: v.ok ? { lignes: v.lignes } : { cassure: v.cassure, ancres: v.ancres.erreurs.slice(0, 20) } });
ancrer('demarrage');
serveur.listen(PORT, '0.0.0.0', () => console.log(`journal : à l'écoute sur ${PORT}, dossier ${DIR}`));
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { try { ancrer('arret'); } catch {} process.exit(0); });
