// Suite complète de la nuit (02/12/2026, point 12 du plan « Évolution autonome ») : une fois par nuit, le Pilote Évolution
// passe TOUS les tests de « npm test » sur le worktree next (scripts/suite-nuit.mjs, un script après l'autre), sous le
// verrou commun des charges lourdes (lancerProc du Pilote → scripts/lourd.sh sur le NAS). Il compare la liste des rouges
// à celle de la nuit précédente (donnees/evolution/suite-nuit.json) : chaque NOUVEAU rouge devient une fiche « gênant »
// (nom du test + 40 lignes de sortie) ; rien si c'est identique.
//
// Règles : seulement entre suite_nuit.heure et suite_nuit.fin (Paris, 4 h → 6 h par défaut) ; jamais si un lot du Pilote
// est en cours ; NAS occupé (lourd.sh abandonne) → nouvel essai au tick suivant, tant qu'on est dans la fenêtre ; une
// seule suite réussie par nuit. Réglages : config/jacquard.yaml › evolution.suite_nuit { actif, heure, fin, delai_h }.
//
// « a_resoudre » : les rouges apparus une nuit et toujours rouges depuis (la mise en service seule, si elle est activée,
// ne part jamais tant que cette liste n'est pas vide).
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';

// Coupée par défaut dans le code (un test qui crée un Pilote ne lance jamais la vraie suite) ; activée par jacquard.yaml.
export const SUITE_NUIT_DEFAUT = { actif: false, heure: 4, fin: 6, delai_h: 3, delai_test_s: 900 };
export const FICHIER_SUITE = 'suite-nuit.json';

