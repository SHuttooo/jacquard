// Mode absent de l’utilisateur (fiche 11, 07/12) :
//   - Réglage explicite (« je suis absent jusqu'à … », API + interface) ou détecté sur une phrase de l’utilisateur
//     dans la conversation (« je suis absent », « je dors », « je ne suis pas dispo jusqu'à… »).
//   - Pendant l'absence : aucune carte question ni choix n'est envoyée ni notifiée ; aucune notification push ne part.
//     Seules les actions qui exigent son accord écrit (envoi, suppression, argent, noyau, mise en service) sont mises
//     de côté et présentées à son retour (manuel, phrase de retour, ou heure atteinte).
import { choixIrremediable } from './decision.mjs';

export const MODES_ABSENCE = {
  '1h': 'pendant 1 h',
  '2h': 'pendant 2 h',
  ce_soir: 'jusqu’à 20 h',
  demain8h: 'jusqu’à demain 8 h',
  toujours: 'jusqu’à mon retour',
};

const TYPES_ACCORD_ECRIT = new Set(['envoi', 'suppression', 'permission', 'accord']);

/** Heure locale de Paris sous forme { annee, mois, jour, heure, minute }. */
export function partiesParis(d = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(d).map(x => [x.type, Number(x.value)])
  );
  return { annee: p.year, mois: p.month, jour: p.day, heure: p.hour, minute: p.minute };
}

/**
 * Convertit une heure cible à Paris (h:min, aujourd'hui ou demain) en date ISO UTC.
 * Si demain === false et que l'heure est déjà passée aujourd'hui, prend le lendemain.
 */
export function prochaineHeureParis(heure, minute = 0, { demain = false, maintenant = new Date() } = {}) {
  const h = Number(heure), m = Number(minute);
  if (!Number.isInteger(h) || h < 0 || h > 23 || !Number.isInteger(m) || m < 0 || m > 59) return null;
  const p = partiesParis(maintenant);
  const cibleMin = h * 60 + m;
  const actuMin = p.heure * 60 + p.minute;
  const decalJours = demain || cibleMin <= actuMin ? 1 : 0;
  // Estimation UTC puis correction exacte du décalage horaire Paris (CET/CEST).
  const approx = new Date(Date.UTC(p.annee, p.mois - 1, p.jour + decalJours, h, m, 0, 0));
  const vu = partiesParis(approx);
  const diffMin = (vu.heure * 60 + vu.minute) - cibleMin;
  let corr = diffMin;
  if (corr > 720) corr -= 1440;
  if (corr < -720) corr += 1440;
  const exact = new Date(approx.getTime() - corr * 60e3);
  exact.setUTCSeconds(0, 0);
  return exact.toISOString();
}

/** Calcule l'échéance ISO (ou null si « jusqu'au retour ») d'après un mode, une durée ou une heure. */
export function calculerFinAbsence({ mode = null, jusqu = null, duree_min = null } = {}, maintenant = new Date()) {
  if (duree_min != null && Number.isFinite(Number(duree_min)) && Number(duree_min) > 0) {
    return new Date(maintenant.getTime() + Math.min(Number(duree_min), 14 * 24 * 60) * 60e3).toISOString();
  }
  if (mode === 'toujours' || mode === 'retour') return null;
  if (mode === '1h') return new Date(maintenant.getTime() + 3600e3).toISOString();
  if (mode === '2h') return new Date(maintenant.getTime() + 2 * 3600e3).toISOString();
  if (mode === 'ce_soir') return prochaineHeureParis(20, 0, { maintenant });
  if (mode === 'demain8h') return prochaineHeureParis(8, 0, { demain: false, maintenant });
  if (jusqu != null && jusqu !== '' && jusqu !== 'retour' && jusqu !== 'toujours') {
    const s = String(jusqu).trim();
    const hm = /^(\d{1,2})\s*(?:h|:)\s*(\d{0,2})$/i.exec(s);
    if (hm) return prochaineHeureParis(Number(hm[1]), hm[2] ? Number(hm[2]) : 0, { maintenant });
    // datetime-local sans fuseau (ex. « 2026-12-07T18:30 ») : interprété en heure de Paris.
    const loc = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(s);
    if (loc) {
      const approx = new Date(Date.UTC(Number(loc[1]), Number(loc[2]) - 1, Number(loc[3]), Number(loc[4]), Number(loc[5]), 0, 0));
      const vu = partiesParis(approx);
      let corr = (vu.heure * 60 + vu.minute) - (Number(loc[4]) * 60 + Number(loc[5]));
      if (corr > 720) corr -= 1440;
      if (corr < -720) corr += 1440;
      return new Date(approx.getTime() - corr * 60e3).toISOString();
    }
    const ts = Date.parse(s);
    if (Number.isFinite(ts)) return new Date(ts).toISOString();
    throw new Error('jusqu : heure invalide (ex. 18:30, 18h ou date ISO)');
  }
  return null;
}

