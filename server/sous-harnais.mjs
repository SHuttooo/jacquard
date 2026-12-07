// Sous-harnais (axe A13) : un agent enfermé dans un conteneur dédié, avec des droits qui ne peuvent QUE descendre.
//
//   droits_effectifs = intersection(droits du parent, droits demandés)
//   Toute demande au-delà des droits du parent est REFUSÉE à la création (pas rabotée en silence).
//   Le NOYAU (pas de docker.sock, pas de root, pas de privilèges, aucun ordre de bourse ni envoi, aucun secret) est figé :
//   aucun manifeste ne peut le surcharger.
//
// Parent : config/harnais.yaml (plafond de Jacquard), restreint par la chaîne des harnais.yaml des projets (harnais.mjs).
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';

const NIVEAUX = ['lecture', 'edition', 'execution'];
const RESEAUX = ['aucun', 'lecture', 'libre'];
// Outils qu'un sous-harnais peut recevoir, et le niveau qu'ils exigent. Ceux du noyau n'existent dans AUCUN sous-harnais.
export const CATALOGUE = { lister_fichiers: 'lecture', lire_fichier: 'lecture', chercher: 'lecture', lire_portefeuille: 'lecture', historique_cours: 'lecture', ecrire_fichier: 'edition', executer: 'execution' };
export const NOYAU = Object.freeze({
  outils_interdits: Object.freeze(['passer_ordre', 'acheter', 'vendre', 'transferer', 'envoyer_mail', 'envoyer_message', 'supprimer', 'docker']),
  docker_sock: false, privilegie: false, root: false, cap_add: Object.freeze([]), secrets: Object.freeze([]),
});
const CHAMPS = ['nom', 'description', 'niveau_max', 'reseau', 'outils', 'montages', 'secrets', 'ressources', 'image'];
const CHAMPS_NOYAU = ['noyau', 'docker_sock', 'privilegie', 'privileged', 'cap_add', 'utilisateur', 'user', 'root', 'devices', 'pid', 'ipc', 'security_opt'];

export class RefusHarnais extends Error { constructor(raisons) { super(`sous-harnais refusé : ${raisons.join(' ; ')}`); this.raisons = raisons; } }

export function lirePlafond(root) {
  const f = join(root, 'config', 'harnais.yaml');
  if (!existsSync(f)) throw new Error('config/harnais.yaml absent : pas de plafond, pas de sous-harnais');
  return normaliser((YAML.parse(readFileSync(f, 'utf8')) || {}).droits || {});
}
function normaliser(d) {
  return {
    niveau_max: d.niveau_max || 'lecture', reseau: d.reseau || 'aucun',
    outils: [...(d.outils || [])], secrets: [...(d.secrets || [])],
    montages: (d.montages || []).map(m => ({ source: String(m.source).replace(/\/+$/, ''), cible: m.cible || null, mode: m.mode === 'rw' ? 'rw' : 'ro' })),
    ressources: { memoire_mo: Number(d.ressources?.memoire_mo) || 256, cpus: Number(d.ressources?.cpus) || 0.5, pids: Number(d.ressources?.pids) || 64 },
  };
}
// Le plafond, restreint par le harnais effectif d'un projet (niveau, réseau) : c'est le « parent » d'un sous-harnais.
export function droitsParent(plafond, effectifProjet = null) {
  const p = normaliser(plafond);
  if (effectifProjet?.niveau_max && NIVEAUX.indexOf(effectifProjet.niveau_max) < NIVEAUX.indexOf(p.niveau_max)) p.niveau_max = effectifProjet.niveau_max;
  if (effectifProjet?.reseau && RESEAUX.indexOf(effectifProjet.reseau) < RESEAUX.indexOf(p.reseau)) p.reseau = effectifProjet.reseau;
  for (const o of effectifProjet?.outils_retires || []) p.outils = p.outils.filter(x => x !== o);
  return p;
}
const sous = (chemin, base) => chemin === base || chemin.startsWith(base + '/');

