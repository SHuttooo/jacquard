#!/usr/bin/env node
// Composeur Docker de Jacquard (06/12/2026) : lit et modifie les fichiers compose des services du NAS, met à jour leurs images,
// et revient en arrière tout seul si le service ne revient pas en bonne santé. Conteneur à part (jacquard-composeur,
// deploy/nas/docker-compose.yml), système en lecture seule, code monté en lecture seule, joint SEULEMENT par le gardien
// Docker (server/docker-gardien.mjs) avec un jeton, sur un réseau interne ; il parle à Docker par son propre socket-proxy
// (jacquard-composeur-proxy), jamais par le socket. Le gardien décide QUI a le droit (classes, cartes) ; le composeur
// revérifie la classe et décide COMMENT (fichier visé, validation, copie, santé, retour arrière).
//
// Règles appliquées ICI :
//   - fichier compose = celui des étiquettes du conteneur (com.docker.compose.project.config_files), un seul fichier,
//     sous /volume1/docker/apps/ ou /volume1/docker/media-stack/, jamais sous l'arbre de Jacquard, de Vaultwarden, de
//     Forgejo, des sauvegardes ou de Tailscale ; un fichier qui contient aussi un service INTERDIT n'est touché que pour le
//     service visé, les autres restent identiques (PARTAGE_INTERDIT, réglable) ;
//   - seule la section du service visé change ; il garde un mem_limit, sans le dépasser fortement ; jamais de mode
//     privilégié, de réseau / PID / IPC de l'hôte, de capacité système, de socket Docker ni de chemin système monté ;
//   - avant d'écrire : copie « <fichier>.avant-jacquard-<date> » à côté, empreinte de l'image d'avant notée, validation par
//     `docker compose config` ; après : `up -d --no-deps <service>`, attente de la santé (healthcheck, sinon 60 s en
//     marche sans redémarrage) ; sinon retour arrière automatique (copie remise / ancienne image retaguée) et rapport ;
//   - création d'un service (07/12, creer_service) : apps/<nom>/docker-compose.yml écrit par Jacquard (composeService), nom
//     de classe ordinaire, image avec sa version, réseau nas_default (externe), AUCUN port publié, mem_limit obligatoire,
//     montages sous apps/<nom>/ ; validé par `docker compose config`, lancé, attente de la santé ; sinon `down` (jamais
//     les volumes) et fichier mis de côté « .echec-jacquard-<date> » ;
//   - une seule opération à la fois ; chaque commande docker compose prend le verrou des charges lourdes (etat/lourd.lock,
//     celui de scripts/lourd.sh) et tourne en basse priorité.
import http from 'node:http';
import { lstatSync, readFileSync, writeFileSync, copyFileSync, existsSync, unlinkSync, mkdirSync } from 'node:fs';
import { posix } from 'node:path';
import { spawn } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import YAML from 'yaml';
import { classer, classeConteneur, cheminImage } from './docker-gardien.mjs';

export const RACINES = ['/volume1/docker/apps/', '/volume1/docker/media-stack/'];
// Dossiers jamais touchés (arbre de Jacquard et de ses services, coffre, forge, sauvegardes, réseau privé).
export const DOSSIERS_EXCLUS = /^\/volume1\/docker\/apps\/(jacquard[^/]*|vaultwarden[^/]*|forgejo[^/]*|backup[^/]*|tailscale[^/]*|[^/]*(?:restic|instantane|root-scripts|docker-proxy|socket-proxy|gardien|composeur)[^/]*)\//i;
// 'service-seul' : un fichier partagé avec un service INTERDIT (ex. media-stack + tailscale) est permis pour le service visé,
// les services INTERDIT devant rester identiques ; 'jamais' : un tel fichier est refusé en entier.
export const PARTAGE_INTERDIT = process.env.COMPOSEUR_PARTAGE_INTERDIT === 'jamais' ? 'jamais' : 'service-seul';
export const MASQUE = '«masqué»';
const MO = 1048576, GO = 1024 * MO;
export const PLAFOND_MEMOIRE = 8 * GO;       // jamais plus, quel que soit l'avant
export const PLAFOND_MEMOIRE_NEUF = 4 * GO;  // service qui n'avait pas de plafond
export const PLAFOND_CPUS = 4;
const CAPS_INTERDITES = /^(ALL|SYS_ADMIN|SYS_PTRACE|SYS_MODULE|SYS_RAWIO|DAC_READ_SEARCH|SYS_BOOT|MAC_ADMIN|MAC_OVERRIDE|BPF|PERFMON)$/i;
const SOURCES_INTERDITES = /^\/(?:mnt(?:\/@usb[^/]*)?|volume1(?:\/@home|\/docker(?:\/apps)?)?)\/?$|^\/(?:mnt\/@usb|volume1\/(?:@root-scripts|@instantanes|@ugvault|docker\/scripts))(?:\/|$)|(?:^|\/)(?:[^/]*(?:restic|backup|vaultwarden|forgejo|tailscale|docker-proxy|socket-proxy|gardien|composeur)|jacquard[^/]*)(?:[^/]*)(?:\/|$)|docker\.sock|(^|\/)\.ssh(\/|$)|(^|\/)secrets?(-services)?(\/|$)|^\/(etc|root|proc|sys|dev|boot|usr|lib|bin|sbin|var\/run|run)?(\/|$)|^\/volume1\/docker\/apps\/(jacquard|vaultwarden|forgejo|backup|tailscale)/i;

const erreur = (message, code = 400, extra = {}) => Object.assign(new Error(message), { code, ...extra });
/** Environnement compose (liste « A=b » ou objet) → Map nom → valeur (texte). Pur. */
export function envEnMap(e) {
  const m = new Map();
  if (Array.isArray(e)) for (const x of e) { const t = String(x); const i = t.indexOf('='); m.set(i < 0 ? t : t.slice(0, i), i < 0 ? null : t.slice(i + 1)); }
  else if (e && typeof e === 'object') for (const [k, v] of Object.entries(e)) m.set(k, v == null ? null : String(v));
  return m;
}
/** Différences d'environnement : [{ nom, avant, apres }] (undefined = absente). Pur. */
export function diffEnvironnement(avant, apres) {
  const a = envEnMap(avant), b = envEnMap(apres), out = [];
  for (const k of new Set([...a.keys(), ...b.keys()])) if (a.get(k) !== b.get(k)) out.push({ nom: k, avant: a.has(k) ? a.get(k) : undefined, apres: b.has(k) ? b.get(k) : undefined });
  return out;
}
const SECRET_ENV = /PASS|SECRET|TOKEN|KEY|PWD/i;
const valEnv = (n, v) => v === undefined ? '(absente)' : SECRET_ENV.test(n) ? '•••' : JSON.stringify(v);
export const texteDiffEnv = d => d.map(x => `${x.nom} : ${valEnv(x.nom, x.avant)} → ${valEnv(x.nom, x.apres)}`).join(' ; ');

