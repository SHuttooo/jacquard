// Module « Bourse » de Jacquard (v2, 29/11) : portefeuille, cours automatiques, convictions, radar, conseils IA.
// Le portefeuille vit dans Ghostfolio (open source, auto-hébergé sur le NAS) quand il est relié ; sinon dans le carnet local.
// RÈGLES : aucun ordre réel (aucune fonction d'achat/vente chez un courtier n'existe), aucune API payante, et l'IA ne
// reçoit jamais de montant ni de quantité (poids et performances en %, cf. contexteSansMontant).
import YAML from 'yaml';
import { readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { versYahoo, rechercher, coter, clotures, calendrierIpo, placesIso, createGhostfolio, lirePortefeuilleGhostfolio, versActiviteGhostfolio } from './bourse-marche.mjs';


const UA = 'Jacquard/0.3';
const LM_URL = 'http://localhost:1234/v1/chat/completions';
const LM_MODEL = 'qwen/qwen3.6-27b';
const TYPES = ['achat', 'vente', 'dividende', 'frais', 'depot', 'retrait'];
const arrondi = (n, d = 4) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : null);

// Date du jour à Paris (AAAA-MM-JJ)
export function aujourdhuiParis(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

// Valide et normalise une opération ; renvoie { op } ou { erreur }
export function validerOperation(o) {
  const op = {};
  op.type = String(o.type ?? '').toLowerCase().trim();
  if (!TYPES.includes(op.type)) return { erreur: `Type invalide « ${o.type ?? ''} » (attendu : ${TYPES.join(', ')})` };
  op.date = String(o.date ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(op.date) || Number.isNaN(Date.parse(op.date))) return { erreur: `Date invalide « ${o.date ?? ''} » (format AAAA-MM-JJ)` };
  op.symbole = String(o.symbole ?? '').toLowerCase().trim();
  op.nom = String(o.nom ?? '').trim() || null;
  const num = (v) => (v === '' || v == null ? null : Number(String(v).replace(/\s/g, '').replace(',', '.')));
  op.quantite = num(o.quantite);
  op.prix = num(o.prix);
  op.frais = num(o.frais) ?? 0;
  op.devise = String(o.devise || 'EUR').toUpperCase().trim();
  op.note = String(o.note ?? '').trim() || null;
  if (!Number.isFinite(op.frais) || op.frais < 0) return { erreur: 'Frais invalides' };
  const titre = op.type === 'achat' || op.type === 'vente';
  if ((titre || op.type === 'dividende') && !op.symbole) return { erreur: 'Symbole obligatoire' };
  if (titre) {
    if (!(op.quantite > 0)) return { erreur: 'Quantité invalide (> 0 attendue)' };
    if (!(op.prix >= 0) || !Number.isFinite(op.prix)) return { erreur: 'Prix invalide' };
  } else {
    // dividende / frais / dépôt / retrait : montant = quantité (défaut 1) × prix
    if (!(op.prix > 0)) return { erreur: 'Montant (champ prix) invalide (> 0 attendu)' };
    if (op.quantite == null) op.quantite = 1;
    if (!(op.quantite > 0)) return { erreur: 'Quantité invalide' };
  }
  return { op };
}

const montant = (o) => (o.quantite ?? 1) * (o.prix ?? 0);

// Positions à partir d'opérations triées (PRU = prix moyen pondéré, frais d'achat inclus)
export function calculerPositions(ops) {
  const pos = new Map();
  let depots = 0, retraits = 0, fraisDivers = 0;
  for (const o of ops) {
    const s = o.symbole;
    if (o.type === 'depot') { depots += montant(o); continue; }
    if (o.type === 'retrait') { retraits += montant(o); continue; }
    if (o.type === 'frais') { fraisDivers += montant(o) + (o.frais || 0); continue; }
    if (!pos.has(s)) pos.set(s, { symbole: s, nom: null, quantite: 0, cout: 0, realisee: 0, dividendes: 0 });
    const p = pos.get(s);
    if (o.nom) p.nom = o.nom;
    if (o.type === 'achat') {
      p.quantite += o.quantite;
      p.cout += o.quantite * o.prix + (o.frais || 0);
    } else if (o.type === 'vente') {
      const pru = p.quantite > 0 ? p.cout / p.quantite : 0;
      const q = Math.min(o.quantite, p.quantite);
      p.realisee += q * o.prix - (o.frais || 0) - q * pru;
      p.cout -= q * pru;
      p.quantite -= q;
      if (p.quantite < 1e-9) { p.quantite = 0; p.cout = 0; }
    } else if (o.type === 'dividende') {
      p.dividendes += montant(o) - (o.frais || 0);
    }
  }
  return { pos, depots, retraits, fraisDivers };
}

function lireCorps(req, max = 2_000_000) {
  return new Promise((ok, ko) => {
    let n = 0; const morceaux = [];
    req.on('data', (c) => { n += c.length; if (n > max) { ko(new Error('Corps trop gros')); req.destroy(); } else morceaux.push(c); });
    req.on('end', () => ok(Buffer.concat(morceaux).toString('utf8')));
    req.on('error', ko);
  });
}

function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
  return true;
}

async function fetchTimeout(url, opts = {}, ms = 10_000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctl.signal, headers: { 'user-agent': UA, ...(opts.headers || {}) } });
  } finally { clearTimeout(t); }
}