/** Formate une échéance ISO en français lisible (heure de Paris). */
export function formaterJusqu(jusqu, maintenant = new Date()) {
  if (!jusqu) return 'ton retour';
  const d = new Date(jusqu);
  if (!Number.isFinite(d.getTime())) return 'ton retour';
  const auj = partiesParis(maintenant), cible = partiesParis(d);
  const hh = String(cible.heure).padStart(2, '0'), mm = String(cible.minute).padStart(2, '0');
  const hTxt = mm === '00' ? `${hh}h` : `${hh}h${mm}`;
  if (auj.annee === cible.annee && auj.mois === cible.mois && auj.jour === cible.jour) return hTxt;
  const demain = partiesParis(new Date(maintenant.getTime() + 86400e3));
  if (demain.annee === cible.annee && demain.mois === cible.mois && demain.jour === cible.jour) return `demain ${hTxt}`;
  const dateTxt = d.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'short', day: 'numeric', month: 'short' });
  return `${dateTxt} ${hTxt}`;
}

const RE_CONTEXTE_NON_DIRECT = /^(?:si\b|quand\b|lorsque\b|ajoute\b|code\b|coder\b|teste\b|tester\b|r[èe]gle\b|fiche\b|mode\b|pour\s+le\s+mode\b)/i;

/**
 * Détecte une phrase directe de l’utilisateur annonçant son absence (« je suis absent », « je dors »,
 * « je ne suis pas dispo jusqu'à 18h »…). Ignore les questions, citations et consignes conditionnelles.
 */