// ---------------------------------------------------------------- Création d'un service (07/12, creer_service)
export const RACINE_SERVICES = '/volume1/docker/apps';
export const RESEAU_SERVICES = 'nas_default';
const NOM_SERVICE = /^[a-z][a-z0-9-]{1,38}[a-z0-9]$/;
const IMAGE_VERSIONNEE = /^[a-z0-9][a-z0-9._/-]*(:(?!latest$)[\w][\w.-]{0,127})(@sha256:[a-f0-9]{64})?$|^[a-z0-9][a-z0-9._/-]*@sha256:[a-f0-9]{64}$/i;
const CIBLES_INTERDITES = /docker\.sock|^\/(proc|sys|dev|etc|boot|root)(\/|$)/i;
/**
 * Compose d'un NOUVEAU service : { nom, dossier, fichier, texte, resume }, ou erreur. Écrit par Jacquard, jamais par l'agent :
 * un seul service, nom ordinaire, image versionnée, réseau nas_default (externe), aucun port publié, mem_limit, montages
 * sous apps/<nom>/, ni privilège ni capacité. Pur.
 */
export function composeService(d = {}) {
  const nom = String(d.nom || '').trim().toLowerCase();
  if (!NOM_SERVICE.test(nom)) throw erreur(`nom de service invalide « ${nom.slice(0, 60)} » : minuscules, chiffres et tirets, 3 à 40 caractères, commence par une lettre`);
  const classe = classer(nom);
  if (classe !== 'ordinaire') throw erreur(`nom « ${nom} » réservé (classe ${classe}) : un nouveau service prend un nom ordinaire`, 403);
  const dossier = posix.join(RACINE_SERVICES, nom);
  if (DOSSIERS_EXCLUS.test(dossier + '/') || SOURCES_INTERDITES.test(dossier)) throw erreur(`dossier « ${dossier} » réservé`, 403);
  if (Array.isArray(d.ports) ? d.ports.length : d.ports) throw erreur(`aucun port publié pour un service créé par Jacquard : il se joint sur le réseau ${RESEAU_SERVICES} (http://${nom}:<port>) ; un port sur le NAS est à faire par l’utilisateur`, 403);
  const image = String(d.image || '').trim();
  if (!IMAGE_VERSIONNEE.test(image)) throw erreur(`image « ${image.slice(0, 80)} » : donne-la avec sa version (ex. ghcr.io/x/y:1.2.3 ou @sha256:…), pas « latest »`);
  const mo = Number(d.memoire_mo);
  if (!(mo >= 32 && mo <= PLAFOND_MEMOIRE_NEUF / MO)) throw erreur(`memoire_mo obligatoire, de 32 à ${PLAFOND_MEMOIRE_NEUF / MO} Mo (mem_limit du service)`);
  const cpus = d.cpus == null ? null : Number(d.cpus);
  if (cpus != null && !(cpus > 0 && cpus <= PLAFOND_CPUS)) throw erreur(`cpus : de 0 à ${PLAFOND_CPUS}`);
  const env = {};
  for (const [k, v] of Object.entries(d.env || {})) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw erreur(`variable invalide : ${k}`);
    if (/[\r\n]/.test(String(v))) throw erreur(`variable ${k} : une seule ligne`);
    env[k] = String(v);
  }
  const volumes = (d.volumes || []).map(v => {
    const src = posix.normalize(posix.join(dossier, String(v?.source || '').replace(/^\/+/, '')));
    if (src !== dossier && !src.startsWith(dossier + '/')) throw erreur(`montage hors de ${dossier}/ refusé : ${v?.source}`, 403);
    const cible = posix.normalize(String(v?.cible || ''));
    if (/[:$]/.test(src + cible) || !cible.startsWith('/') || cible === '/' || CIBLES_INTERDITES.test(cible) || SOURCES_INTERDITES.test(src)) throw erreur(`montage refusé : ${cible || '(cible vide)'}`, 403);
    return `./${posix.relative(dossier, src) || '.'}:${cible}${v?.lecture_seule ? ':ro' : ''}`;
  });
  const commande = d.commande == null ? null : (Array.isArray(d.commande) ? d.commande.map(String) : String(d.commande).split(/\s+/).filter(Boolean));
  const s = {
    image, container_name: nom, restart: 'unless-stopped', mem_limit: `${mo}m`, ...(cpus != null ? { cpus } : {}),
    security_opt: ['no-new-privileges:true'], ...(commande?.length ? { command: commande } : {}),
    ...(Object.keys(env).length ? { environment: env } : {}), ...(volumes.length ? { volumes } : {}),
    networks: [RESEAU_SERVICES],
    labels: { 'jacquard.cree_par': 'jacquard', ...(d.but ? { 'jacquard.but': String(d.but).replace(/[\r\n]+/g, ' ').slice(0, 200) } : {}) },
    logging: { driver: 'json-file', options: { 'max-size': '10m', 'max-file': '2' } },
  };
  const texte = `# Service créé par Jacquard (outil docker_nas, creer_service), après l'accord de l’utilisateur.\n# Réseau ${RESEAU_SERVICES} seulement, aucun port publié ; à modifier avec modifier_compose (copie et retour arrière).\n`
    + YAML.stringify({ services: { [nom]: s }, networks: { [RESEAU_SERVICES]: { external: true } } });
  const resume = `service ${nom} : image ${image}, mem_limit ${mo}m${cpus != null ? `, cpus ${cpus}` : ''}, réseau ${RESEAU_SERVICES}, aucun port publié${volumes.length ? `, montages ${volumes.join(', ')}` : ''}${Object.keys(env).length ? `, variables ${Object.keys(env).join(', ')}` : ''}`;
  return { nom, dossier, fichier: posix.join(dossier, 'docker-compose.yml'), texte, resume };
}

// ---------------------------------------------------------------- Fonctions pures
/** « 512m », « 1.5g », « 268435456 », « 1gb » → octets ; null si absent ; NaN si illisible. */
export function octets(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  const m = /^\s*(\d+(?:\.\d+)?)\s*([kmgt]?)i?b?\s*$/i.exec(String(v));
  if (!m) return NaN;
  return Math.round(Number(m[1]) * { '': 1, k: 1024, m: MO, g: GO, t: 1024 * GO }[m[2].toLowerCase()]);
}
const memoireDe = s => octets(s?.mem_limit ?? s?.deploy?.resources?.limits?.memory);
const cpusDe = s => { const v = s?.cpus ?? s?.deploy?.resources?.limits?.cpus; return v == null || v === '' ? null : Number(v); };
const egal = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
function verifierOrdinaire(s, dossier, verifierChemin, imageModifiee) {
  if (s.privileged || s.network_mode === 'host' || s.volumes_from || s.extends || s.devices?.length || s.cap_add?.length || s.pid === 'host' || s.ipc === 'host') throw erreur('isolation insuffisante du service ordinaire', 403);
  if (imageModifiee && (!IMAGE_VERSIONNEE.test(s.image) || !/(@sha256:[a-f0-9]{64}|:v?[0-9][\w.-]*)$/i.test(s.image))) throw erreur('image figée par version ou empreinte obligatoire', 403);
  if (!(memoireDe(s) > 0 && memoireDe(s) <= PLAFOND_MEMOIRE)) throw erreur('mem_limit obligatoire ou excessif', 403);
  verifierMontages(s, dossier, verifierChemin);
}