// Analyse un CSV d'opérations ; renvoie { lignes, erreurs }
export function analyserCsv(texte) {
  const brut = String(texte).replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  const lignes = [], erreurs = [];
  if (!brut.length) return { lignes, erreurs: [{ ligne: 0, erreur: 'CSV vide' }] };
  const sep = (brut[0].match(/;/g) || []).length >= (brut[0].match(/,/g) || []).length ? ';' : ',';
  const cols = brut[0].split(sep).map((c) => c.trim().toLowerCase().replace(/é/g, 'e'));
  for (const c of ['date', 'type', 'symbole', 'quantite', 'prix']) {
    if (!cols.includes(c)) return { lignes, erreurs: [{ ligne: 1, erreur: `Colonne « ${c} » absente de l'en-tête` }] };
  }
  brut.slice(1).forEach((l, i) => {
    const v = l.split(sep).map((x) => x.trim().replace(/^"|"$/g, ''));
    const o = {}; cols.forEach((c, k) => { o[c] = v[k]; });
    const r = validerOperation(o);
    if (r.erreur) erreurs.push({ ligne: i + 2, erreur: r.erreur }); else lignes.push(r.op);
  });
  return { lignes, erreurs };
}

// Configuration (config/bourse.yaml), relue à chaque usage.
export function lireConfBourse(fichier) {
  const defaut = { ghostfolio: { url: '', url_publique: '', jeton: '~/.jacquard/ghostfolio-jeton.txt' }, actualisation: { cotations_minutes: 15, radar_heures: 6, places_jours: 365 }, conseils_hebdo: { actif: true, jour: 'dimanche', heure: '18:00' } };
  try {
    const c = YAML.parse(readFileSync(fichier, 'utf8')) || {};
    return { ghostfolio: { ...defaut.ghostfolio, ...(c.ghostfolio || {}) }, actualisation: { ...defaut.actualisation, ...(c.actualisation || {}) }, conseils_hebdo: { ...defaut.conseils_hebdo, ...(c.conseils_hebdo || {}) } };
  } catch { return defaut; }
}
const deplier = p => String(p || '').replace(/^~(?=$|[\\/])/, homedir());