export function detecterAbsencePhrase(texte, maintenant = new Date()) {
  const brut = String(texte || '').replace(/\s+/g, ' ').trim();
  if (!brut || brut.length > 400 || /\?\s*$/.test(brut)) return null;
  if (RE_CONTEXTE_NON_DIRECT.test(brut)) return null;
  // Ne pas déclencher sur une phrase citée entre guillemets (« je suis absent »).
  const sansCitations = brut.replace(/«[^»]*»|"[^"]*"/g, ' ').replace(/\s+/g, ' ').trim();
  if (!sansCitations) return null;

  const reAbsence = /(?:^|(?:salut|bonjour|bonsoir|coucou|ok|merci|bonne\s+nuit|re)[,!.:\s]+|(?:^|[.!;]\s+))(je\s+(?:suis|serai)\s+absent(?:e)?|je\s+m['’]absente|je\s+(?:dors|vais\s+dormir|vais\s+me\s+coucher|pars\s+dormir|file\s+dormir)|je\s+(?:ne\s+)?suis\s+(?:pas|plus)\s+dispo(?:nible)?|je\s+suis\s+indisponible|ne\s+me\s+d[ée]range\s+pas(?:\s+(?:jusqu['’]?[àa]|pendant|pour))|(?:pas\s+dispo(?:nible)?|absent(?:e)?)\s+(?:jusqu['’]?[àa]|pendant|pour))/iu;
  const m = reAbsence.exec(sansCitations);
  if (!m) return null;
  // Vérifier qu'il n'y a pas de conditionnel juste avant l'expression.
  const avant = sansCitations.slice(0, m.index).trim();
  if (/\b(?:si|quand|lorsque|pour|qu['’]est-ce|comment|faut|fais|ajoute|code|coder|teste)\b$/i.test(avant)) return null;

  const suite = sansCitations.slice(m.index);
  let jusqu = null;
  const mDemain = /jusqu['’]?[àa]\s+demain(?:\s+[àa]?\s*(\d{1,2})\s*(?:h|:)\s*(\d{0,2}))?/i.exec(suite);
  const mHeure = !mDemain && /jusqu['’]?[àa]\s+(\d{1,2})\s*(?:h|:)\s*(\d{0,2})/i.exec(suite);
  const mDuree = !mDemain && !mHeure && /(?:pendant|pour)\s+(\d{1,2})\s*(h(?:eures?)?|min(?:utes?)?)/i.exec(suite);

  if (mDemain) {
    const h = mDemain[1] ? Number(mDemain[1]) : 8;
    const min = mDemain[2] ? Number(mDemain[2]) : 0;
    jusqu = prochaineHeureParis(h, min, { demain: true, maintenant });
  } else if (mHeure) {
    jusqu = prochaineHeureParis(Number(mHeure[1]), mHeure[2] ? Number(mHeure[2]) : 0, { demain: false, maintenant });
  } else if (mDuree) {
    const n = Number(mDuree[1]);
    const estMin = /^min/i.test(mDuree[2]);
    if (n > 0) jusqu = calculerFinAbsence({ duree_min: estMin ? n : n * 60 }, maintenant);
  } else if (/dors|dormir|coucher/i.test(m[1])) {
    jusqu = prochaineHeureParis(8, 0, { demain: false, maintenant });
  }

  return { absent: true, jusqu, raison: m[1].trim(), extrait: suite.slice(0, 120) };
}

/** Détecte une phrase directe de retour (« je suis de retour », « je suis revenu », « je suis là », « je suis dispo »). */
export function detecterRetourPhrase(texte) {
  const brut = String(texte || '').replace(/\s+/g, ' ').trim();
  if (!brut || brut.length > 300 || /\?\s*$/.test(brut)) return null;
  if (RE_CONTEXTE_NON_DIRECT.test(brut)) return null;
  const sansCitations = brut.replace(/«[^»]*»|"[^"]*"/g, ' ').replace(/\s+/g, ' ').trim();
  if (!sansCitations) return null;
  const reRetour = /(?:^|(?:salut|bonjour|bonsoir|coucou|re|ok|c['’]est\s+bon)[,!.:\s]+)(je\s+suis\s+(?:de\s+retour|revenu(?:e)?|rentr[ée](?:e)?|l[àa]|dispo(?:nible)?|r[ée]veill[ée](?:e)?)|je\s+ne\s+suis\s+plus\s+absent(?:e)?|me\s+revoil[àa])\b/iu;
  const m = reRetour.exec(sansCitations);
  if (!m) return null;
  // Ne pas confondre avec « je suis pas dispo »
  if (/pas\s+dispo/i.test(sansCitations)) return null;
  return { retour: true, extrait: m[1].trim() };
}

/**
 * Une action exige-t-elle l'accord écrit de l’utilisateur (mise de côté pour son retour en mode absent) ?
 * Couvre : envoi, suppression, argent, noyau, mise en service, accords du garde (permission/suppression), type accord.
 */
export function actionExigeAccordEcrit(spec = {}) {
  if (!spec || typeof spec !== 'object') return false;
  if (TYPES_ACCORD_ECRIT.has(String(spec.type || ''))) return true;
  if (spec.irremediable === true || spec.differee === true) return true;
  const texte = [spec.titre, spec.question, spec.detail, spec.phrase].filter(Boolean).join(' \n ');
  if (!texte) return false;
  return choixIrremediable({ question: texte, options: spec.options });
}

/** Stockage SQLite du mode absent et de la file des accords mis de côté pour le retour. */
export function creerAbsence(raw, { maintenant = () => new Date(), surRetour = null } = {}) {
  raw.exec(`CREATE TABLE IF NOT EXISTS absence_utilisateur (
    user_id TEXT PRIMARY KEY,
    actif INTEGER NOT NULL DEFAULT 0,
    jusqu TEXT,
    depuis TEXT,
    raison TEXT,
    source TEXT
  )`);
  raw.exec(`CREATE TABLE IF NOT EXISTS absence_retour (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    demande_id INTEGER,
    cle TEXT,
    type TEXT NOT NULL,
    titre TEXT NOT NULL,
    thread_id TEXT,
    project_id TEXT,
    cree_le TEXT NOT NULL,
    presentee_le TEXT
  )`);

  const aTableDemandes = () => {
    try { return !!raw.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='demandes'`).get(); } catch { return false; }
  };

  function listerMisesDeCote(userId, { seulementEnAttente = true } = {}) {
    const uid = String(userId || 'proprio');
    const rows = raw.prepare(
      `SELECT * FROM absence_retour WHERE user_id = ?${seulementEnAttente ? ' AND presentee_le IS NULL' : ''} ORDER BY id ASC`
    ).all(uid);
    if (!rows.length || !aTableDemandes()) return rows;
    return rows.filter(r => {
      if (!r.demande_id && !r.cle) return true;
      const d = r.demande_id
        ? raw.prepare(`SELECT statut FROM demandes WHERE id = ?`).get(r.demande_id)
        : raw.prepare(`SELECT statut FROM demandes WHERE cle = ?`).get(r.cle);
      return !d || d.statut === 'ouverte';
    });
  }

  function terminer(userId, { auto = false } = {}) {
    const uid = String(userId || 'proprio');
    const etait = raw.prepare(`SELECT actif FROM absence_utilisateur WHERE user_id = ?`).get(uid);
    const nowIso = maintenant().toISOString();
    raw.prepare(`INSERT OR REPLACE INTO absence_utilisateur(user_id, actif, jusqu, depuis, raison, source) VALUES (?, 0, NULL, NULL, NULL, NULL)`).run(uid);
    const mises = listerMisesDeCote(uid, { seulementEnAttente: true });
    if (mises.length) {
      raw.prepare(`UPDATE absence_retour SET presentee_le = ? WHERE user_id = ? AND presentee_le IS NULL`).run(nowIso, uid);
    }
    const res = { actif: false, jusqu: null, depuis: null, raison: null, source: null, retour: !!etait?.actif, auto, mises_de_cote: mises };
    if (etait?.actif && surRetour) {
      try { surRetour({ userId: uid, auto, mises_de_cote: mises }); } catch {}
    }
    return res;
  }

  function lire(userId = 'proprio') {
    const uid = String(userId || 'proprio');
    const r = raw.prepare(`SELECT actif, jusqu, depuis, raison, source FROM absence_utilisateur WHERE user_id = ?`).get(uid);
    if (!r || !r.actif) {
      return { actif: false, jusqu: null, depuis: null, raison: null, source: null, mises_de_cote: listerMisesDeCote(uid, { seulementEnAttente: true }) };
    }
    if (r.jusqu && Date.parse(r.jusqu) <= maintenant().getTime()) {
      return terminer(uid, { auto: true });
    }
    return {
      actif: true,
      jusqu: r.jusqu || null,
      depuis: r.depuis || null,
      raison: r.raison || null,
      source: r.source || null,
      mises_de_cote: listerMisesDeCote(uid, { seulementEnAttente: true }),
    };
  }

  function activer(userId = 'proprio', { mode = null, jusqu = null, duree_min = null, raison = null, source = 'reglage' } = {}) {
    const uid = String(userId || 'proprio');
    const now = maintenant();
    const fin = calculerFinAbsence({ mode, jusqu, duree_min }, now);
    if (fin && Date.parse(fin) <= now.getTime()) throw new Error('jusqu : cette heure est déjà passée');
    raw.prepare(`INSERT OR REPLACE INTO absence_utilisateur(user_id, actif, jusqu, depuis, raison, source) VALUES (?, 1, ?, ?, ?, ?)`)
      .run(uid, fin, now.toISOString(), raison ? String(raison).slice(0, 120) : null, String(source || 'reglage').slice(0, 40));
    return lire(uid);
  }

  function mettreDeCote(userId = 'proprio', spec = {}) {
    const uid = String(userId || 'proprio');
    if (!lire(uid).actif) return { mis_de_cote: false, total: 0 };
    const cle = spec.cle ? String(spec.cle) : null;
    const demandeId = spec.demande_id != null ? Number(spec.demande_id) : null;
    const deja = (cle && raw.prepare(`SELECT id FROM absence_retour WHERE user_id = ? AND cle = ? AND presentee_le IS NULL`).get(uid, cle))
      || (demandeId && raw.prepare(`SELECT id FROM absence_retour WHERE user_id = ? AND demande_id = ? AND presentee_le IS NULL`).get(uid, demandeId));
    if (deja) return { mis_de_cote: true, id: deja.id, deja: true, total: listerMisesDeCote(uid, { seulementEnAttente: true }).length };
    const ins = raw.prepare(`INSERT INTO absence_retour(user_id, demande_id, cle, type, titre, thread_id, project_id, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(uid, demandeId, cle, String(spec.type || 'accord'), String(spec.titre || '').slice(0, 300), spec.thread_id || null, spec.project_id || null, maintenant().toISOString());
    return { mis_de_cote: true, id: Number(ins.lastInsertRowid), deja: false, total: listerMisesDeCote(uid, { seulementEnAttente: true }).length };
  }

  function verifierEcheances() {
    const actifs = raw.prepare(`SELECT user_id, jusqu FROM absence_utilisateur WHERE actif = 1 AND jusqu IS NOT NULL`).all();
    const nowMs = maintenant().getTime();
    const retours = [];
    for (const a of actifs) {
      if (Date.parse(a.jusqu) <= nowMs) retours.push({ user_id: a.user_id, ...terminer(a.user_id, { auto: true }) });
    }
    return retours;
  }

  return {
    lire,
    estAbsent: (userId = 'proprio') => lire(userId).actif,
    activer,
    terminer,
    mettreDeCote,
    listerMisesDeCote,
    verifierEcheances,
  };
}