function verifierMontages(s, dossier, verifierChemin) {
  for (const v of s.volumes || []) {
    if (typeof v === 'string' && !v.includes(':')) continue;
    if (v?.type === 'tmpfs' && !v.source) continue;
    if (typeof v !== 'string' && (v?.type !== 'bind' || v.bind?.propagation || v.volume)) throw erreur('montage indirect interdit', 403);
    const src = typeof v === 'string' ? v.split(':')[0] : v?.source;
    if (typeof src !== 'string' || !src || /[$~\\\x00-\x1f]/.test(src)) throw erreur('montage interdit : variable ou source ambiguë', 403);
    if (src.split('/').includes('..')) throw erreur('montage interdit : remontée de dossier', 403);
    if (!src.startsWith('.') && !src.startsWith('/')) throw erreur('montage nommé non vérifiable interdit', 403);
    const abs = posix.resolve(dossier || '/', src);
    if (abs === '/volume1/docker/media-stack' || !abs.startsWith('/volume1/') || abs.includes('/.')) throw erreur('montage interdit hors des données NAS', 403);
    verifierChemin?.(abs);
    if ((!dossier && src.startsWith('.')) || SOURCES_INTERDITES.test(abs) || DOSSIERS_EXCLUS.test(abs + '/')) throw erreur('montage interdit (chemin protégé)', 403);
  }
}

/** Valeurs de secrets d'un compose remplacées par MASQUE (clés …PASS…, …SECRET…, …TOKEN…, …KEY…). Pur. */
export function masquer(texte) {
  let n = 0;
  const cle = '[A-Za-z0-9_.-]*(?:PASS|PWD|SECRET|TOKEN|KEY|APIKEY|CREDENTIAL|PRIVATE)[A-Za-z0-9_.-]*';
  const out = String(texte).split('\n').map(l => {
    let m;
    if ((m = new RegExp(`^(\\s*-\\s*["']?${cle}=)(.+?)(["']?\\s*)$`, 'i').exec(l)) && !m[2].startsWith('${')) { n++; return m[1] + MASQUE + m[3]; }
    if ((m = new RegExp(`^(\\s*["']?${cle}["']?\\s*:\\s+)(\\S.*?)\\s*$`, 'i').exec(l)) && !/^\$\{|^[|>]$/.test(m[2])) { n++; return m[1] + MASQUE; }
    return l;
  });
  return { texte: out.join('\n'), masques: n };
}

/** Applique des remplacements exacts ({ ancien, nouveau }, chaque « ancien » présent UNE fois). Pur. */
export function appliquerRemplacements(texte, remplacements) {
  if (!Array.isArray(remplacements) || !remplacements.length || remplacements.length > 30) throw erreur('remplacements : liste de 1 à 30 { ancien, nouveau }');
  let t = String(texte);
  for (const r of remplacements) {
    const a = String(r?.ancien ?? ''), b = String(r?.nouveau ?? '');
    if (!a) throw erreur('remplacement : « ancien » vide');
    if (a.includes(MASQUE) || b.includes(MASQUE)) throw erreur(`remplacement : une valeur masquée (${MASQUE}) ne se modifie pas par Jacquard`);
    const i = t.indexOf(a);
    if (i < 0) throw erreur(`remplacement : « ${a.slice(0, 80)} » introuvable dans le fichier (relis-le avec lire_compose)`);
    if (t.indexOf(a, i + 1) >= 0) throw erreur(`remplacement : « ${a.slice(0, 80)} » présent plusieurs fois : ajoute du contexte`);
    t = t.slice(0, i) + b + t.slice(i + a.length);
  }
  return t;
}

/** Texte final d'une demande (remplacements, ou texte complet si le fichier n'a rien de masqué). Pur. */
export function nouveauTexte(brut, { remplacements, texte } = {}) {
  if (remplacements != null) return appliquerRemplacements(brut, remplacements);
  if (typeof texte === 'string' && texte.trim()) {
    if (masquer(brut).masques) throw erreur('ce compose contient des secrets masqués : modifie-le par « remplacements », pas en texte complet');
    if (texte.includes(MASQUE)) throw erreur(`texte : une valeur masquée (${MASQUE}) ne s'écrit pas`);
    return texte.endsWith('\n') ? texte : texte + '\n';
  }
  throw erreur('modifier_compose : donne « remplacements » ([{ ancien, nouveau }]) ou « texte »');
}

/**
 * Valide un compose modifié face à l'avant. Seule la section du service visé peut changer. Rend { ok: true, resume }
 * ou lève une erreur qui dit pourquoi. Pur.
 */
export function validerCompose(avantTexte, apresTexte, service, { partage = PARTAGE_INTERDIT, dossier = null, actuel = {} } = {}) {
  let A, B;
  try { A = YAML.parse(avantTexte, { merge: true }) || {}; } catch (e) { throw erreur(`compose d'avant illisible : ${e.message}`); }
  try { B = YAML.parse(apresTexte, { merge: true }) || {}; } catch (e) { throw erreur(`compose modifié illisible (YAML) : ${e.message}`); }
  if (!A.services?.[service]) throw erreur(`service « ${service} » absent du compose d'avant`);
  if (!B.services || typeof B.services !== 'object') throw erreur('compose modifié sans « services »');
  const sB = B.services[service], sA = A.services[service];
  if (!sB) throw erreur(`le service « ${service} » a disparu du compose modifié`);
  const nomsInterdits = Object.entries(A.services).filter(([k, s]) => classer(s?.container_name || k) === 'interdit').map(([k]) => k);
  if (nomsInterdits.includes(service)) throw erreur(`service « ${service} » de classe interdit`, 403);
  if (nomsInterdits.length && partage === 'jamais') throw erreur(`ce fichier contient un service interdit (${nomsInterdits.join(', ')}) : refusé`, 403);
  // Un service à la fois, rien d'autre ne bouge (réseaux, volumes, secrets de premier niveau compris).
  for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) if (k !== 'services' && !egal(A[k], B[k])) throw erreur(`seule la section du service « ${service} » peut changer (« ${k} » modifié) : à faire par l’utilisateur`, 403);
  for (const k of new Set([...Object.keys(A.services), ...Object.keys(B.services)])) if (k !== service && !egal(A.services[k], B.services[k])) throw erreur(`seul le service « ${service} » peut changer (« ${k} » ${B.services[k] ? 'modifié' : A.services[k] ? 'supprimé' : 'ajouté'})`, 403);
  if (egal(sA, sB)) throw erreur('aucun changement dans la section du service');
  // Propriétés dangereuses : refusées dès qu'elles apparaissent ou changent.
  const change = k => !egal(sA[k], sB[k]);
  if (sB.privileged && change('privileged')) throw erreur('mode privilégié interdit', 403);
  for (const k of ['network_mode', 'pid', 'ipc', 'userns_mode', 'uts', 'cgroup']) if (change(k) && /^host$/i.test(String(sB[k] ?? ''))) throw erreur(`${k}: host interdit`, 403);
  if (change('network_mode') && /^(container|service):/.test(String(sB.network_mode ?? '')) && classer(String(sB.network_mode).split(':')[1]) === 'interdit') throw erreur('réseau partagé avec un conteneur interdit', 403);
  const capsAvant = new Set((sA.cap_add || []).map(String));
  for (const c of sB.cap_add || []) if (!capsAvant.has(String(c)) && CAPS_INTERDITES.test(String(c))) throw erreur(`capacité ${c} interdite`, 403);
  if (change('devices') && (sB.devices || []).length) throw erreur('ajout de périphérique (devices) : à faire par l’utilisateur', 403);
  for (const o of sB.security_opt || []) if (!(sA.security_opt || []).includes(o) && /unconfined|label[:=]disable|no-new-privileges[:=]false/i.test(String(o))) throw erreur(`security_opt « ${o} » interdit`, 403);
  if (change('container_name') && classer(sB.container_name) === 'interdit') throw erreur(`nom de conteneur « ${sB.container_name} » interdit`, 403);
  for (const k of ['volumes_from', 'extends', 'env_file', 'configs', 'secrets', 'build', 'post_start', 'pre_stop', 'develop', 'provider', 'label_file', 'device_cgroup_rules', 'runtime']) {
    if (change(k) && sB[k] != null) throw erreur(k + ' interdit', 403);
  }
  verifierMontages(sB, dossier);
  // Plafonds : le service garde un mem_limit (ou deploy…limits.memory), sans le dépasser fortement. Référence : celui du
  // compose, sinon celui du conteneur en marche (posé par « docker update », que la recréation perdrait).
  const mA = memoireDe(sA) ?? (actuel.memoire > 0 ? actuel.memoire : null), mB = memoireDe(sB);
  if (mB == null) throw erreur('le service doit garder un plafond de mémoire (mem_limit) : ajoute-le', 403);
  if (Number.isNaN(mB) || mB <= 0) throw erreur(`mem_limit illisible : ${sB.mem_limit ?? sB.deploy?.resources?.limits?.memory}`);
  const maxM = mA ? Math.min(PLAFOND_MEMOIRE, Math.max(2 * mA, mA + GO)) : PLAFOND_MEMOIRE_NEUF;
  if (mB > maxM) throw erreur(`mem_limit ${Math.round(mB / MO)} Mo : au plus ${Math.round(maxM / MO)} Mo (${mA ? `avant : ${Math.round(mA / MO)} Mo` : 'pas de plafond avant'})`, 403);
  const cA = cpusDe(sA) ?? (actuel.cpus > 0 ? actuel.cpus : null), cB = cpusDe(sB);
  if (cA != null && cB == null) throw erreur(`le plafond de CPU ne peut pas être retiré : garde « cpus: ${cA} »${cpusDe(sA) == null ? ' (posé aujourd’hui par docker update, absent du compose)' : ''}`, 403);
  if (cB != null) {
    const maxC = cA != null ? Math.min(PLAFOND_CPUS, Math.max(2 * cA, cA + 1)) : PLAFOND_CPUS;
    if (!(cB > 0) || cB > maxC) throw erreur(`cpus ${cB} : au plus ${maxC}`, 403);
  }
  const champs = [...new Set([...Object.keys(sA), ...Object.keys(sB)])].filter(change);
  return { ok: true, resume: `service ${service} : ${champs.join(', ')} modifié${champs.length > 1 ? 's' : ''}`, champs };
}