// Ce que voit l'IA : des POIDS et des performances en %, jamais une quantité ni un montant (règle N2/N3 de l’utilisateur).
export function contexteSansMontant({ portefeuille, convictions, suivis, radar }) {
  const l = [];
  l.push('## Portefeuille (poids en % du total, performance depuis l\'achat ; aucun montant)');
  if (!portefeuille.positions.length) l.push('- (aucune position connue pour l\'instant)');
  for (const p of portefeuille.positions) {
    l.push(`- ${p.nom} (${p.symbole}) : ${p.poids_pct ?? '?'} % du portefeuille${p.perf_pct != null ? `, ${p.perf_pct > 0 ? '+' : ''}${p.perf_pct} %` : ''}${p.classe ? `, ${p.classe}` : ''}${p.secteurs?.length ? `, secteurs ${p.secteurs.slice(0, 3).join(', ')}` : ''}${p.pays?.length ? `, pays ${p.pays.slice(0, 3).join(', ')}` : ''}`);
  }
  l.push('', '## Convictions de long terme de l’utilisateur (ses mots)');
  const act = convictions.filter(c => c.actif);
  if (!act.length) l.push('- (aucune conviction notée)');
  for (const c of act) l.push(`- ${c.theme}${c.texte ? ` : ${c.texte}` : ''} (force ${c.force}/3${c.horizon ? `, horizon ${c.horizon}` : ''})`);
  l.push('', '## Titres qu\'il surveille');
  if (!suivis.length) l.push('- (aucun)');
  for (const s of suivis) l.push(`- ${s.nom || s.symbole} (${s.symbole})${s.variation_pct != null ? `, ${s.variation_pct > 0 ? '+' : ''}${s.variation_pct} % aujourd'hui` : ''}${s.note ? ` — ${s.note}` : ''}`);
  const ipo = radar.filter(r => r.type === 'ipo_a_venir').slice(0, 15);
  const rec = radar.filter(r => r.type === 'ipo_recente').slice(0, 10);
  const pl = radar.filter(r => r.type === 'place').slice(0, 10);
  l.push('', '## Radar (sources publiques, mis à jour automatiquement)');
  l.push(`### IPO à venir (Nasdaq/NYSE)\n${ipo.map(r => `- ${r.date || '?'} ${r.titre} (${r.symbole || '?'}, ${r.place})`).join('\n') || '- aucune connue'}`);
  l.push(`### IPO récentes\n${rec.map(r => `- ${r.date || '?'} ${r.titre} (${r.symbole || '?'}, ${r.place})`).join('\n') || '- aucune'}`);
  l.push(`### Nouvelles places de marché (ISO 10383)\n${pl.map(r => `- ${r.date} ${r.titre} (${r.place})`).join('\n') || '- aucune'}`);
  return l.join('\n');
}

export const CONSIGNE_CONSEILS = `Tu es l'analyste Bourse de Jacquard pour l’utilisateur. Tu PROPOSES, tu ne décides rien :
- Jamais d'ordre, jamais d'achat ni de vente, jamais de connexion à un courtier : l’utilisateur décide et agit lui-même.
- Jamais de montant ni de quantité : raisonne en pourcentages du portefeuille.
- Pars de ses convictions de long terme : pour chacune, dis comment le portefeuille l'exprime (ou pas), et propose 1 à 3 façons de l'exprimer (titres, ETF larges et peu chers, matières premières), avec leurs risques.
- Signale ce qui contredit ses convictions, les concentrations (une ligne, un secteur, une devise, un pays > 25 %), et ce qu'il manque pour diversifier.
- Regarde le radar : IPO ou nouvelles places en lien avec ses convictions, et pourquoi elles méritent (ou non) son attention.
- Vérifie sur le web les faits récents que tu cites (résultats, actualité) et donne la source (URL) de chaque fait.
- Écris pour un non-spécialiste : phrases courtes, pas de jargon sans explication.
Écris le résultat dans conseils/AAAA-MM-JJ.md : 5 lignes de synthèse d'abord, puis « Convictions », « Portefeuille », « Radar », « Idées à étudier » (chacune avec : pourquoi, risque principal, source), « Ce que je ne sais pas ». Termine par : « Ceci n'est pas un conseil en investissement personnalisé. »`;

export function createBourse({ db, dataDir, suiviDir = null, confFichier = null, lancerAnalyse = null, etatTache = () => null, fetchImpl = fetch, actif = () => true }) {
  const raw = db.raw;
  raw.exec(`
    CREATE TABLE IF NOT EXISTS bourse_operations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('achat','vente','dividende','frais','depot','retrait')),
      symbole TEXT, nom TEXT, quantite REAL, prix REAL,
      frais REAL DEFAULT 0, devise TEXT DEFAULT 'EUR', note TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS bourse_cours (
      symbole TEXT NOT NULL, date TEXT NOT NULL, cloture REAL,
      PRIMARY KEY (symbole, date)
    );
    CREATE TABLE IF NOT EXISTS bourse_titres (
      symbole TEXT PRIMARY KEY, nom TEXT, source_symbole TEXT, derniere_maj TEXT
    );
    CREATE TABLE IF NOT EXISTS bourse_suivis (
      symbole TEXT PRIMARY KEY, nom TEXT, bourse TEXT, type TEXT, note TEXT, ajoute_le TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS bourse_cotations (
      symbole TEXT PRIMARY KEY, nom TEXT, prix REAL, veille REAL, variation_pct REAL, devise TEXT, bourse TEXT, heure TEXT, maj TEXT
    );
    CREATE TABLE IF NOT EXISTS bourse_convictions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, theme TEXT NOT NULL, texte TEXT, horizon TEXT, force INTEGER DEFAULT 2,
      actif INTEGER DEFAULT 1, cree_le TEXT DEFAULT CURRENT_TIMESTAMP, maj_le TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS bourse_radar (
      type TEXT NOT NULL, cle TEXT NOT NULL, titre TEXT, symbole TEXT, place TEXT, date TEXT, detail TEXT,
      vu_le TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (type, cle)
    );
    CREATE TABLE IF NOT EXISTS bourse_conseils (
      id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER, question TEXT, origine TEXT, cree_le TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS bourse_etat (cle TEXT PRIMARY KEY, valeur TEXT);
  `);

  const conf = () => lireConfBourse(confFichier || join(dataDir, '..', 'config', 'bourse.yaml'));
  const fichierJeton = () => deplier(conf().ghostfolio.jeton);
  const gf = createGhostfolio({
    url: () => process.env.JACQUARD_GHOSTFOLIO_URL ?? conf().ghostfolio.url,
    lireJeton: () => { try { return readFileSync(fichierJeton(), 'utf8').trim() || null; } catch { return null; } },
    ecrireJeton: j => { const f = fichierJeton(); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, j + '\n', { mode: 0o600 }); try { chmodSync(f, 0o600); } catch {} },
    fetchImpl,
  });
  const etat = {
    lire: c => raw.prepare('SELECT valeur FROM bourse_etat WHERE cle=?').get(c)?.valeur ?? null,
    ecrire: (c, v) => raw.prepare('INSERT INTO bourse_etat (cle, valeur) VALUES (?,?) ON CONFLICT(cle) DO UPDATE SET valeur=excluded.valeur').run(c, String(v)),
  };

  const tousOps = () => raw.prepare('SELECT * FROM bourse_operations ORDER BY date, id').all();

  function detenu(symbole, jusquA) {
    const ops = tousOps().filter((o) => o.symbole === symbole && o.date <= jusquA);
    return calculerPositions(ops).pos.get(symbole)?.quantite ?? 0;
  }

  function enregistrer(op) {
    if (op.type === 'vente') {
      const q = detenu(op.symbole, op.date);
      if (op.quantite > q + 1e-9) throw Object.assign(new Error(`Vente de ${op.quantite} refusée : seulement ${arrondi(q)} détenu(s) pour ${op.symbole} à cette date`), { code: 400 });
    }
    const r = raw.prepare('INSERT INTO bourse_operations (date,type,symbole,nom,quantite,prix,frais,devise,note) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(op.date, op.type, op.symbole || null, op.nom, op.quantite, op.prix, op.frais, op.devise, op.note);
    if (op.symbole) {
      raw.prepare(`INSERT INTO bourse_titres (symbole, nom, source_symbole) VALUES (?,?,?)
        ON CONFLICT(symbole) DO UPDATE SET nom = COALESCE(excluded.nom, bourse_titres.nom)`).run(op.symbole, op.nom, op.symbole);
    }
    return Number(r.lastInsertRowid);
  }

  // Envoi à Ghostfolio quand il est relié (sinon le carnet local suffit). Échec = signalé, jamais bloquant.
  async function versGhostfolio(ops) {
    if (!gf.configure() || !gf.relie()) return { envoye: false, raison: 'Ghostfolio pas relié : gardé dans le carnet local' };
    const act = ops.map(versActiviteGhostfolio).filter(Boolean);
    if (!act.length) return { envoye: false, raison: 'rien à envoyer (dépôt ou retrait)' };
    try { await gf.importer(act); return { envoye: true, nombre: act.length }; }
    catch (e) { return { envoye: false, raison: `Ghostfolio a refusé : ${e.message}` }; }
  }

  const dernierCours = (symbole) =>
    raw.prepare('SELECT date, cloture FROM bourse_cours WHERE symbole=? ORDER BY date DESC LIMIT 1').get(symbole);

  function resumeCarnet() {
    const { pos, depots, retraits, fraisDivers } = calculerPositions(tousOps());
    const positions = [];
    let valeur = 0, investi = 0, realisee = 0, dividendes = 0, dateCours = null;
    for (const p of pos.values()) {
      realisee += p.realisee; dividendes += p.dividendes;
      if (p.quantite <= 0) continue;
      const vif = raw.prepare('SELECT prix, maj FROM bourse_cotations WHERE symbole=?').get(versYahoo(p.symbole));
      const c = dernierCours(p.symbole);
      const titre = raw.prepare('SELECT nom FROM bourse_titres WHERE symbole=?').get(p.symbole);
      const pru = p.cout / p.quantite;
      const prix = vif?.prix ?? c?.cloture ?? null;
      const dc = vif?.maj?.slice(0, 10) ?? c?.date ?? null;
      const val = (prix ?? pru) * p.quantite;
      valeur += val; investi += p.cout;
      if (dc && (!dateCours || dc > dateCours)) dateCours = dc;
      positions.push({
        symbole: p.symbole, nom: p.nom || titre?.nom || p.symbole, quantite: arrondi(p.quantite),
        pru: arrondi(pru, 4), cours: prix, date_cours: dc, valeur: arrondi(val, 2),
        investi: arrondi(p.cout, 2),
        plus_value_latente: prix != null ? arrondi(val - p.cout, 2) : null,
        plus_value_latente_pct: prix != null && p.cout > 0 ? arrondi((val / p.cout - 1) * 100, 2) : null,
        perf_pct: prix != null && p.cout > 0 ? arrondi((val / p.cout - 1) * 100, 2) : null,
        plus_value_realisee: arrondi(p.realisee, 2), dividendes: arrondi(p.dividendes, 2),
      });
    }
    positions.sort((a, b) => b.valeur - a.valeur);
    for (const p of positions) p.poids_pct = valeur > 0 ? arrondi(p.valeur / valeur * 100, 1) : 0;
    const latente = valeur - investi;
    return {
      source: 'carnet',
      positions,
      totaux: {
        valeur: arrondi(valeur, 2), investi: arrondi(investi, 2),
        plus_value_latente: arrondi(latente, 2), plus_value_latente_pct: investi > 0 ? arrondi(latente / investi * 100, 2) : null,
        plus_value_realisee: arrondi(realisee, 2), dividendes: arrondi(dividendes, 2),
        depots: arrondi(depots, 2), retraits: arrondi(retraits, 2), frais_divers: arrondi(fraisDivers, 2),
      },
      repartition: positions.map((p) => ({ symbole: p.symbole, nom: p.nom, valeur: p.valeur, poids_pct: p.poids_pct })),
      date_dernier_cours: dateCours,
    };
  }

  // Portefeuille : Ghostfolio s'il est relié et joignable, sinon le carnet local (le repli est dit, jamais caché).
  async function resume() {
    const avert = "Suivi de portefeuille : pas un conseil en investissement, aucun ordre n'est jamais passé.";
    if (gf.configure() && gf.relie()) {
      try {
        const [d, p] = await Promise.all([gf.details(), gf.performance().catch(() => null)]);
        const r = lirePortefeuilleGhostfolio(d, p);
        r.repartition = r.positions.map(x => ({ symbole: x.symbole, nom: x.nom, valeur: x.valeur, poids_pct: x.poids_pct }));
        return { ...r, avertissement: avert };
      } catch (e) {
        return { ...resumeCarnet(), repli: `Ghostfolio injoignable (${e.message}) : carnet local affiché`, avertissement: avert };
      }
    }
    return { ...resumeCarnet(), avertissement: avert };
  }

  function historique() {
    const ops = tousOps();
    if (!ops.length) return { points: [] };
    const debut = ops[0].date, fin = aujourdhuiParis();
    const points = [];
    const suivant = (d) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
    const cache = new Map();
    const coursDe = (s) => {
      if (!cache.has(s)) cache.set(s, raw.prepare('SELECT date, cloture FROM bourse_cours WHERE symbole=? ORDER BY date').all(s));
      return cache.get(s);
    };
    let i = 0;
    const vus = [];
    for (let d = debut; d <= fin; d = suivant(d)) {
      while (i < ops.length && ops[i].date <= d) vus.push(ops[i++]);
      const { pos } = calculerPositions(vus);
      let valeur = 0, investi = 0;
      for (const p of pos.values()) {
        if (p.quantite <= 0) continue;
        const cs = coursDe(p.symbole);
        let c = null;
        for (let k = cs.length - 1; k >= 0; k--) if (cs[k].date <= d) { c = cs[k].cloture; break; }
        valeur += p.quantite * (c ?? p.cout / p.quantite);
        investi += p.cout;
      }
      points.push({ date: d, valeur: arrondi(valeur, 2), investi: arrondi(investi, 2) });
    }
    return { points };
  }

  async function actualiserCours(force) {
    const aujourd = aujourdhuiParis();
    const detenus = [...calculerPositions(tousOps()).pos.values()].filter((p) => p.quantite > 0).map((p) => p.symbole);
    const reussis = [], echecs = [], ignores = [];
    for (const s of detenus) {
      const titre = raw.prepare('SELECT * FROM bourse_titres WHERE symbole=?').get(s);
      if (!force && titre?.derniere_maj === aujourd) { ignores.push({ symbole: s, raison: "déjà actualisé aujourd'hui" }); continue; }
      const source = titre?.source_symbole || s;
      try {
        const cs = await clotures(source, { fetchImpl, plage: titre?.derniere_maj ? '5d' : '1y' });
        const ins = raw.prepare('INSERT OR REPLACE INTO bourse_cours (symbole,date,cloture) VALUES (?,?,?)');
        for (const c of cs) ins.run(s, c.date, c.cloture);
        raw.prepare(`INSERT INTO bourse_titres (symbole,source_symbole,derniere_maj) VALUES (?,?,?)
          ON CONFLICT(symbole) DO UPDATE SET derniere_maj=excluded.derniere_maj`).run(s, source, aujourd);
        const c = cs.at(-1);
        reussis.push({ symbole: s, source, date: c.date, cloture: c.cloture });
      } catch (e) {
        echecs.push({ symbole: s, source, erreur: e.message });
      }
    }
    return { reussis, echecs, ignores };
  }

  // Dictée : LM Studio LOCAL extrait une opération ; on la renvoie sans l'enregistrer
  async function dicter(texte) {
    const aujourd = aujourdhuiParis();
    const jour = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long' }).format(new Date());
    const consigne = `Tu extrais UNE opération boursière d'une phrase en français. Date du jour (Europe/Paris) : ${aujourd} (${jour}).
Réponds UNIQUEMENT par un objet JSON, sans texte autour, avec ces clés :
{"date":"AAAA-MM-JJ","type":"achat|vente|dividende|frais|depot|retrait","symbole":"symbole Yahoo Finance probable (ex. ML.PA pour Michelin Paris, AAPL pour Apple, MC.PA pour LVMH, GLD pour un ETF or)","nom":"nom de la société","quantite":nombre,"prix":nombre,"frais":nombre}
Résous « hier », « avant-hier », « lundi dernier » etc. en date ISO à partir de la date du jour. Prix = prix unitaire en euros (pour un dividende, un dépôt ou un retrait : montant total avec quantite 1). frais = 0 si non mentionné. Ne donne aucun conseil.`;
    let r;
    try {
      r = await fetchTimeout(LM_URL, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: LM_MODEL, temperature: 0, max_tokens: 1500, messages: [{ role: 'system', content: consigne }, { role: 'user', content: texte }] }),
      }, 120_000);
    } catch {
      throw Object.assign(new Error('LM Studio ne répond pas (lance « lms server start »).'), { code: 503 });
    }
    if (!r.ok) throw Object.assign(new Error(`LM Studio a répondu HTTP ${r.status}`), { code: 502 });
    const j = await r.json();
    const sortie = String(j.choices?.[0]?.message?.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '');
    const a = sortie.indexOf('{'), b = sortie.lastIndexOf('}');
    if (a < 0 || b < a) throw Object.assign(new Error("Le modèle n'a pas renvoyé de JSON exploitable."), { code: 502 });
    let brut;
    try { brut = JSON.parse(sortie.slice(a, b + 1)); } catch { throw Object.assign(new Error('JSON du modèle invalide.'), { code: 502 }); }
    const v = validerOperation(brut);
    return { proposition: v.op || brut, valide: !v.erreur, erreur: v.erreur || null, enregistre: false };
  }

  // ---------- Cotations en direct (suivis + positions du carnet) ----------
  async function actualiserCotations(symboles = null) {
    const liste = symboles || [...new Set([
      ...raw.prepare('SELECT symbole FROM bourse_suivis').all().map(x => x.symbole),
      ...[...calculerPositions(tousOps()).pos.values()].filter(p => p.quantite > 0).map(p => versYahoo(p.symbole)),
    ])];
    const reussis = [], echecs = [];
    const maj = new Date().toISOString();
    for (const s of liste.slice(0, 60)) {
      try {
        const c = await coter(s, { fetchImpl });
        raw.prepare(`INSERT INTO bourse_cotations (symbole,nom,prix,veille,variation_pct,devise,bourse,heure,maj) VALUES (?,?,?,?,?,?,?,?,?)
          ON CONFLICT(symbole) DO UPDATE SET nom=COALESCE(excluded.nom,bourse_cotations.nom), prix=excluded.prix, veille=excluded.veille,
          variation_pct=excluded.variation_pct, devise=excluded.devise, bourse=excluded.bourse, heure=excluded.heure, maj=excluded.maj`)
          .run(versYahoo(s), c.nom, c.prix, c.veille, c.variation_pct, c.devise, c.bourse, c.heure, maj);
        reussis.push(versYahoo(s));
      } catch (e) { echecs.push({ symbole: s, erreur: e.message }); }
    }
    etat.ecrire('cotations_maj', maj);
    return { reussis, echecs, maj };
  }
  const suivis = () => raw.prepare(`SELECT s.*, c.prix, c.veille, c.variation_pct, c.devise, c.heure, c.maj, COALESCE(s.nom, c.nom) nom
    FROM bourse_suivis s LEFT JOIN bourse_cotations c ON c.symbole = s.symbole ORDER BY s.ajoute_le`).all();

  // ---------- Convictions (rangées aussi dans Suivi/argent-bourse, en N2 : aucun montant) ----------
  const convictions = () => raw.prepare('SELECT * FROM bourse_convictions ORDER BY actif DESC, force DESC, id').all();
  function validerConviction(b) {
    const theme = String(b.theme ?? '').trim().slice(0, 120);
    if (!theme) return { erreur: 'Thème obligatoire (ex. « Intelligence artificielle »)' };
    const force = Math.min(3, Math.max(1, Math.round(Number(b.force ?? 2)) || 2));
    return { c: { theme, texte: String(b.texte ?? '').trim().slice(0, 2000) || null, horizon: String(b.horizon ?? '').trim().slice(0, 60) || null, force, actif: b.actif === false || b.actif === 0 ? 0 : 1 } };
  }
  function copierDansSuivi() {
    if (!suiviDir) return null;
    try {
      const d = join(suiviDir, 'argent-bourse'); mkdirSync(d, { recursive: true });
      const l = ['# Convictions de long terme (bourse)', '', `Tenu à jour par Jacquard (page Bourse), dernière modification ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC. Niveau N2 : aucun montant ici.`, ''];
      for (const c of convictions()) l.push(`- **${c.theme}**${c.actif ? '' : ' (mise de côté)'} — force ${c.force}/3${c.horizon ? `, horizon ${c.horizon}` : ''}${c.texte ? ` : ${c.texte.replace(/\n+/g, ' ')}` : ''} _(depuis ${String(c.cree_le).slice(0, 10)})_`);
      writeFileSync(join(d, 'convictions.md'), l.join('\n') + '\n');
      return join(d, 'convictions.md');
    } catch (e) { console.error('bourse : copie des convictions dans Suivi', e.message); return null; }
  }

  // ---------- Radar : IPO (Nasdaq) + nouvelles places (ISO 10383) ----------
  async function actualiserRadar() {
    const res = { ipo: 0, places: 0, erreurs: [] };
    const ins = raw.prepare(`INSERT INTO bourse_radar (type,cle,titre,symbole,place,date,detail) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(type,cle) DO UPDATE SET titre=excluded.titre, symbole=excluded.symbole, place=excluded.place, date=excluded.date, detail=excluded.detail`);
    const mois = (dec) => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + dec); return d.toISOString().slice(0, 7); };
    for (const m of [mois(-1), mois(0), mois(1)]) {
      try { for (const r of await calendrierIpo(m, { fetchImpl })) { ins.run(r.type, r.cle, r.titre, r.symbole, r.place, r.date, JSON.stringify(r.detail)); res.ipo++; } }
      catch (e) { res.erreurs.push(`IPO ${m} : ${e.message}`); }
    }
    // Une IPO passée de « à venir » à « récente » ne doit plus apparaître à venir.
    raw.prepare(`DELETE FROM bourse_radar WHERE type IN ('ipo_a_venir','ipo_deposee') AND cle IN (SELECT cle FROM bourse_radar WHERE type='ipo_recente')`).run();
    const derPlaces = etat.lire('places_maj');
    if (!derPlaces || Date.now() - Date.parse(derPlaces) > 7 * 86400e3) {
      try {
        const depuis = new Date(Date.now() - conf().actualisation.places_jours * 86400e3).toISOString().slice(0, 10);
        for (const r of await placesIso(depuis, { fetchImpl })) { ins.run(r.type, r.cle, r.titre, r.symbole, r.place, r.date, JSON.stringify(r.detail)); res.places++; }
        etat.ecrire('places_maj', new Date().toISOString());
      } catch (e) { res.erreurs.push(`places : ${e.message}`); }
    }
    raw.prepare(`DELETE FROM bourse_radar WHERE type LIKE 'ipo_%' AND date < ?`).run(new Date(Date.now() - 120 * 86400e3).toISOString().slice(0, 10));
    etat.ecrire('radar_maj', new Date().toISOString());
    return res;
  }
  function radar() {
    const auj = aujourdhuiParis();
    const lignes = raw.prepare('SELECT * FROM bourse_radar ORDER BY date DESC').all().map(r => ({ ...r, detail: (() => { try { return JSON.parse(r.detail || '{}'); } catch { return {}; } })() }));
    return {
      ipo_a_venir: lignes.filter(r => r.type === 'ipo_a_venir' && (!r.date || r.date >= auj)).sort((a, b) => String(a.date).localeCompare(String(b.date))),
      ipo_recentes: lignes.filter(r => r.type === 'ipo_recente').slice(0, 40),
      ipo_deposees: lignes.filter(r => r.type === 'ipo_deposee').slice(0, 40),
      places: lignes.filter(r => r.type === 'place'),
      maj: etat.lire('radar_maj'), places_maj: etat.lire('places_maj'),
      sources: ['Calendrier IPO public de Nasdaq (marchés américains)', 'Liste officielle ISO 10383 des places de marché (iso20022.org)'],
    };
  }
  async function actualites() {
    // Actualités : une recherche Yahoo par conviction et par titre suivi (au plus 8 requêtes), dédoublonnées.
    const sujets = [...convictions().filter(c => c.actif).map(c => c.theme), ...suivis().map(s => s.symbole)].slice(0, 8);
    const vus = new Set(), out = [];
    for (const s of sujets) {
      try {
        const r = await rechercher(s, { fetchImpl, actualites: 4 });
        for (const n of r.actualites) if (!vus.has(n.lien)) { vus.add(n.lien); out.push({ ...n, sujet: s }); }
      } catch {}
    }
    return out.sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 30);
  }

  // ---------- Conseils IA : une tâche Jacquard (abonnements, garde, rien envoyé dehors) ----------
  async function demanderConseils({ question = '', origine = 'page' } = {}) {
    if (!lancerAnalyse) throw Object.assign(new Error('analyse indisponible sur cette instance'), { code: 503 });
    const p = await resume();
    const contexte = contexteSansMontant({ portefeuille: p, convictions: convictions(), suivis: suivis(), radar: raw.prepare('SELECT * FROM bourse_radar ORDER BY date DESC').all() });
    const q = String(question || '').trim().slice(0, 1000);
    const consigne = `${CONSIGNE_CONSEILS.replace(/AAAA-MM-JJ/g, aujourdhuiParis())}${q ? `\n\n## Question de l’utilisateur\n${q}` : ''}\n\n${contexte}`;
    const t = await lancerAnalyse({ titre: `Conseils Bourse — ${aujourdhuiParis()}${q ? ` : ${q.slice(0, 60)}` : ''}`, consigne });
    raw.prepare('INSERT INTO bourse_conseils (task_id, question, origine) VALUES (?,?,?)').run(t?.id ?? null, q || null, origine);
    return { ok: true, task_id: t?.id ?? null };
  }
  const conseils = () => raw.prepare('SELECT * FROM bourse_conseils ORDER BY id DESC LIMIT 20').all().map(c => ({ ...c, tache: c.task_id ? etatTache(c.task_id) : null }));

  // ---------- Mise à jour automatique : rien à saisir, rien à cliquer ----------
  let minuteries = [];
  function demarrer() {
    arreter();
    const a = conf().actualisation;
    const sur = (f, nom) => () => { if (!actif()) return; f().catch(e => console.error(`bourse : ${nom}`, e.message)); };
    const cot = sur(() => actualiserCotations(), 'cotations');
    const rad = sur(() => actualiserRadar(), 'radar');
    const clo = sur(() => actualiserCours(false), 'clôtures');
    minuteries.push(setInterval(cot, Math.max(5, Number(a.cotations_minutes) || 15) * 60e3));
    minuteries.push(setInterval(rad, Math.max(1, Number(a.radar_heures) || 6) * 3600e3));
    minuteries.push(setInterval(clo, 6 * 3600e3));
    // Conseils de la semaine : une fois par semaine, au jour et à l'heure de config/bourse.yaml (heure de Paris).
    minuteries.push(setInterval(() => {
      const h = conf().conseils_hebdo;
      if (!actif() || !h.actif || !lancerAnalyse) return;
      if (!convictions().length && !calculerPositions(tousOps()).pos.size && !gf.relie()) return; // rien à analyser
      const maintenant = new Date();
      const jour = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long' }).format(maintenant);
      const hm = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hour12: false }).format(maintenant);
      const dernier = etat.lire('conseils_hebdo');
      if (jour !== h.jour || hm < h.heure || (dernier && Date.now() - Date.parse(dernier) < 5 * 86400e3)) return;
      etat.ecrire('conseils_hebdo', maintenant.toISOString());
      demanderConseils({ origine: 'hebdo' }).catch(e => console.error('bourse : conseils de la semaine', e.message));
    }, 10 * 60e3));
    minuteries.push(setTimeout(() => { cot(); clo(); const r = etat.lire('radar_maj'); if (!r || Date.now() - Date.parse(r) > 3600e3) rad(); }, 30e3));
    for (const m of minuteries) m.unref?.();
  }
  function arreter() { for (const m of minuteries) { clearInterval(m); clearTimeout(m); } minuteries = []; }

  async function handle(req, res, url) {
    const chemin = url.pathname;
    if (chemin !== '/api/bourse' && !chemin.startsWith('/api/bourse/')) return false;
    try {
      const m = req.method;
      const sous = chemin.slice('/api/bourse/'.length).replace(/\/+$/, '');
      const corps = async () => JSON.parse((await lireCorps(req)) || '{}');
      if (m === 'GET' && sous === 'resume') return json(res, 200, await resume());
      if (m === 'GET' && sous === 'historique') return json(res, 200, historique());
      if (m === 'GET' && sous === 'operations') {
        return json(res, 200, { operations: raw.prepare('SELECT * FROM bourse_operations ORDER BY date DESC, id DESC').all() });
      }
      if (m === 'POST' && sous === 'operations') {
        const v = validerOperation(await corps());
        if (v.erreur) return json(res, 400, { error: v.erreur });
        const id = enregistrer(v.op);
        if (v.op.symbole) await actualiserCotations([versYahoo(v.op.symbole)]).catch(() => {}); // cours tout de suite, sans attendre la minuterie
        return json(res, 201, { ok: true, id, operation: { id, ...v.op }, ghostfolio: await versGhostfolio([v.op]) });
      }
      const del = sous.match(/^operations\/(\d+)$/);
      if (m === 'DELETE' && del) {
        const id = Number(del[1]);
        const o = raw.prepare('SELECT * FROM bourse_operations WHERE id=?').get(id);
        if (!o) return json(res, 404, { error: 'Opération introuvable' });
        raw.prepare('DELETE FROM bourse_operations WHERE id=?').run(id);
        const cumul = new Map();
        for (const x of tousOps()) {
          if (x.type === 'achat') cumul.set(x.symbole, (cumul.get(x.symbole) || 0) + x.quantite);
          if (x.type === 'vente') {
            const q = (cumul.get(x.symbole) || 0) - x.quantite;
            if (q < -1e-9) {
              raw.prepare('INSERT INTO bourse_operations (id,date,type,symbole,nom,quantite,prix,frais,devise,note,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
                .run(o.id, o.date, o.type, o.symbole, o.nom, o.quantite, o.prix, o.frais, o.devise, o.note, o.created_at);
              return json(res, 409, { error: 'Suppression refusée : une vente ultérieure dépasserait la quantité détenue.' });
            }
            cumul.set(x.symbole, q);
          }
        }
        return json(res, 200, { ok: true, ghostfolio: gf.relie() ? 'à supprimer aussi dans Ghostfolio (Activités)' : null });
      }
      if (m === 'POST' && sous === 'cours/actualiser') {
        const force = url.searchParams.get('force') === '1';
        const [c, v] = await Promise.all([actualiserCours(force), actualiserCotations()]);
        return json(res, 200, { ...c, cotations: v });
      }
      if (m === 'POST' && sous === 'dicter') {
        const { texte } = await corps();
        if (!texte || !String(texte).trim()) return json(res, 400, { error: 'Texte vide' });
        return json(res, 200, await dicter(String(texte).slice(0, 1000)));
      }
      if (m === 'POST' && sous === 'import-csv') {
        const { lignes, erreurs } = analyserCsv(await lireCorps(req));
        if (url.searchParams.get('confirmer') !== '1') return json(res, 200, { lignes, erreurs, enregistre: false });
        if (erreurs.length) return json(res, 400, { error: 'Corrige les erreurs avant de confirmer.', lignes, erreurs, enregistre: false });
        raw.exec('BEGIN');
        try {
          lignes.sort((a, b) => a.date.localeCompare(b.date));
          for (const l of lignes) enregistrer(l);
          raw.exec('COMMIT');
        } catch (e) {
          raw.exec('ROLLBACK');
          return json(res, 400, { error: e.message, lignes, erreurs, enregistre: false });
        }
        return json(res, 200, { lignes, erreurs, enregistre: true, nombre: lignes.length, ghostfolio: await versGhostfolio(lignes) });
      }
      // Recherche de titres (nom, ISIN ou symbole) et cotations
      if (m === 'GET' && sous === 'recherche') {
        const q = String(url.searchParams.get('q') || '').trim().slice(0, 80);
        if (q.length < 2) return json(res, 400, { error: 'Tape au moins 2 caractères' });
        return json(res, 200, await rechercher(q, { fetchImpl }));
      }
      if (m === 'GET' && sous === 'cotation') {
        const s = String(url.searchParams.get('symbole') || '').trim().slice(0, 30);
        if (!s) return json(res, 400, { error: 'symbole manquant' });
        return json(res, 200, await coter(s, { fetchImpl }));
      }
      // Titres surveillés
      if (m === 'GET' && sous === 'suivis') return json(res, 200, { suivis: suivis(), maj: etat.lire('cotations_maj') });
      if (m === 'POST' && sous === 'suivis') {
        const b = await corps();
        const s = versYahoo(String(b.symbole || '').slice(0, 30));
        if (!/^[A-Z0-9.^=\-]{1,30}$/.test(s)) return json(res, 400, { error: 'Symbole invalide' });
        raw.prepare(`INSERT INTO bourse_suivis (symbole, nom, bourse, type, note) VALUES (?,?,?,?,?)
          ON CONFLICT(symbole) DO UPDATE SET nom=COALESCE(excluded.nom,bourse_suivis.nom), note=COALESCE(excluded.note,bourse_suivis.note)`)
          .run(s, String(b.nom || '').slice(0, 120) || null, String(b.bourse || '').slice(0, 60) || null, String(b.type || '').slice(0, 30) || null, String(b.note || '').slice(0, 300) || null);
        await actualiserCotations([s]).catch(() => {});
        return json(res, 201, { ok: true, suivis: suivis() });
      }
      const ds = sous.match(/^suivis\/([^/]+)$/);
      if (m === 'DELETE' && ds) {
        raw.prepare('DELETE FROM bourse_suivis WHERE symbole=?').run(decodeURIComponent(ds[1]));
        return json(res, 200, { ok: true, suivis: suivis() });
      }
      // Convictions
      if (m === 'GET' && sous === 'convictions') return json(res, 200, { convictions: convictions(), copie_suivi: suiviDir ? join(suiviDir, 'argent-bourse', 'convictions.md') : null });
      if (m === 'POST' && sous === 'convictions') {
        const v = validerConviction(await corps());
        if (v.erreur) return json(res, 400, { error: v.erreur });
        raw.prepare('INSERT INTO bourse_convictions (theme, texte, horizon, force, actif) VALUES (?,?,?,?,?)').run(v.c.theme, v.c.texte, v.c.horizon, v.c.force, v.c.actif);
        copierDansSuivi();
        return json(res, 201, { ok: true, convictions: convictions() });
      }
      const dc = sous.match(/^convictions\/(\d+)$/);
      if (m === 'PUT' && dc) {
        const v = validerConviction(await corps());
        if (v.erreur) return json(res, 400, { error: v.erreur });
        const r = raw.prepare(`UPDATE bourse_convictions SET theme=?, texte=?, horizon=?, force=?, actif=?, maj_le=CURRENT_TIMESTAMP WHERE id=?`).run(v.c.theme, v.c.texte, v.c.horizon, v.c.force, v.c.actif, Number(dc[1]));
        if (!r.changes) return json(res, 404, { error: 'Conviction introuvable' });
        copierDansSuivi();
        return json(res, 200, { ok: true, convictions: convictions() });
      }
      if (m === 'DELETE' && dc) {
        raw.prepare('DELETE FROM bourse_convictions WHERE id=?').run(Number(dc[1]));
        copierDansSuivi();
        return json(res, 200, { ok: true, convictions: convictions() });
      }
      // Radar et actualités
      if (m === 'GET' && sous === 'radar') return json(res, 200, radar());
      if (m === 'POST' && sous === 'radar/actualiser') { const r = await actualiserRadar(); return json(res, 200, { ...r, radar: radar() }); }
      if (m === 'GET' && sous === 'actualites') return json(res, 200, { actualites: await actualites() });
      // Conseils IA
      if (m === 'GET' && sous === 'conseils') return json(res, 200, { conseils: conseils() });
      if (m === 'POST' && sous === 'conseils') { const b = await corps(); return json(res, 202, await demanderConseils({ question: b.question })); }
      if (m === 'GET' && sous === 'conseils/apercu') {
        // Ce que l'IA recevra, pour que l’utilisateur vérifie qu'aucun montant ne part.
        const p = await resume();
        return json(res, 200, { contexte: contexteSansMontant({ portefeuille: p, convictions: convictions(), suivis: suivis(), radar: raw.prepare('SELECT * FROM bourse_radar ORDER BY date DESC').all() }) });
      }
      // Ghostfolio
      if (m === 'GET' && sous === 'ghostfolio') return json(res, 200, { ...(await gf.sante()), url_publique: conf().ghostfolio.url_publique || null });
      if (m === 'POST' && sous === 'ghostfolio/relier') {
        const r = await gf.initialiser();
        // Le carnet déjà saisi part dans Ghostfolio, pour ne rien ressaisir.
        const envoi = await versGhostfolio(tousOps());
        return json(res, 200, { ...r, envoi });
      }
      return json(res, 404, { error: 'Route bourse inconnue' });
    } catch (e) {
      const code = Number.isInteger(e.code) ? e.code : (e instanceof SyntaxError ? 400 : 500);
      return json(res, code, { error: e instanceof SyntaxError ? 'JSON invalide' : e.message });
    }
  }

  return { handle, demarrer, arreter, demanderConseils, actualiserRadar, actualiserCotations, resume, contexte: async () => contexteSansMontant({ portefeuille: await resume(), convictions: convictions(), suivis: suivis(), radar: raw.prepare('SELECT * FROM bourse_radar ORDER BY date DESC').all() }) };
}
