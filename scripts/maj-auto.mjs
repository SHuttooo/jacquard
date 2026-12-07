// Redémarrages automatiques HORS NOYAU, décidés par l'hôte du NAS (deploy/nas/maj.sh auto, chaque minute).
// Demande de l’utilisateur (26/11, 23h20) : ne plus avoir à écrire « go redémarrage » ; le noyau garde sa phrase.
//
// Une passe = une décision (fonction pure « decider », testée seule) :
//   rien / attendre   rien à faire maintenant (à jour, regroupement des commits, Jacquard occupé, annonce en cours…)
//   bloque            redémarrage laissé à l’utilisateur (noyau changé, historique réécrit, dernier essai en échec)
//   annoncer          annonce diffusée (bandeau + notification) ; le redémarrage suit après annonce_s
//   annuler           annonce retirée (nouveau commit, activité reprise, coupé)
//   redemarrer        l'hôte sauvegarde la base, redémarre le conteneur et contrôle la santé (maj.sh)
// L'état vit côté hôte (dossier hote/auto, hors de portée des agents) ; un résumé est publié dans
// data/deploiements/auto.json pour Réglages › Versions.
import { readFileSync, writeFileSync, existsSync, renameSync, copyFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';

export const AUTO_DEFAUT = {
  // Lots (L’utilisateur, 26/11 23h26 : « par lots, mais pas trop non plus ») : on redémarre quand
  //   (a) au moins fusions_min fusions en attente ET master immobile depuis stable_s, ou
  //   (b) la plus ancienne fusion en attente a plus de attente_max_s, ou
  //   (c) le lot atteint fusions_max (plafond : jamais un énorme lot).
  // Seules comptent les fusions qui demandent un redémarrage (pas web/, docs, tests : rechargés à chaud ou sans effet).
  fusions_min: 3,
  stable_s: 600,
  attente_max_s: 2700,
  fusions_max: 8,
  annonce_s: 120,             // annonce ~2 min avant
  attente_calme_max_s: 3600,  // au-delà, on redémarre même si une conversation tourne encore (dit dans l'annonce)
  activite_fraiche_s: 180,    // activite.json plus vieux que ça (ou absent) = calme inconnu = comme occupé
  phase_max_s: 900,           // un redémarrage « en cours » depuis plus longtemps est considéré interrompu
};

const s = ms => Math.round(ms / 1000);

// Résumé lisible des commits arrivés (sujets des fusions/commits de premier niveau, les plus récents d'abord).
export function resumeCommits(lignes, max = 5) {
  const l = (lignes || []).map(x => String(x).replace(/^[0-9a-f]{7,40}\s+/, '').replace(/^Merge branch '([^']+)'.*$/, '$1').trim()).filter(Boolean);
  if (!l.length) return 'mise à jour';
  return l.slice(0, max).join(' ; ') + (l.length > max ? ` (+${l.length - max})` : '');
}

/**
 * @param {object} p
 *  maintenant (ms), actif (bool), enService (commit ou null), head, ancetre (enService ancêtre de head ?),
 *  noyau (fichiers du noyau changés), occupe (nombre de choses en cours, null = inconnu), activiteAge (s, null = absent),
 *  promotionEnCours (texte ou null), resume (texte), etat (état précédent), conf (AUTO_DEFAUT surchargé)
 * @returns {{ action: string, raison: string, etat: object, annonce?: object }}
 */
export function decider(p) {
  const c = { ...AUTO_DEFAUT, ...(p.conf || {}) };
  const t = p.maintenant;
  const e = { ...(p.etat || {}) };
  const sortie = (action, raison, extra = {}) => ({ action, raison, etat: e, ...extra });
  const retirerAnnonce = raison => { const a = e.annonce; e.annonce = null; return a ? sortie('annuler', raison, { annonce: { ...a, etat: 'annulee', raison } }) : null; };

  if (!p.actif) return retirerAnnonce('redémarrages automatiques coupés') || sortie('rien', 'redémarrages automatiques coupés (redemarrage_auto: inactif dans config/local.yaml)');
  // Verrou logique : un redémarrage déjà lancé (même passe interrompue) n'est jamais relancé avant phase_max_s.
  if (e.phase && t - e.phase.le < c.phase_max_s * 1000) return sortie('rien', `redémarrage déjà en cours depuis ${s(t - e.phase.le)} s`);
  if (e.phase) e.phase = null;
  if (p.promotionEnCours) return sortie('attendre', `une mise à jour lancée depuis Réglages est en cours (${p.promotionEnCours})`);
  if (!p.enService) return sortie('rien', 'commit en service inconnu (Jacquard n’a pas encore écrit data/deploiements/demarre.json)');
  if (p.head === p.enService) {
    const a = retirerAnnonce('déjà en service');
    e.head_vu = p.head; e.depuis = null; e.attente_calme_depuis = null; e.bloque = null;
    return a || sortie('rien', 'à jour');
  }
  if (e.echec_head && e.echec_head === p.head) return retirerAnnonce('dernier essai en échec') || sortie('bloque', `le dernier redémarrage automatique vers ${p.head.slice(0, 8)} a échoué : à relancer par l’utilisateur (maj.sh auto --forcer)`);
  if (!p.ancetre) return retirerAnnonce('historique réécrit') || sortie('bloque', `la version en service ${p.enService.slice(0, 8)} n’est pas un ancêtre de master ${p.head.slice(0, 8)} (retour arrière ou réécriture) : à décider par l’utilisateur`);
  if ((p.noyau || []).length) {
    e.bloque = { head: p.head, noyau: p.noyau };
    return retirerAnnonce('le noyau a changé') || sortie('bloque', `le noyau a changé (${p.noyau.join(', ')}) : redémarrage laissé à l’utilisateur (sa phrase : Réglages › Versions ou maj.sh noyau, puis maj.sh auto --forcer)`);
  }
  e.bloque = null;
  // Rien qui demande un redémarrage (interface web/, docs, tests…) : déjà pris à chaud, on ne redémarre pas.
  const lot = p.lot || { n: 0 };
  if (!p.besoin || !lot.n) { e.head_vu = p.head; return retirerAnnonce('plus rien qui demande un redémarrage') || sortie('rien', 'changements sans redémarrage (interface, docs, tests) : rien à faire'); }
  if (e.head_vu !== p.head) { e.head_vu = p.head; if (e.annonce) Object.assign(e.annonce, { head: p.head, resume: p.resume || e.annonce.resume }); }
  const age = lot.plus_ancien ? t - lot.plus_ancien : 0, stable = lot.head ? t - lot.head : 0;
  const pourquoi = lot.n >= c.fusions_max ? `plafond de ${c.fusions_max} fusions atteint`
    : age >= c.attente_max_s * 1000 ? `la plus ancienne fusion attend depuis ${Math.round(age / 60000)} min`
    : lot.n >= c.fusions_min && stable >= c.stable_s * 1000 ? `${lot.n} fusions et master immobile depuis ${Math.round(stable / 60000)} min` : null;
  if (!pourquoi && !e.annonce) return sortie('attendre', `lot de ${lot.n} fusion(s) en attente (plus ancienne : ${Math.round(age / 60000)} min, master immobile depuis ${Math.round(stable / 60000)} min) : redémarrage à ${c.fusions_min} fusions + ${c.stable_s / 60} min de calme sur master, ou à ${c.attente_max_s / 60} min d’attente, ou à ${c.fusions_max} fusions`);
  // Calme : rien en cours, et un relevé d'activité récent (sinon on ne sait pas : comme occupé).
  const calme = p.occupe === 0 && p.activiteAge != null && p.activiteAge <= c.activite_fraiche_s;
  let force = false;
  if (calme) e.attente_calme_depuis = null;
  else {
    e.attente_calme_depuis = e.attente_calme_depuis || t;
    const attendu = t - e.attente_calme_depuis;
    const pourquoi = p.occupe == null || p.activiteAge == null || p.activiteAge > c.activite_fraiche_s ? 'activité de Jacquard inconnue' : `${p.occupe} travail(s) en cours`;
    if (attendu < c.attente_calme_max_s * 1000) {
      if (e.annonce && !e.annonce.force) return retirerAnnonce(`Jacquard s’est remis au travail (${pourquoi}) : redémarrage repoussé`);
      if (!e.annonce) return sortie('attendre', `${pourquoi} : attente d’un moment calme (${s(attendu)} s sur ${c.attente_calme_max_s})`);
    } else force = true;
    if (e.annonce) force = e.annonce.force || force;
  }
  if (!e.annonce) {
    e.annonce = { id: `auto-${t}`, etat: 'annonce', le: new Date(t).toISOString(), a: new Date(t + c.annonce_s * 1000).toISOString(), de: p.enService, head: p.head, force,
      resume: p.resume || 'mise à jour', lot: lot.n, pourquoi, raison: force ? `une conversation tourne toujours après ${c.attente_calme_max_s / 60 | 0} min d’attente : redémarrage quand même` : null };
    return sortie('annoncer', `annonce : redémarrage vers ${p.head.slice(0, 8)} dans ${c.annonce_s} s${force ? ' (forcé)' : ''}`, { annonce: e.annonce });
  }
  if (t < new Date(e.annonce.a).getTime()) return sortie('attendre', `annonce en cours : redémarrage dans ${s(new Date(e.annonce.a).getTime() - t)} s`);
  e.phase = { nom: 'redemarrage', le: t, head: p.head, de: p.enService, annonce: e.annonce.id };
  return sortie('redemarrer', `redémarrage vers ${p.head.slice(0, 8)} (depuis ${p.enService.slice(0, 8)})${e.annonce.force ? ', forcé après attente' : ''}`, { annonce: { ...e.annonce, etat: 'redemarrage' } });
}

// ---------- Fichiers ----------
export const lireJson = (f, defaut = null) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return defaut; } };
export function ecrireJson(f, v) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f + '.tmp', JSON.stringify(v, null, 1)); renameSync(f + '.tmp', f); }