/**
 * Plafonds du conteneur en marche absents du compose (posés par « docker update ») : une recréation (mise à jour) les
 * perdrait. Rend la liste des manques (vide = rien de perdu). Pur.
 */
export function plafondsPerdus(texte, service, actuel = {}) {
  let s;
  try { s = (YAML.parse(texte, { merge: true }) || {}).services?.[service]; } catch { return ['compose illisible']; }
  const m = [];
  if (actuel.memoire > 0 && memoireDe(s) == null) m.push(`mem_limit: ${Math.round(actuel.memoire / MO)}m`);
  if (actuel.cpus > 0 && cpusDe(s) == null) m.push(`cpus: ${actuel.cpus}`);
  return m;
}

/** Fichier compose visé par un conteneur (étiquettes), ou erreur. Pur. */
export function cibleCompose(labels = {}) {
  const projet = labels['com.docker.compose.project'], dossier = labels['com.docker.compose.project.working_dir'];
  const fichiers = String(labels['com.docker.compose.project.config_files'] || '').split(',').map(s => s.trim()).filter(Boolean);
  const service = labels['com.docker.compose.service'];
  if (!projet || !dossier || !service || !fichiers.length) throw erreur("ce conteneur n'a pas été créé par docker compose : pas de fichier à lire ou modifier", 400);
  if (fichiers.length > 1) throw erreur(`plusieurs fichiers compose (${fichiers.join(', ')}) : à faire par l’utilisateur`, 403);
  const fichier = posix.normalize(fichiers[0]);
  if (!RACINES.some(r => fichier.startsWith(r)) || !/\.ya?ml$/i.test(fichier) || fichier.includes('/../')) throw erreur(`fichier compose hors des dossiers permis : ${fichier}`, 403);
  if (DOSSIERS_EXCLUS.test(fichier)) throw erreur(`fichier compose dans un dossier exclu (Jacquard, coffre, forge, sauvegardes, réseau) : ${fichier}`, 403);
  return { projet, dossier: posix.normalize(dossier), fichier, service };
}

/** Nom de la copie d'avant : « <fichier>.avant-jacquard-AAAAMMJJ-HHMMSS ». Pur. */
export const nomCopie = (fichier, d = new Date()) => `${fichier}.avant-jacquard-${d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}`;

/** Référence d'image → [dépôt, tag] (« repo@sha256:… » → tag vide). Pur. */
export function decouperImage(ref) {
  const im = String(ref || '');
  if (im.includes('@')) return [im.split('@')[0], ''];
  const i = im.lastIndexOf(':');
  return i > im.lastIndexOf('/') ? [im.slice(0, i), im.slice(i + 1)] : [im, 'latest'];
}

// ---------------------------------------------------------------- Composeur (effets injectés : testable sans Docker)
/**
 * docker(methode, chemin, corps) → { status, buf } ; compose(args[]) → { code, sortie } (commande « docker compose … »,
 * passée par lourd.sh) ; fs { lire, ecrire, copier, existe, effacer } ; pause(ms) ; maintenant() ; delais { sante, sansCheck, pas }.
 */