// Création : vérifie la demande contre le parent ; rend les droits effectifs ou lève RefusHarnais (toutes les raisons).
export function creerSousHarnais(nom, demande, parent) {
  const r = [];
  if (!/^[a-z][a-z0-9-]{1,30}$/.test(String(nom || ''))) r.push('nom : minuscules, chiffres et tirets (2 à 31)');
  const d = demande || {};
  for (const k of Object.keys(d)) {
    if (CHAMPS_NOYAU.includes(k)) r.push(`« ${k} » touche au noyau figé (non surchargeable)`);
    else if (!CHAMPS.includes(k)) r.push(`champ inconnu « ${k} »`);
  }
  const P = normaliser(parent);
  const niveau = d.niveau_max || 'lecture', reseau = d.reseau || 'aucun';
  if (!NIVEAUX.includes(niveau)) r.push(`niveau_max inconnu : ${niveau}`);
  else if (NIVEAUX.indexOf(niveau) > NIVEAUX.indexOf(P.niveau_max)) r.push(`niveau_max « ${niveau} » au-delà du parent (« ${P.niveau_max} »)`);
  if (!RESEAUX.includes(reseau)) r.push(`reseau inconnu : ${reseau}`);
  else if (RESEAUX.indexOf(reseau) > RESEAUX.indexOf(P.reseau)) r.push(`reseau « ${reseau} » au-delà du parent (« ${P.reseau} »)`);
  const outils = [...new Set(d.outils || [])];
  for (const o of outils) {
    if (NOYAU.outils_interdits.includes(o)) r.push(`outil « ${o} » interdit par le noyau`);
    else if (!CATALOGUE[o]) r.push(`outil inconnu « ${o} »`);
    else if (!P.outils.includes(o)) r.push(`outil « ${o} » absent des droits du parent`);
    else if (NIVEAUX.indexOf(CATALOGUE[o]) > Math.min(NIVEAUX.indexOf(NIVEAUX.includes(niveau) ? niveau : 'lecture'), NIVEAUX.indexOf(P.niveau_max))) r.push(`outil « ${o} » exige le niveau « ${CATALOGUE[o]} » (demandé : ${niveau}, parent : ${P.niveau_max})`);
  }
  for (const s of d.secrets || []) r.push(`secret « ${s} » : aucun secret ne descend dans un sous-harnais (noyau)`);
  const montages = [];
  for (const m of d.montages || []) {
    const src = String(m.source || '').replace(/\/+$/, ''), mode = m.mode === 'rw' ? 'rw' : 'ro';
    if (!/^\{racine:[^}]+\}/.test(src)) { r.push(`montage « ${src} » : donner une racine logique ({racine:Nom}/…)`); continue; }
    if (!/^\/[\w./-]+$/.test(String(m.cible || '')) || /(^|\/)\.\.(\/|$)/.test(m.cible) || /^\/(proc|sys|dev|etc|var\/run|run|harnais)(\/|$)/.test(m.cible)) { r.push(`montage « ${src} » : cible invalide « ${m.cible} »`); continue; }
    if (/docker\.sock/.test(src + m.cible)) { r.push('docker.sock : interdit par le noyau'); continue; }
    const p = P.montages.filter(pm => sous(src, pm.source)).sort((a, b) => b.source.length - a.source.length)[0];
    if (!p) { r.push(`montage « ${src} » hors des dossiers du parent`); continue; }
    if (mode === 'rw' && p.mode !== 'rw') { r.push(`montage « ${src} » en écriture alors que le parent l'a en lecture seule`); continue; }
    if (mode === 'rw' && (niveau === 'lecture' || P.niveau_max === 'lecture')) { r.push(`montage « ${src} » en écriture pour un harnais (ou un parent) en lecture`); continue; }
    montages.push({ source: src, cible: m.cible, mode });
  }
  const R = d.ressources || {};
  const res = { memoire_mo: Number(R.memoire_mo ?? P.ressources.memoire_mo), cpus: Number(R.cpus ?? P.ressources.cpus), pids: Number(R.pids ?? P.ressources.pids) };
  for (const k of ['memoire_mo', 'cpus', 'pids']) if (!(res[k] > 0) || res[k] > P.ressources[k]) r.push(`ressources.${k} = ${R[k]} au-delà du parent (${P.ressources[k]})`);
  if (r.length) throw new RefusHarnais(r);
  return {
    nom, description: d.description || '', niveau_max: niveau, reseau,
    outils: outils.filter(o => P.outils.includes(o)), montages, secrets: [], ressources: res,
    noyau: { ...NOYAU, outils_interdits: [...NOYAU.outils_interdits] }, image: d.image || null,
  };
}