export function reglageSuiteNuit(x = {}) {
  const r = { ...SUITE_NUIT_DEFAUT, ...(x && typeof x === 'object' ? x : {}) };
  const h = Number(r.heure), f = Number(r.fin);
  return { ...r, actif: r.actif === true, heure: h >= 0 && h < 24 ? h : 4, fin: f > 0 && f <= 24 ? f : 6, delai_h: Number(r.delai_h) > 0 ? Number(r.delai_h) : 3 };
}
export const dateParisDe = t => { const p = Object.fromEntries(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(t)).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}`; };
export const heureParisDe = t => parseInt(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', hour12: false }).format(new Date(t)), 10) % 24;

/** Faut-il lancer la suite maintenant ? Pur. → { ok } ou { ok: false, raison } */
export function doitLancer({ reglage, heure, date, etat = null, lotsEnCours = 0, enCours = false, boucleActive = true }) {
  const r = reglageSuiteNuit(reglage);
  if (!r.actif) return { ok: false, raison: 'suite de la nuit coupée (evolution.suite_nuit.actif)' };
  if (!boucleActive) return { ok: false, raison: 'boucle Évolution coupée' };
  if (enCours) return { ok: false, raison: 'suite déjà en cours' };
  if (!(heure >= r.heure && heure < r.fin)) return { ok: false, raison: `hors fenêtre (${r.heure} h → ${r.fin} h)` };
  if (etat?.date === date && ['fini', 'en_cours', 'erreur'].includes(etat.statut)) return { ok: false, raison: etat.statut === 'erreur' ? 'en erreur cette nuit (voir le journal) : nouvel essai la nuit prochaine' : 'déjà passée cette nuit' };
  if (lotsEnCours > 0) return { ok: false, raison: `${lotsEnCours} lot(s) du Pilote en cours : la suite attend` };
  return { ok: true };
}

/** Nouveaux rouges : ceux d'aujourd'hui absents de la nuit précédente (et des échecs connus). Pur. */
export function comparerRouges({ avant = null, rouges = [], connus = [] }) {
  const k = new Set([...(avant?.rouges || []).map(x => x.test), ...connus]);
  const nouveaux = rouges.filter(x => !k.has(x.test));
  const encore = new Set(rouges.map(x => x.test));
  const a_resoudre = [...new Set([...(avant?.a_resoudre || []).filter(t => encore.has(t)), ...nouveaux.map(x => x.test)])];
  return { nouveaux, a_resoudre, identique: !nouveaux.length && (avant?.rouges || []).length === rouges.length };
}

/** Échecs déjà connus de master (config/tests-connus.yaml › echecs_connus), sans dépendance YAML. Pur. */
export function lireConnus(texte) {
  const l = []; let dedans = false;
  for (const ligne of String(texte || '').split(/\r?\n/)) {
    if (/^echecs_connus\s*:/.test(ligne)) { dedans = true; continue; }
    if (/^\S/.test(ligne) && !/^#/.test(ligne)) dedans = false;
    const m = dedans && ligne.match(/^\s+-\s*['"]?([^'"#\s]+)/);
    if (m) l.push(m[1]);
  }
  return l;
}

/**
 * lancerProc(cmd, args, { cwd, delai_s, nom }) → Promise<{ code, sortie, occupe? }> (celui du Pilote : lourd.sh sur le NAS).
 * signaler({ titre, constat, gravite, signal }) → fiche Évolution. etatLire / etatEcrire : table evolution_etat du Pilote.
 */
export function createSuiteNuit({ root, lancerProc, etatLire, etatEcrire, reglage = () => ({}), dossierNext = () => join(root, 'data', 'jacquard-next'),
  dossierEvolution = () => null, signaler = () => null, lotsEnCours = () => 0, boucleActive = () => true, maintenant = () => Date.now(), journal = () => {},
  connusEnService = null }) {
  let enCours = null;
  // Échecs tolérés lus dans la version EN SERVICE (03/12, noyau) : jamais dans next, qu'un lot pourrait avoir modifié.
  const lireConnusEnService = connusEnService || (() => {
    try { return execFileSync('git', ['show', 'HEAD:config/tests-connus.yaml'], { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 }); }
    catch { return ''; }
  });
  // Démarrage (03/12) : un « en_cours » laissé par un processus précédent (redémarrage pendant la suite) devient
  // « interrompu », relançable dans la fenêtre ; il ne bloque plus la suite de cette nuit ni la mise en service seule.
  try {
    const e0 = etatLire('suite_nuit');
    if (e0?.statut === 'en_cours') { etatEcrire('suite_nuit', { ...e0, statut: 'interrompu', note: 'suite interrompue par un redémarrage de Jacquard : relancée au prochain passage dans la fenêtre' }); journal('Pilote Évolution : suite de la nuit interrompue par un redémarrage (relançable)'); }
  } catch {}
  const fichierRef = () => { const d = dossierEvolution(); return d ? join(d, FICHIER_SUITE) : null; };
  const lireRef = () => { const f = fichierRef(); try { return f && existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; } catch { return null; } };

  async function lancer(date) {
    const r = reglageSuiteNuit(reglage()), dir = r.dossier || dossierNext();
    const sortie = join(dossierEvolution() || join(root, 'data'), `suite-nuit-${date}.resultat.json`);
    try { mkdirSync(dirname(sortie), { recursive: true }); rmSync(sortie, { force: true }); } catch {}
    etatEcrire('suite_nuit', { ...(etatLire('suite_nuit') || {}), date, statut: 'en_cours', debut: new Date(maintenant()).toISOString() });
    journal(`Pilote Évolution : suite complète de la nuit lancée sur next (${dir})`);
    const p = await lancerProc(process.execPath, ['--no-warnings', join(root, 'scripts', 'suite-nuit.mjs'), '--dir', dir, '--sortie', sortie, '--delai', String(r.delai_test_s)],
      { cwd: dir, delai_s: r.delai_h * 3600, nom: 'Pilote Évolution : suite complète de la nuit' });
    if (p?.occupe) { etatEcrire('suite_nuit', { ...(etatLire('suite_nuit') || {}), date, statut: 'occupe', note: 'NAS occupé par une autre charge lourde : nouvel essai au prochain passage' }); return null; }
    let res = null; try { res = JSON.parse(readFileSync(sortie, 'utf8')); } catch {}
    if (!res) {
      etatEcrire('suite_nuit', { ...(etatLire('suite_nuit') || {}), date, statut: 'erreur', erreur: String(p?.sortie || 'pas de résultat').split(/\r?\n/).filter(Boolean).slice(-3).join(' | ').slice(0, 400) });
      journal('Pilote Évolution : suite de la nuit sans résultat (voir etat().suite_nuit)');
      return null;
    }
    const avant = lireRef();
    let connus = []; try { connus = lireConnus(lireConnusEnService()); } catch {}
    const c = comparerRouges({ avant, rouges: res.rouges || [], connus });
    // Rouges hors échecs connus (en service) : la suite n'est « verte » pour la mise en service seule que si cette liste est vide.
    const horsConnus = (res.rouges || []).map(x => x.test).filter(t => !connus.includes(t));
    const fiches = [];
    for (const x of c.nouveaux) {
      try {
        const f = signaler({ titre: `Suite de la nuit : ${x.test} est rouge sur next`, gravite: 'genant', signal: `suite-nuit:${x.test}`,
          constat: `Nouveau rouge de la suite complète du ${date} (commit next ${String(res.commit || '?').slice(0, 10)}, code ${x.code}, ${x.duree_s} s) ; vert la nuit précédente. 40 dernières lignes :\n${x.fin}`,
          proposition: `Relancer « node --no-warnings ${x.test} » dans next, trouver le commit qui l'a cassé, corriger hors noyau et garder le test.` });
        if (f?.fiche) fiches.push(f.fiche);
      } catch (e) { journal(`Pilote Évolution : fiche non créée pour ${x.test} (${e.message})`); }
    }
    const ref = { date, commit: res.commit, n: res.n, rouges: (res.rouges || []).map(x => ({ test: x.test, code: x.code })), a_resoudre: c.a_resoudre, debut: res.debut, fin: res.fin };
    try { const f = fichierRef(); if (f) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(ref, null, 1)); } } catch {}
    const resume = `${res.n} scripts, ${ref.rouges.length} rouge(s)${c.nouveaux.length ? `, ${c.nouveaux.length} nouveau(x) : ${c.nouveaux.map(x => x.test.replace(/^scripts\//, '')).join(', ')}` : c.identique ? ', identique à la nuit précédente' : ''}`;
    etatEcrire('suite_nuit', { date, statut: 'fini', commit: res.commit, n: res.n, rouges: ref.rouges.map(x => x.test), hors_connus: horsConnus, nouveaux: c.nouveaux.map(x => x.test), a_resoudre: c.a_resoudre, fiches, resume, fin: new Date(maintenant()).toISOString() });
    journal(`Pilote Évolution : suite de la nuit — ${resume}`);
    return ref;
  }

  /** Appelé à chaque tick du Pilote : lance la suite si c'est le moment (sans l'attendre). */
  function verifier() {
    const t = maintenant(), date = dateParisDe(t);
    const d = doitLancer({ reglage: reglage(), heure: heureParisDe(t), date, etat: etatLire('suite_nuit'), lotsEnCours: lotsEnCours(), enCours: !!enCours, boucleActive: boucleActive() });
    if (!d.ok) return d;
    enCours = lancer(date).catch(e => { etatEcrire('suite_nuit', { ...(etatLire('suite_nuit') || {}), date, statut: 'erreur', erreur: String(e.message).slice(0, 300) }); journal(`Pilote Évolution : suite de la nuit en erreur (${e.message})`); return null; })
      .finally(() => { enCours = null; });
    return { ok: true, lance: true, promesse: enCours };
  }
  function etat() {
    const e = etatLire('suite_nuit');
    return e ? { date: e.date, statut: e.statut, commit: e.commit || null, n: e.n ?? null, hors_connus: Array.isArray(e.hors_connus) ? e.hors_connus : null, resume: e.resume || e.note || e.erreur || null, nouveaux: e.nouveaux || [], a_resoudre: e.a_resoudre || [] } : null;
  }
  /** Rouges apparus une nuit et pas encore redevenus verts (pour la mise en service seule). */
  const aResoudre = () => etatLire('suite_nuit')?.a_resoudre || [];
  return { verifier, etat, aResoudre, enCours: () => enCours };
}