export function createComposeur({ docker, compose, fs, pause = ms => new Promise(r => setTimeout(r, ms)), horloge = () => Date.now(), maintenant = () => new Date(), delais = {} } = {}) {
  const D = { sante: 180e3, sansCheck: 60e3, pas: 3e3, ...delais };
  const J = async (m, p, c) => { const r = await docker(m, p, c); if (r.status >= 400) { let e = ''; try { e = JSON.parse(r.buf.toString()).message; } catch { e = r.buf.toString().slice(0, 200); } throw erreur(`Docker : ${e || `HTTP ${r.status}`}`, r.status); } try { return r.buf.length ? JSON.parse(r.buf.toString()) : null; } catch { return r.buf.toString(); } };
  let occupe = null;

  // Champs qui décident de CE QUE fait le conteneur (13/12) : pour un service de données, jamais (même sur carte) ; pour un
  // ordinaire, sur carte seulement. Le dépôt de l'image compte aussi (un nouveau tag ou une empreinte du même dépôt reste permis).
  // healthcheck.test est une commande lancée dans le conteneur : même règle que command (relecture du fil NAS, 13/12).
  const CHAMPS_EXECUTION = ['command', 'entrypoint', 'user'];
  const testSante = x => (x?.healthcheck && typeof x.healthcheck === 'object') ? x.healthcheck.test ?? null : null;
  // Variables qui déplacent les données, lancent un script ou changent l'identité : jamais sur un service de données.
  const VARIABLE_SENSIBLE = /(_ROOT|_DIR|_PATH|_LOCATION)$|SCRIPT|HOOK|^DOCKER_MODS$|^PUID$|^PGID$|^USERMAP_/i;
  // Variables qui injectent du code dans l'interpréteur du conteneur : refusées pour toutes les classes, même sur carte.
  const VARIABLE_INJECTION = /^(LD_PRELOAD|LD_LIBRARY_PATH|PYTHONPATH|PYTHONSTARTUP|NODE_OPTIONS|PERL5OPT|PERL5LIB|RUBYOPT|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|BASH_ENV|ENV)$/;
  // Service de données : LISTE BLANCHE (2e relecture du fil NAS, 13/12). Sur carte, seulement : nouveau tag ou empreinte du
  // même dépôt, plafonds, restart, ports, et healthcheck interval / timeout / retries. Tout le reste (environnement,
  // montages, test de santé, command…) est refusé même avec la carte : c'est l’utilisateur qui le fait à la main.
  const PERMIS_DONNEES = new Set(['image', 'mem_limit', 'memswap_limit', 'mem_reservation', 'cpus', 'restart', 'ports', 'healthcheck']);
  const SANTE_PERMIS = new Set(['interval', 'timeout', 'retries']);
  function listeBlancheDonnees(c, s, precedent, accord) {
    const refuses = [];
    for (const k of new Set([...Object.keys(s), ...Object.keys(precedent)])) {
      if (egal(s[k], precedent[k])) continue;
      if (!PERMIS_DONNEES.has(k)) { refuses.push(k); continue; }
      if (k === 'healthcheck') {
        const a = precedent.healthcheck && typeof precedent.healthcheck === 'object' ? precedent.healthcheck : {}, b = s.healthcheck && typeof s.healthcheck === 'object' ? s.healthcheck : {};
        if (!s.healthcheck || !precedent.healthcheck) { refuses.push('healthcheck'); continue; }
        for (const h of new Set([...Object.keys(a), ...Object.keys(b)])) if (!egal(a[h], b[h]) && !SANTE_PERMIS.has(h)) refuses.push('healthcheck.' + h);
      }
      if (k === 'image' && decouperImage(String(s.image || ''))[0] !== decouperImage(String(precedent.image || ''))[0]) refuses.push('dépôt de l’image');
    }
    if (refuses.length) throw erreur(`« ${c.nom} » garde des données : ${[...new Set(refuses)].join(', ')} ne peut pas être changé par Jacquard, même avec accord (à faire par l’utilisateur)`, 403);
    if (!accord) throw erreur(`modifier le compose de « ${c.nom} » (service de données) demande l'accord de l’utilisateur (carte)`, 403, { carte: true });
  }
  function verifierExecution(c, s, precedent, accord) {
    if (!precedent) return;
    const injections = diffEnvironnement(precedent.environment, s.environment).filter(d => VARIABLE_INJECTION.test(d.nom)).map(d => d.nom);
    if (injections.length) throw erreur(`variables ${injections.join(', ')} : jamais changées par Jacquard, même avec accord`, 403);
    if (!egal(testSante(s), testSante(precedent))) throw erreur(`healthcheck.test de « ${c.nom} » : c'est une commande lancée dans le conteneur, jamais changée par Jacquard, même avec accord`, 403);
    if (c.classe === 'donnees') return listeBlancheDonnees(c, s, precedent, accord);
    const changes = CHAMPS_EXECUTION.filter(k => !egal(s[k], precedent[k]));
    const dEnv = diffEnvironnement(precedent.environment, s.environment);
    const sensibles = dEnv.filter(d => VARIABLE_SENSIBLE.test(d.nom)).map(d => d.nom);
    if (sensibles.length && c.classe === 'donnees') changes.push(`variables ${sensibles.join(', ')}`);
    const depot = i => decouperImage(String(i || ''))[0];
    if (s.image !== precedent.image && depot(s.image) !== depot(precedent.image)) changes.push('dépôt de l’image');
    if (!changes.length) return verifierEnvironnement(c, s, precedent, accord);
    const quoi = changes.join(', ');
    if (c.classe === 'donnees') throw erreur(`« ${c.nom} » garde des données : ${quoi} ne peut pas être changé par Jacquard, même avec accord (à faire par l’utilisateur)`, 403);
    if (!accord) throw erreur(`changer ${quoi} de « ${c.nom} » demande l'accord de l’utilisateur (carte)`, 403, { carte: true });
  }
  // Tout changement d'environnement passe par la carte (ordinaire compris) ; la carte montre le diff exact.
  function verifierEnvironnement(c, s, precedent, accord) {
    if (!precedent) return;
    const d = diffEnvironnement(precedent.environment, s.environment);
    if (d.length && !accord) throw erreur(`changer l'environnement de « ${c.nom} » demande l'accord de l’utilisateur (carte) : ${texteDiffEnv(d)}`, 403, { carte: true });
  }
  function verifierCible(c, texte, avant, accord = false) {
    const classe = c.classe || classer(c.nom);
    if (classe !== 'ordinaire' && classe !== 'donnees') return;
    const doc = YAML.parse(texte, { merge: true });
    const s = doc.services?.[c.service];
    if (!s || doc.include || (s.container_name && s.container_name !== c.nom)) throw erreur('cible compose ambiguë', 403);
    const precedent = avant && YAML.parse(avant, { merge: true }).services[c.service];
    const imageAvant = precedent?.image;
    verifierExecution({ ...c, classe }, s, precedent, accord);
    if (precedent) {
      // Ne pas introduire de substitution par les variables privées du composeur.
      const variables = texte => texte.match(/\$\{[^}]*\}|\$\w+/g) || [];
      if (!egal(variables(texte), variables(avant))) throw erreur('interpolation compose interdite', 403);
      const autorises = new Set(['image', 'mem_limit', 'mem_reservation', 'cpus', 'volumes', 'environment', 'restart', 'healthcheck', 'ports', 'logging', 'pids_limit', 'memswap_limit', ...(classe === 'ordinaire' && accord ? ['command', 'entrypoint'] : [])]);
      for (const k of new Set([...Object.keys(s), ...Object.keys(precedent)])) {
        if (!autorises.has(k) && !egal(s[k], precedent[k])) throw erreur('champ non autorisé en autonomie : ' + k, 403);
      }
      for (const v of s.volumes || []) {
        if ((precedent.volumes || []).some(x => egal(x, v)) || v?.type === 'tmpfs') continue;
        const src = typeof v === 'string' ? v.split(':')[0] : v.source;
        const racine = c.dossier.endsWith('/media-stack') ? posix.join(c.dossier, c.service) : c.dossier;
        if (!posix.resolve(c.dossier, src).startsWith(racine + '/')) throw erreur('nouveau montage hors du dossier du service interdit', 403);
      }
    }
    verifierOrdinaire(s, c.dossier, fs.verifierChemin, !avant || s.image !== imageAvant || s.image !== c.imageRef);
    if (!avant && s.image !== c.imageRef) throw erreur('image différente du conteneur : utiliser modifier_compose', 403);
  }
  async function viser(nom) {
    const n = String(nom || '').replace(/^\//, '');
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(n)) throw erreur('nom de conteneur invalide');
    const c = await J('GET', `/containers/${encodeURIComponent(n)}/json`);
    const vrai = String(c.Name || '').replace(/^\//, '');
    if (classer(vrai) === 'interdit') throw erreur(`« ${vrai} » est de classe interdit`, 403);
    const cible = cibleCompose(c.Config?.Labels || {});
    if (cible.dossier !== posix.dirname(cible.fichier) || classer(cible.service) === 'interdit' || SOURCES_INTERDITES.test(cible.fichier)) throw erreur('chemin compose interdit', 403);
    fs.verifierChemin?.(cible.fichier);
    // Fichier partagé avec un conteneur INTERDIT (vu par les étiquettes de TOUS les conteneurs).
    const voisins = (await J('GET', '/containers/json?all=1')).filter(x => String(x.Labels?.['com.docker.compose.project.config_files'] || '').split(',').map(s => posix.normalize(s.trim())).includes(cible.fichier));
    const interdits = voisins.map(x => String(x.Names?.[0] || '').replace(/^\//, '')).filter(x => classer(x) === 'interdit');
    if (interdits.length && PARTAGE_INTERDIT === 'jamais') throw erreur(`fichier partagé avec un conteneur interdit (${interdits.join(', ')}) : refusé`, 403);
    if (!fs.existe(cible.fichier)) throw erreur(`fichier compose introuvable : ${cible.fichier}`, 404);
    return { ...cible, nom: vrai, classe: classeConteneur({ nom: vrai, brut: c }), imageId: c.Image, imageRef: c.Config?.Image, interdits, actuel: { memoire: c.HostConfig?.Memory || 0, cpus: (c.HostConfig?.NanoCpus || 0) / 1e9 } };
  }
  const base = c => ['-p', c.projet, '--project-directory', c.dossier, '-f', c.fichier];
  async function lancerCompose(args, quoi) {
    const r = await compose(args);
    if (r.code !== 0) throw erreur(`${quoi} : échec (code ${r.code}) ${String(r.sortie || '').slice(-800)}`, 502);
    return r;
  }
  async function etat(nom) { try { return await J('GET', `/containers/${encodeURIComponent(nom)}/json`); } catch { return null; } }
  /** Attend la santé : healthcheck « healthy », sinon en marche D.sansCheck ms sans redémarrer. Rend { ok, detail }. */
  async function attendreSante(nom) {
    const debut = horloge(); let premier = null;
    for (;;) {
      const c = await etat(nom);
      const ecoule = horloge() - debut;
      if (c) {
        const h = c.State?.Health?.Status;
        if (premier == null) premier = c.RestartCount || 0;
        if (h === 'healthy') return { ok: true, detail: 'healthcheck : healthy' };
        if (h === 'unhealthy') return { ok: false, detail: 'healthcheck : unhealthy' };
        if (!h) {
          if (!c.State?.Running || c.State?.Restarting) { if (ecoule > 10e3) return { ok: false, detail: `état ${c.State?.Status}` }; }
          else if ((c.RestartCount || 0) > premier) return { ok: false, detail: 'le conteneur redémarre en boucle' };
          else if (ecoule >= D.sansCheck) return { ok: true, detail: `en marche depuis ${Math.round(ecoule / 1000)} s (pas de healthcheck)` };
        }
      }
      if (ecoule >= (c?.State?.Health ? D.sante : D.sansCheck + 15e3)) return { ok: false, detail: c ? `pas en bonne santé après ${Math.round(ecoule / 1000)} s (${c.State?.Health?.Status || c.State?.Status})` : 'conteneur introuvable après la relance' };
      await pause(D.pas);
    }
  }
  /** Le service n'existe pas encore : ni fichier compose dans son dossier, ni conteneur de ce nom. */
  async function creationLibre(s) {
    fs.verifierChemin?.(s.fichier);
    verifierMontages(YAML.parse(s.texte).services[s.nom], s.dossier, fs.verifierChemin);
    if (fs.existe(s.fichier)) throw erreur(`${s.fichier} existe déjà : service déjà créé ? Pour le changer : modifier_compose`, 409);
    if (await etat(s.nom)) throw erreur(`un conteneur « ${s.nom} » existe déjà : choisis un autre nom`, 409);
  }
  async function seul(quoi, f) {
    if (occupe) throw erreur(`une opération compose est déjà en cours (${occupe}) : réessaie dans quelques minutes`, 409);
    occupe = quoi;
    try { return await f(); } finally { occupe = null; }
  }

  return {
    async lire_compose({ nom }) {
      const c = await viser(nom);
      const m = masquer(fs.lire(c.fichier));
      return { nom: c.nom, fichier: c.fichier, service: c.service, projet: c.projet, texte: m.texte, valeurs_masquees: m.masques, image: c.imageRef, ...(c.interdits.length ? { note: `fichier partagé avec ${c.interdits.join(', ')} (interdit) : seul le service ${c.service} peut être modifié` } : {}) };
    },
    async verifier_compose({ nom, remplacements, texte, accord = false }) {
      const c = await viser(nom);
      const brut = fs.lire(c.fichier);
      const neuf = nouveauTexte(brut, { remplacements, texte });
      const v = validerCompose(brut, neuf, c.service, { dossier: c.dossier, actuel: c.actuel });
      verifierCible(c, neuf, brut, accord === true);
      let dEnv = []; try { dEnv = diffEnvironnement(YAML.parse(brut, { merge: true }).services?.[c.service]?.environment, YAML.parse(neuf, { merge: true }).services?.[c.service]?.environment); } catch {}
      return { ok: true, nom: c.nom, fichier: c.fichier, service: c.service, resume: v.resume + (dEnv.length ? ` ; environnement : ${texteDiffEnv(dEnv)}` : '') };
    },
    modifier_compose({ nom, remplacements, texte, accord = false }) {
      return seul(`modifier ${nom}`, async () => {
        const c = await viser(nom);
        const brut = fs.lire(c.fichier);
        const neuf = nouveauTexte(brut, { remplacements, texte });
        const v = validerCompose(brut, neuf, c.service, { dossier: c.dossier, actuel: c.actuel });
        verifierCible(c, neuf, brut, accord === true);
        // Validation par Compose lui-même, sur un candidat posé à côté (mêmes chemins relatifs et même .env).
        const candidat = posix.join(posix.dirname(c.fichier), `.${posix.basename(c.fichier)}.jacquard-candidat`);
        fs.ecrire(candidat, neuf);
        try { await lancerCompose(['-p', c.projet, '--project-directory', c.dossier, '-f', candidat, 'config', '-q'], 'validation docker compose config'); }
        finally { try { fs.effacer(candidat); } catch {} }
        const copie = nomCopie(c.fichier, maintenant());
        fs.copier(c.fichier, copie);
        fs.ecrire(c.fichier, neuf);
        const rapport = { fichier: c.fichier, copie, service: c.service, image_avant: c.imageId, changement: v.resume };
        try {
          await lancerCompose([...base(c), 'up', '-d', '--no-deps', '--no-build', '--pull', 'missing', c.service], 'docker compose up');
          const s = await attendreSante(c.nom);
          if (s.ok) return { ok: true, nom: c.nom, info: `compose de ${c.service} modifié (${v.resume}), service en bonne santé (${s.detail}) ; copie d'avant : ${copie}`, rapport: { ...rapport, sante: s.detail } };
          throw erreur(`service pas en bonne santé : ${s.detail}`, 502);
        } catch (e) {
          // Retour arrière : copie remise, service relancé comme avant.
          fs.copier(copie, c.fichier);
          let retour;
          try { await lancerCompose([...base(c), 'up', '-d', '--no-deps', '--no-build', '--pull', 'never', c.service], 'retour arrière'); const s2 = await attendreSante(c.nom); retour = s2.ok ? `retour arrière fait, service revenu (${s2.detail})` : `retour arrière fait mais service pas revenu en bonne santé (${s2.detail}) : à voir par l’utilisateur`; }
          catch (e2) { retour = `RETOUR ARRIÈRE INCOMPLET (${e2.message}) : fichier remis, service à relancer par l’utilisateur`; }
          throw erreur(`modification annulée : ${e.message} ; ${retour}`, 502, { rapport: { ...rapport, retour } });
        }
      });
    },
    mettre_a_jour({ nom }) {
      return seul(`mettre à jour ${nom}`, async () => {
        const c = await viser(nom);
        const brut = fs.lire(c.fichier);
        const perdus = plafondsPerdus(brut, c.service, c.actuel);
        if (perdus.length) throw erreur(`${c.nom} : ses plafonds actuels (${perdus.join(', ')}) ne sont pas dans le compose (posés par docker update) : la recréation les perdrait. Ajoute-les d'abord avec modifier_compose, puis relance la mise à jour.`, 409);
        verifierCible(c, brut);
        const copie = nomCopie(c.fichier, maintenant());
        fs.copier(c.fichier, copie);
        const rapport = { fichier: c.fichier, copie, service: c.service, image: c.imageRef, image_avant: c.imageId };
        await lancerCompose([...base(c), 'pull', c.service], 'docker compose pull');
        const apres = await J('GET', `/images/${cheminImage(c.imageRef)}/json`).catch(() => null);
        if (apres?.Id === c.imageId) {
          try { fs.effacer(copie); } catch {}
          return { ok: true, nom: c.nom, info: `${c.nom} : déjà à jour (${c.imageRef}${c.imageRef?.includes('@sha256:') ? ' : image fixée par empreinte dans le compose, change-la avec modifier_compose' : ''})`, rapport: { ...rapport, copie: null, image_apres: apres.Id } };
        }
        try {
          await lancerCompose([...base(c), 'up', '-d', '--no-deps', '--no-build', '--pull', 'never', c.service], 'docker compose up');
          const s = await attendreSante(c.nom);
          if (s.ok) return { ok: true, nom: c.nom, info: `${c.nom} mis à jour (${String(c.imageId).slice(7, 19)} → ${String(apres?.Id || '').slice(7, 19)}), en bonne santé (${s.detail}) ; ancienne image gardée : ${c.imageId}`, rapport: { ...rapport, image_apres: apres?.Id, sante: s.detail } };
          throw erreur(`service pas en bonne santé : ${s.detail}`, 502);
        } catch (e) {
          // Retour arrière : l'ancienne image reprend son nom, puis recréation sans téléchargement.
          let retour;
          try {
            const [repo, tag] = decouperImage(c.imageRef);
            if (tag) await J('POST', `/images/${cheminImage(c.imageId)}/tag?repo=${encodeURIComponent(repo)}&tag=${encodeURIComponent(tag)}`);
            await lancerCompose([...base(c), 'up', '-d', '--no-deps', '--no-build', '--pull', 'never', c.service], 'retour arrière');
            const s2 = await attendreSante(c.nom);
            retour = s2.ok ? `retour arrière fait (ancienne image ${String(c.imageId).slice(7, 19)}), service revenu (${s2.detail})` : `retour arrière fait mais service pas revenu en bonne santé (${s2.detail}) : à voir par l’utilisateur`;
          } catch (e2) { retour = `RETOUR ARRIÈRE INCOMPLET (${e2.message}) : ancienne image ${c.imageId}, à relancer par l’utilisateur`; }
          throw erreur(`mise à jour annulée : ${e.message} ; ${retour}`, 502, { rapport: { ...rapport, image_apres: apres?.Id, retour } });
        }
      });
    },
    /** Vérifie une création (rien n'est écrit) : refus immédiat si invalide ; sinon le résumé pour la carte. */
    async verifier_creation(d) {
      const s = composeService(d);
      await creationLibre(s);
      return { ok: true, nom: s.nom, fichier: s.fichier, resume: s.resume, texte: s.texte };
    },
    creer_service(d) {
      return seul(`créer ${d?.nom}`, async () => {
        const s = composeService(d);
        await creationLibre(s);
        fs.creerDossier(s.dossier);
        // Validation par Compose lui-même, sur un candidat posé dans le dossier du service.
        const candidat = posix.join(s.dossier, '.docker-compose.yml.jacquard-candidat');
        fs.ecrire(candidat, s.texte);
        try { await lancerCompose(['-p', s.nom, '--project-directory', s.dossier, '-f', candidat, 'config', '-q'], 'validation docker compose config'); }
        finally { try { fs.effacer(candidat); } catch {} }
        fs.ecrire(s.fichier, s.texte);
        const b = ['-p', s.nom, '--project-directory', s.dossier, '-f', s.fichier];
        const rapport = { fichier: s.fichier, service: s.nom, creation: s.resume };
        try {
          await lancerCompose([...b, 'up', '-d', '--no-build', '--pull', 'missing'], 'docker compose up');
          const st = await attendreSante(s.nom);
          if (st.ok) return { ok: true, nom: s.nom, info: `service ${s.nom} créé (${s.resume}), en bonne santé (${st.detail}) ; fichier ${s.fichier} ; joignable sur le réseau ${RESEAU_SERVICES} par http://${s.nom}:<port>`, rapport: { ...rapport, sante: st.detail } };
          throw erreur(`service pas en bonne santé : ${st.detail}`, 502);
        } catch (e) {
          // Retour arrière : conteneur retiré (jamais les volumes), fichier mis de côté pour qu'on voie ce qui a été tenté.
          let retour;
          try {
            await lancerCompose([...b, 'down', '--remove-orphans'], 'retour arrière');
            const cote = nomCopie(s.fichier, maintenant()).replace('.avant-jacquard-', '.echec-jacquard-');
            fs.copier(s.fichier, cote); fs.effacer(s.fichier);
            retour = `retour arrière fait : conteneur retiré (volumes gardés), fichier mis de côté ${cote}`;
          } catch (e2) { retour = `RETOUR ARRIÈRE INCOMPLET (${e2.message}) : service ${s.nom} à arrêter par l’utilisateur (${s.fichier})`; }
          throw erreur(`création annulée : ${e.message} ; ${retour}`, 502, { rapport: { ...rapport, retour } });
        }
      });
    },
    _attendreSante: attendreSante,
  };
}

/**
 * « docker compose … » sous le verrou des charges lourdes (le fichier de scripts/lourd.sh, même logique : flock, attente
 * bornée, basse priorité). Le script lui-même n'est pas exécuté : il vit dans l'arbre du code, que Jacquard peut écrire.
 */
export function argsLourds(args, { verrou = '/lourd/lourd.lock', attente = 900 } = {}) {
  return ['-w', String(attente), '-E', '75', verrou, 'nice', '-n', '10', 'docker', 'compose', ...args];
}
export function composeParLourd({ verrou = process.env.LOURD_VERROU || '/lourd/lourd.lock', attente = Number(process.env.LOURD_ATTENTE) || 900, delai = 20 * 60e3 } = {}) {
  return args => new Promise(res => {
    const p = spawn('flock', argsLourds(args, { verrou, attente }), { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    let sortie = ''; const garde = setTimeout(() => p.kill('SIGKILL'), delai);
    p.stdout.on('data', d => { sortie = (sortie + d).slice(-20000); }); p.stderr.on('data', d => { sortie = (sortie + d).slice(-20000); });
    p.on('close', code => { clearTimeout(garde); res({ code: code ?? 1, sortie: code === 75 ? `charge lourde en cours sur le NAS depuis plus de ${attente} s : réessaie plus tard. ${sortie}` : sortie }); });
    p.on('error', e => { clearTimeout(garde); res({ code: 127, sortie: e.message }); });
  });
}

export const fsReel = {
  verifierChemin(f) {
    for (let p = f; p !== '/'; p = posix.dirname(p)) {
      try { if (lstatSync(p).isSymbolicLink()) throw erreur('lien symbolique interdit', 403); }
      catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
  },
  lire: f => readFileSync(f, 'utf8'),
  // Écriture EN PLACE (même inode : propriétaire et droits gardés).
  ecrire: (f, t) => writeFileSync(f, t, 'utf8'),
  copier: (a, b) => copyFileSync(a, b),
  existe: f => existsSync(f),
  effacer: f => unlinkSync(f),
  creerDossier: f => mkdirSync(f, { recursive: true }),
};

// ---------------------------------------------------------------- Service (lancé seulement comme programme)
const estProgramme = process.argv[1] && import.meta.url.endsWith(String(process.argv[1]).replace(/\\/g, '/').split('/').pop());
if (estProgramme) {
  const { clientDocker } = await import('./docker-gardien.mjs');
  const jeton = readFileSync(process.env.COMPOSEUR_JETON_FICHIER || '/run/secrets/docker_composeur_jeton', 'utf8').trim();
  if (jeton.length < 32) { console.error('jeton du composeur absent ou trop court'); process.exit(1); }
  const k = createComposeur({ docker: clientDocker(process.env.DOCKER_URL || 'http://jacquard-composeur-proxy:2375'), compose: composeParLourd(), fs: fsReel });
  const ACTIONS = ['lire_compose', 'verifier_compose', 'modifier_compose', 'mettre_a_jour', 'verifier_creation', 'creer_service'];
  const egalJ = t => { const a = Buffer.from(String(t || '')), b = Buffer.from(jeton); return a.length === b.length && timingSafeEqual(a, b); };
  http.createServer((req, res) => {
    const fin = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url === '/sante') return fin(200, { ok: true });
    if (req.method !== 'POST' || !egalJ(req.headers['x-jeton'])) return fin(403, { error: 'refusé' });
    const action = req.url.replace(/^\/+/, '');
    if (!ACTIONS.includes(action)) return fin(404, { error: 'action inconnue' });
    let d = ''; req.setEncoding('utf8'); req.on('data', c => { d += c; if (d.length > 1e6) req.destroy(); });
    req.on('end', async () => {
      let b; try { b = JSON.parse(d || '{}'); } catch { return fin(400, { error: 'JSON illisible' }); }
      try { const r = await k[action](b); console.log(new Date().toISOString(), action, b.nom || '', 'ok', JSON.stringify(r.rapport || {})); fin(200, r); }
      catch (e) { console.log(new Date().toISOString(), action, b.nom || '', 'refus/erreur :', e.message); fin(e.code >= 400 && e.code < 600 ? e.code : 500, { error: e.message, ...(e.rapport ? { rapport: e.rapport } : {}), ...(e.carte ? { carte: true } : {}) }); }
    });
  }).listen(Number(process.env.COMPOSEUR_PORT) || 7793, () => console.log(`composeur Docker de Jacquard prêt (fichiers partagés avec un interdit : ${PARTAGE_INTERDIT})`));
}