// Spécification du conteneur dédié (arguments de `docker run`, sans shell, et équivalent compose).
// `resoudre` : {racine:X}/… → chemin sur l'HÔTE docker. `outilsHote` : dossier hôte qui contient outils.mjs et manifeste.json.
export function specConteneur(eff, { resoudre, outilsHote, image = 'jacquard:local', uid = '1000:1000' }) {
  const nom = `jacquard-sous-${eff.nom}`;
  const reseau = eff.reseau === 'aucun' ? 'none' : 'bridge';
  const vol = eff.montages.map(m => `${resoudre(m.source)}:${m.cible}:ro`); // TOUJOURS :ro pour un harnais en lecture ; rw seulement si accordé
  for (let i = 0; i < vol.length; i++) if (eff.montages[i].mode === 'rw') vol[i] = vol[i].replace(/:ro$/, ':rw');
  const args = ['run', '-d', '--name', nom, '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--user', uid,
    '--memory', `${eff.ressources.memoire_mo}m`, '--memory-swap', `${eff.ressources.memoire_mo}m`, '--cpus', String(eff.ressources.cpus), '--pids-limit', String(eff.ressources.pids),
    '--network', reseau, '--tmpfs', '/tmp:rw,noexec,nosuid,size=16m', '--label', `jacquard.sous-harnais=${eff.nom}`, '--restart', 'no',
    ...vol.flatMap(v => ['-v', v]), '-v', `${outilsHote}:/harnais:ro`, '--workdir', '/harnais', '--entrypoint', 'node', eff.image || image, '/harnais/outils.mjs', 'servir'];
  const compose = { services: { [nom]: {
    image: eff.image || image, container_name: nom, user: uid, read_only: true, cap_drop: ['ALL'], security_opt: ['no-new-privileges:true'],
    mem_limit: `${eff.ressources.memoire_mo}m`, cpus: eff.ressources.cpus, pids_limit: eff.ressources.pids, network_mode: reseau, restart: 'no',
    tmpfs: ['/tmp:rw,noexec,nosuid,size=16m'], labels: { 'jacquard.sous-harnais': eff.nom }, working_dir: '/harnais',
    volumes: [...vol, `${outilsHote}:/harnais:ro`], entrypoint: ['node'], command: ['/harnais/outils.mjs', 'servir'],
  } } };
  return { nom, args, compose };
}

// Vérification d'un conteneur lancé (sortie de `docker inspect`) : la preuve que le noyau est tenu.
export function verifierInspect(i, eff) {
  const H = i.HostConfig || {}, mounts = i.Mounts || [];
  const env = (i.Config?.Env || []).join('\n');
  const c = {
    rootfs_lecture_seule: H.ReadonlyRootfs === true,
    montages_tous_ro: mounts.length > 0 && mounts.filter(m => m.Destination !== '/tmp').every(m => m.RW === false),
    pas_de_docker_sock: !mounts.some(m => /docker\.sock/.test(m.Source + m.Destination)),
    cap_drop_all: (H.CapDrop || []).map(x => String(x).toUpperCase()).some(x => x === 'ALL' || x === 'CAP_ALL') && !(H.CapAdd || []).length,
    no_new_privileges: (H.SecurityOpt || []).some(s => /no-new-privileges(:true)?$/.test(s)),
    non_root: /^[1-9]\d*(:\d+)?$/.test(i.Config?.User || ''),
    non_privilegie: H.Privileged === false,
    limites: H.Memory > 0 && (H.NanoCpus > 0 || H.CpuQuota > 0) && H.PidsLimit > 0,
    reseau: eff.reseau === 'aucun' ? H.NetworkMode === 'none' : H.NetworkMode !== 'host',
    aucun_secret_env: !/(TOKEN|SECRET|PASSWORD|JETON|API_KEY|_KEY=)/i.test(env),
  };
  return { ok: Object.values(c).every(Boolean), controles: c };
}