// Résumé publié pour l'interface (Réglages › Versions) : dernier passage, statut, historique des redémarrages auto.
export function publier(fichier, { actif, action, raison, enService, head, annonce = null, evenement = null }) {
  const p = lireJson(fichier, {}) || {};
  const n = { ...p, actif: !!actif, dernier_passage: new Date().toISOString(), action, message: raison, en_service: enService || null, head: head || null };
  if (annonce) n.annonce = annonce;
  else if (['rien', 'bloque'].includes(action) && p.annonce && ['annonce'].includes(p.annonce.etat)) n.annonce = { ...p.annonce, etat: 'annulee' };
  if (evenement) n.historique = [evenement, ...(p.historique || [])].slice(0, 30);
  ecrireJson(fichier, n);
  return n;
}

// Retour arrière après un redémarrage automatique en échec (conteneur arrêté par maj.sh avant l'appel) :
// les commits arrivés sont gardés sur une branche auto-echec-<ts>, master revient au commit d'avant (reset --keep :
// jamais de modification locale écrasée), et la base sauvegardée juste avant est remise au prochain démarrage par le
// mécanisme existant (data/deploiements/restaurer.json → restaurationEnAttente : la base d'après est gardée de côté).
export function retourArriere({ git, dataDir, sauvegarde, de, head, ts }) {
  const fait = [];
  git(['branch', '-f', `auto-echec-${ts}`, head]); fait.push(`commits gardés sur la branche auto-echec-${ts} (${head.slice(0, 8)})`);
  git(['reset', '--keep', de]); fait.push(`master revenu à ${de.slice(0, 8)}`);
  if (sauvegarde && existsSync(sauvegarde)) {
    ecrireJson(join(dataDir, 'deploiements', 'restaurer.json'), { fichier: sauvegarde, id: `auto-${ts}` });
    fait.push(`base remise au démarrage depuis ${sauvegarde.split(/[\\/]/).pop()}`);
  } else fait.push('pas de sauvegarde de la base : base laissée telle quelle');
  return fait;
}

export const fichiersAuto = dataDir => ({ dir: join(dataDir, 'deploiements'), demarre: join(dataDir, 'deploiements', 'demarre.json'), activite: join(dataDir, 'deploiements', 'activite.json'),
  annonce: join(dataDir, 'deploiements', 'annonce.json'), publie: join(dataDir, 'deploiements', 'auto.json') });
