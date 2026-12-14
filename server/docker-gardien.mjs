#!/usr/bin/env node
// Gardien Docker de Jacquard (01/12/2026, classes de conteneurs le 06/12) : seul passage entre Jacquard et Docker. Conteneur à
// part (jacquard-docker-gardien, deploy/nas/docker-compose.yml), système en lecture seule, sans droits ; il ne voit pas le
// socket Docker : il parle à un socket-proxy restreint (jacquard-docker-proxy : conteneurs, images, démarrer / arrêter /
// redémarrer, journaux ; pas d'exec, pas de build, pas de volumes ni de réseaux) sur un réseau interne. Jacquard le joint sur
// un autre réseau interne, avec un jeton (fichier secret). Ce fichier est monté en lecture seule partout : un agent ne peut
// pas le réécrire. Les opérations sur les fichiers compose (lire, modifier, mettre à jour une image) passent par le
// « composeur » (server/docker-composeur.mjs, conteneur jacquard-composeur), que seul le gardien joint, avec son jeton.
//
// CLASSES (table CLASSES ci-dessous, par motif de nom, la première qui correspond gagne) :
//   interdit  : jamais touché, même avec accord (lecture seule : lister, inspecter, journaux, stats).
//   labo      : conteneurs de Jacquard (jacquard-lab-*, étiquette jacquard.managed=true) : tout libre (lancer, supprimer…).
//   infra     : lecture libre ; démarrer / arrêter / redémarrer / compose validé et mise à jour versionnée libres, suppression sur carte (accord).
//   donnees   : services qui gardent les données de l’utilisateur (Immich, Paperless, Ghostfolio, Wealthfolio, Audiobookshelf,
//               Jellyfin, GameVault, n8n, et tout conteneur qui monte /volume1/data ou /volume1/@home) : démarrer / arrêter /
//               redémarrer LIBRES ; compose, mise à jour, suppression = carte ; command, entrypoint, user et dépôt d'image
//               JAMAIS changés par Jacquard, même sur carte (composeur).
//   ordinaire : tout le reste : démarrer / arrêter / redémarrer LIBRES ; compose validé et mise à jour versionnée libres, sauf
//               command, entrypoint et dépôt d'image (carte) ; supprimer = carte.
// Toujours refusés, quelle que soit la classe : supprimer un volume, exec, build, prune, conteneur privilégié, réseau de
// l'hôte, montage du socket Docker (lancer), suppression d'une image encore utilisée.
// Nouveau service (07/12, creer_service) : TOUJOURS sur carte, nom de classe ordinaire seulement ; le composeur écrit
// apps/<nom>/docker-compose.yml (réseau nas_default, aucun port publié, mem_limit) et le lance.
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { posix } from 'node:path';
import { timingSafeEqual } from 'node:crypto';

export const PREFIXE = 'jacquard-lab-';

// ---------------------------------------------------------------- Classes de conteneurs (table lue par l'outil et la doc)
export const CLASSES = [
  { classe: 'interdit', libelle: 'interdit (jamais touché, même avec accord)',
    motifs: [/^vaultwarden/, /^backup/, /^docker-proxy-backup$/, /^forgejo/, /^tailscale/, /^jacquard-docker-/, /^jacquard-composeur/, /^jacquard-journal/,
      // filet : ces mots où qu'ils soient dans le nom (ex. « mon-vaultwarden-db »)
      /vaultwarden|forgejo|backup|socket-proxy|docker-proxy|tailscale|restic|instantane|root-scripts|gardien|composeur|jacquard-journal/],
    exemples: 'vaultwarden, forgejo, backup-scheduler, docker-proxy-backup, tailscale, jacquard-docker-proxy, jacquard-docker-gardien, jacquard-composeur, jacquard-journal' },
  { classe: 'labo', libelle: 'labo (conteneurs de Jacquard : tout libre)', motifs: [/^jacquard-lab-/], exemples: 'jacquard-lab-<nom>' },
  { classe: 'infra', libelle: 'infrastructure (lecture libre ; tout le reste sur carte)',
    motifs: [/^caddy$/, /^crowdsec$/, /^duckdns$/, /^netguard$/, /^port-sync$/, /^gluetun$/, /^jacquard$/, /^jacquard-/, /^relais/, /^status-web$/, /^secdash$/],
    exemples: 'caddy, crowdsec, duckdns, netguard, port-sync, gluetun, jacquard, jacquard-bac-a-sable, relais*, status-web, secdash' },
  // Services qui gardent les données de l’utilisateur (13/12, faille trouvée par le fil NAS : une nouvelle « command » sur
  // paperless/webserver passait sans carte et pouvait effacer ./media ou ./pgdata). Aussi tout conteneur dont un montage
  // tombe sous /volume1/data/ ou /volume1/@home/ (classeConteneur, par les montages réels).
  { classe: 'donnees', libelle: 'données (démarrer / arrêter / redémarrer libres ; compose, mise à jour et suppression sur carte ; jamais command, entrypoint, user ni autre dépôt d’image)',
    motifs: [/^immich/, /^paperless/, /^ghostfolio/, /^wealthfolio/, /^audiobookshelf/, /^jellyfin$/, /^gamevault/, /^n8n/],
    exemples: 'immich* (redis compris), paperless*, ghostfolio*, wealthfolio*, audiobookshelf, jellyfin, gamevault*, n8n' },
  { classe: 'ordinaire', libelle: 'ordinaire (démarrer / arrêter / redémarrer libres ; compose validé et mise à jour versionnée libres, sauf command, entrypoint, user et dépôt d’image sur carte ; suppression sur carte)', motifs: [/./],
    exemples: 'jellyseerr, radarr, sonarr, prowlarr, bazarr, qbittorrent, homepage, atelier-*…' },
];
// Ce que chaque classe permet : 'libre', 'carte' (accord de l’utilisateur), ou absent = refusé.
export const DROITS = {
  interdit: {},
  labo: { demarrer: 'libre', arreter: 'libre', redemarrer: 'libre', supprimer: 'libre' },
  infra: { demarrer: 'carte', arreter: 'carte', redemarrer: 'carte', supprimer: 'carte', mettre_a_jour: 'carte', modifier_compose: 'carte', lire_compose: 'libre' },
  donnees: { demarrer: 'libre', arreter: 'libre', redemarrer: 'libre', supprimer: 'carte', mettre_a_jour: 'carte', modifier_compose: 'carte', lire_compose: 'libre' },
  ordinaire: { demarrer: 'libre', arreter: 'libre', redemarrer: 'libre', supprimer: 'carte', mettre_a_jour: 'libre', modifier_compose: 'libre', lire_compose: 'libre' },
};
/** Classe d'un nom de conteneur. Pur. */
export function classer(nom) {
  const n = String(nom || '').replace(/^\//, '').toLowerCase();
  for (const c of CLASSES) if (c.motifs.some(m => m.test(n))) return c.classe;
  return 'ordinaire';
}
/** Un montage du conteneur (inspect Docker : Mounts) tombe-t-il sous les données de l’utilisateur ? Pur. */
export const MONTAGES_DONNEES = /^\/volume1\/(data|@home)(\/|$)/;
export const monteDesDonnees = inspect => (inspect?.Mounts || []).some(m => MONTAGES_DONNEES.test(String(m?.Source || '')));
/** Classe d'un conteneur trouvé (un « jacquard-lab-* » sans l'étiquette de Jacquard compte comme infrastructure ; un ordinaire
 *  qui monte des données de l’utilisateur compte comme « donnees »). c.brut = inspect Docker si connu. Pur. */
export function classeConteneur(c) {
  const k = classer(c?.nom);
  if (k === 'labo' && !estGere(c)) return 'infra';
  if (k === 'ordinaire' && monteDesDonnees(c?.brut)) return 'donnees';
  return k;
}
/** 'libre' | 'carte' | null (refusé) pour une action sur une classe. Pur. */
export const droit = (classe, action) => DROITS[classe]?.[action] || null;
// Ancien nom (01/12), gardé pour les appelants : « protégé » = classe interdit.
export const estProtege = nom => classer(nom) === 'interdit';
export const MAX_GERES = 10;
export const PORTS = [18000, 18999];
const INTERDITS_MONTAGE = /(^|\/)(\.ssh|comptes|\.jacquard|\.claude|\.codex|\.gemini|secrets(-services)?)(\/|$)|docker\.sock/i;

/** Nom valide pour un conteneur de Jacquard (minuscules, chiffres, tirets). Pur. */
export function nomGere(n) {
  const s = String(n || '').toLowerCase().replace(/^jacquard-lab-/, '').replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  if (!s) throw new Error('nom de conteneur vide');
  return PREFIXE + s;
}
export const estGere = c => !!c && String(c.nom || '').startsWith(PREFIXE) && c.labels?.['jacquard.managed'] === 'true';

/** Spécification de création Docker à partir d'une demande de Jacquard, ou erreur. Pur (sauf l'heure). */
export function specLancement(d, { labo = '/volume1/docker/apps/jacquard-lab', ipPorts = '100.64.0.10' } = {}) {
  const nom = nomGere(d.nom);
  const court = nom.slice(PREFIXE.length);
  const image = String(d.image || '').trim();
  if (!/^[a-z0-9][a-z0-9._\/-]*(:[\w][\w.-]{0,127})?(@sha256:[a-f0-9]{64})?$/i.test(image)) throw new Error(`image invalide : « ${image.slice(0, 80)} »`);
  const cmd = d.commande == null ? undefined : (Array.isArray(d.commande) ? d.commande.map(String) : String(d.commande).split(/\s+/).filter(Boolean));
  const env = Object.entries(d.env || {}).map(([k, v]) => { if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw new Error(`variable invalide : ${k}`); return `${k}=${String(v)}`; });
  const racine = posix.join(labo, court);
  const binds = (d.volumes || []).map(v => {
    const src = posix.normalize(posix.join(racine, String(v.source || '').replace(/^\/+/, '')));
    if (src !== racine && !src.startsWith(racine + '/')) throw new Error(`montage hors de ${racine} refusé`);
    const cible = posix.normalize(String(v.cible || ''));
    if (!cible.startsWith('/') || cible === '/' || INTERDITS_MONTAGE.test(src) || INTERDITS_MONTAGE.test(cible)) throw new Error(`montage refusé : ${cible || '(cible vide)'}`);
    return `${src}:${cible}${v.lecture_seule ? ':ro' : ''}`;
  });
  const expose = {}, liaisons = {};
  for (const p of d.ports || []) {
    const h = Number(p.hote), c = Number(p.conteneur), proto = p.protocole === 'udp' ? 'udp' : 'tcp';
    if (!(h >= PORTS[0] && h <= PORTS[1])) throw new Error(`port de l'hôte ${p.hote} refusé (permis : ${PORTS[0]}-${PORTS[1]})`);
    if (!(c > 0 && c < 65536)) throw new Error(`port du conteneur invalide : ${p.conteneur}`);
    expose[`${c}/${proto}`] = {}; (liaisons[`${c}/${proto}`] ||= []).push({ HostIp: ipPorts, HostPort: String(h) });
  }
  const permanent = !!d.permanent;
  return {
    nom,
    corps: {
      Image: image, ...(cmd ? { Cmd: cmd } : {}), Env: env, ExposedPorts: expose,
      Labels: { 'jacquard.managed': 'true', 'jacquard.projet': String(d.projet || ''), 'jacquard.fil': String(d.fil || ''), 'jacquard.cree_le': new Date().toISOString(), 'jacquard.but': String(d.but || '').slice(0, 200) },
      HostConfig: {
        Binds: binds, PortBindings: liaisons, Privileged: false, NetworkMode: 'bridge', CapAdd: [], Devices: [],
        SecurityOpt: ['no-new-privileges:true'], Memory: Math.min(Number(d.memoire_mo) || 512, 2048) * 1024 * 1024, PidsLimit: 256,
        RestartPolicy: { Name: permanent ? 'unless-stopped' : 'no' }, LogConfig: { Type: 'json-file', Config: { 'max-size': '10m', 'max-file': '2' } },
      },
    },
  };
}

/** Sortie « journaux » de Docker (flux multiplexé sans TTY : en-têtes de 8 octets) → texte. Pur. */
export function demultiplexer(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  if (b.length >= 8 && (b[0] === 1 || b[0] === 2) && b[1] === 0 && b[2] === 0 && b[3] === 0) {
    const out = []; let i = 0;
    while (i + 8 <= b.length) { const n = b.readUInt32BE(i + 4); out.push(b.subarray(i + 8, i + 8 + n)); i += 8 + n; }
    return Buffer.concat(out).toString('utf8');
  }
  return b.toString('utf8');
}

const resumer = c => ({ nom: String((c.Names || [c.Name])[0] || '').replace(/^\//, ''), image: c.Image || c.Config?.Image, etat: c.State?.Status || c.State, statut: c.Status || null, cree: c.Created ? (typeof c.Created === 'number' ? new Date(c.Created * 1000).toISOString() : c.Created) : null, labels: c.Labels || c.Config?.Labels || {}, ports: (c.Ports || []).filter(p => p.PublicPort).map(p => `${p.IP || ''}:${p.PublicPort}->${p.PrivatePort}/${p.Type}`) });

/** Chemin d'API d'une image (les « / » du nom restent tels quels, comme l'attend Docker). Pur. */
export const cheminImage = ref => String(ref || '').split('/').map(x => encodeURIComponent(x).replace(/%3A/gi, ':').replace(/%40/g, '@')).join('/');
const refus = (message, code = 403, extra = {}) => Object.assign(new Error(message), { code, ...extra });
const VERBE = { demarrer: 'démarré', arreter: 'arrêté', redemarrer: 'redémarré', supprimer: 'supprimé (volumes gardés)' };

/**
 * docker(methode, chemin, corps) → { status, buf } (client HTTP du socket-proxy).
 * composeur(action, corps) → résultat (client HTTP du composeur), ou null s'il n'est pas installé.
 */
export function createGardien({ docker, labo, ipPorts, composeur = null }) {
  const J = async (m, p, c) => { const r = await docker(m, p, c); if (r.status >= 400) { let e = ''; try { e = JSON.parse(r.buf.toString()).message; } catch { e = r.buf.toString().slice(0, 200); } throw Object.assign(new Error(`Docker : ${e || `HTTP ${r.status}`}`), { code: r.status }); } try { return r.buf.length ? JSON.parse(r.buf.toString()) : null; } catch { return r.buf.toString(); } };
  async function trouver(nom) {
    const n = String(nom || '').replace(/^\//, '');
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(n)) throw Object.assign(new Error('nom de conteneur invalide'), { code: 400 });
    const c = await J('GET', `/containers/${encodeURIComponent(n)}/json`);
    const t = { id: c.Id, nom: String(c.Name || '').replace(/^\//, ''), labels: c.Config?.Labels || {}, brut: c };
    t.classe = classeConteneur(t);
    return t;
  }
  /** Vérifie le droit ; rend 'libre' ou 'carte' (accord donné), sinon lève une erreur claire (carte: true s'il faut l'accord). */
  function autoriser(c, action, accord) {
    if (c.classe === 'interdit') throw refus(`« ${c.nom} » est de classe interdit : Jacquard n'y touche jamais (lecture seule)`, 403, { classe: c.classe });
    const d = droit(c.classe, action);
    if (!d) throw refus(`« ${action} » n'est pas permis sur « ${c.nom} » (classe ${c.classe})`, 403, { classe: c.classe });
    if (d === 'carte' && !accord) throw refus(`« ${c.nom} » (classe ${c.classe}) : « ${action} » demande l'accord de l’utilisateur (carte)`, 403, { carte: true, classe: c.classe });
    return d;
  }
  async function viaComposeur(action, corps) {
    if (!composeur) throw refus('composeur pas installé (conteneur jacquard-composeur et son jeton absents) : opérations compose indisponibles', 503);
    return composeur(action, corps);
  }
  const actions = {
    async lister({ tous = true } = {}) {
      const l = await J('GET', `/containers/json?all=${tous ? 1 : 0}`);
      return { conteneurs: l.map(resumer).map(({ labels, ...c }) => { const de_jacquard = labels['jacquard.managed'] === 'true' && c.nom.startsWith(PREFIXE); const classe = classeConteneur({ nom: c.nom, labels }); return { ...c, classe, de_jacquard, protege: classe === 'interdit' }; }) };
    },
    async inspecter({ nom }) {
      const c = await trouver(nom), b = c.brut;
      return { nom: c.nom, classe: c.classe, image: b.Config?.Image, etat: b.State?.Status, sante: b.State?.Health?.Status || null, demarre: b.State?.StartedAt, redemarrages: b.RestartCount, politique: b.HostConfig?.RestartPolicy?.Name, memoire_max_mo: Math.round((b.HostConfig?.Memory || 0) / 1048576) || null, cpus: (b.HostConfig?.NanoCpus || 0) / 1e9 || null, reseaux: Object.keys(b.NetworkSettings?.Networks || {}), ports: b.HostConfig?.PortBindings || {}, montages: (b.Mounts || []).map(m => `${m.Source} → ${m.Destination}${m.RW ? '' : ' (lecture seule)'}`), labels: b.Config?.Labels || {}, de_jacquard: estGere(c), protege: c.classe === 'interdit', note: 'variables d’environnement non montrées (secrets possibles)' };
    },
    async journaux({ nom, lignes = 100 }) {
      const c = await trouver(nom);
      const r = await docker('GET', `/containers/${c.id}/logs?stdout=1&stderr=1&timestamps=0&tail=${Math.max(1, Math.min(1000, Number(lignes) || 100))}`);
      if (r.status >= 400) throw Object.assign(new Error(`Docker : journaux refusés (HTTP ${r.status})`), { code: r.status });
      return { nom: c.nom, classe: c.classe, journaux: demultiplexer(r.buf).slice(-40000) };
    },
    async stats({ nom }) {
      const noms = nom ? [(await trouver(nom)).nom] : (await J('GET', '/containers/json')).map(c => String(c.Names[0]).replace(/^\//, ''));
      const out = [];
      for (const n of noms.slice(0, 60)) {
        const s = await J('GET', `/containers/${encodeURIComponent(n)}/stats?stream=false&one-shot=true`).catch(() => null);
        if (!s) continue;
        const cpu = s.cpu_stats, pre = s.precpu_stats, dc = (cpu?.cpu_usage?.total_usage || 0) - (pre?.cpu_usage?.total_usage || 0), ds = (cpu?.system_cpu_usage || 0) - (pre?.system_cpu_usage || 0);
        out.push({ nom: n, classe: classer(n), cpu_pct: ds > 0 ? +((dc / ds) * (cpu.online_cpus || 1) * 100).toFixed(1) : 0, memoire_mo: Math.round((s.memory_stats?.usage || 0) / 1048576), limite_mo: Math.round((s.memory_stats?.limit || 0) / 1048576) });
      }
      return { stats: out };
    },
    async lancer(d) {
      const spec = specLancement(d, { labo, ipPorts });
      if (classer(spec.nom) !== 'labo') throw Object.assign(new Error('nom protégé'), { code: 403 });
      const geres = (await J('GET', '/containers/json?all=1&filters=' + encodeURIComponent(JSON.stringify({ label: ['jacquard.managed=true'] })))).length;
      if (geres >= MAX_GERES) throw Object.assign(new Error(`déjà ${geres} conteneurs de Jacquard (max ${MAX_GERES}) : supprimes-en un d'abord`), { code: 409 });
      const deja = await trouver(spec.nom).catch(() => null);
      if (deja) throw Object.assign(new Error(`« ${spec.nom} » existe déjà (${deja.brut.State?.Status}) : choisis un autre nom ou supprime-le`), { code: 409 });
      const [repo, tag] = (() => { const im = spec.corps.Image; if (im.includes('@')) return [im, '']; const i = im.lastIndexOf(':'); return i > im.lastIndexOf('/') ? [im.slice(0, i), im.slice(i + 1)] : [im, 'latest']; })();
      const t = await docker('POST', `/images/create?fromImage=${encodeURIComponent(repo)}${tag ? `&tag=${encodeURIComponent(tag)}` : ''}`);
      if (t.status >= 400) throw Object.assign(new Error(`image introuvable ou téléchargement refusé : ${t.buf.toString().slice(0, 200)}`), { code: 400 });
      const err = t.buf.toString().split('\n').map(l => { try { return JSON.parse(l); } catch { return null; } }).find(x => x?.error);
      if (err) throw Object.assign(new Error(`téléchargement de l'image : ${err.error}`), { code: 400 });
      const c = await J('POST', `/containers/create?name=${encodeURIComponent(spec.nom)}`, spec.corps);
      await J('POST', `/containers/${c.Id}/start`);
      return { ok: true, nom: spec.nom, classe: 'labo', id: c.Id.slice(0, 12), info: `conteneur ${spec.nom} lancé (${spec.corps.Image})`, ports: Object.values(spec.corps.HostConfig.PortBindings).flat().map(p => `http://${p.HostIp}:${p.HostPort}`) };
    },
    async agir({ nom, action, accord = false }) {
      if (!['demarrer', 'arreter', 'redemarrer', 'supprimer'].includes(action)) throw Object.assign(new Error(`action inconnue : ${action}`), { code: 400 });
      const c = await trouver(nom);
      autoriser(c, action, accord);
      if (action === 'demarrer') await J('POST', `/containers/${c.id}/start`).catch(e => { if (e.code !== 304) throw e; });
      if (action === 'arreter') await J('POST', `/containers/${c.id}/stop?t=20`).catch(e => { if (e.code !== 304) throw e; });
      if (action === 'redemarrer') await J('POST', `/containers/${c.id}/restart?t=20`);
      // v=0 : jamais les volumes, nommés ou anonymes.
      if (action === 'supprimer') await J('DELETE', `/containers/${c.id}?force=1&v=0`);
      const retour = action === 'supprimer' && c.labels['com.docker.compose.project.working_dir'] ? ` ; pour le recréer : docker compose up -d ${c.labels['com.docker.compose.service'] || ''} dans ${c.labels['com.docker.compose.project.working_dir']}` : '';
      return { ok: true, nom: c.nom, classe: c.classe, info: `${c.nom} : ${VERBE[action]}${retour}` };
    },
    /** Supprimer une image que plus aucun conteneur (même arrêté) n'utilise. Toujours sur carte. */
    async supprimer_image({ image, accord = false }) {
      const im = String(image || '').trim();
      if (!/^[a-z0-9][a-z0-9._\/:@-]*$/i.test(im) || im.length > 300) throw refus('image invalide', 400);
      const info = await J('GET', `/images/${cheminImage(im)}/json`);
      const utilisateurs = (await J('GET', '/containers/json?all=1')).filter(c => c.ImageID === info.Id).map(c => String(c.Names?.[0] || '').replace(/^\//, ''));
      if (utilisateurs.length) throw refus(`image « ${im} » encore utilisée par ${utilisateurs.join(', ')} : refusé`, 409);
      if (!accord) throw refus(`supprimer l'image « ${im} » demande l'accord de l’utilisateur (carte)`, 403, { carte: true });
      // Sans force : Docker refuse lui-même une image encore référencée.
      await J('DELETE', `/images/${cheminImage(im)}?force=0&noprune=0`);
      return { ok: true, image: im, info: `image ${im} supprimée (${Math.round((info.Size || 0) / 1048576)} Mo libérés) ; retour : la retélécharger (docker pull ${im})` };
    },
    /**
     * Nouveau service du NAS (07/12) : toujours sur carte. Sans accord, le composeur vérifie la demande (refus immédiat si
     * invalide) et rend le résumé de la carte ; avec l'accord, il écrit apps/<nom>/docker-compose.yml et le lance.
     */
    async creer_service(d = {}) {
      const nom = String(d.nom || '').trim().toLowerCase();
      const classe = classer(nom);
      if (classe !== 'ordinaire') throw refus(`nom « ${nom} » réservé (classe ${classe}) : un nouveau service prend un nom ordinaire`, 403, { classe });
      if (await trouver(nom).catch(() => null)) throw refus(`un conteneur « ${nom} » existe déjà : choisis un autre nom`, 409);
      const corps = { nom, image: d.image, memoire_mo: d.memoire_mo, cpus: d.cpus, env: d.env, volumes: d.volumes, commande: d.commande, ports: d.ports, but: d.but };
      if (!d.accord) {
        const v = await viaComposeur('verifier_creation', corps);
        throw refus(`créer le service « ${nom} » demande l'accord de l’utilisateur (carte)`, 403, { carte: true, classe, resume: v.resume });
      }
      return { ...(await viaComposeur('creer_service', corps)), classe };
    },
    // ---- Fichiers compose et mises à jour : règles ici, travail dans le composeur (qui revérifie la classe).
    async lire_compose({ nom }) {
      const c = await trouver(nom);
      autoriser(c, 'lire_compose', false);
      return { ...(await viaComposeur('lire_compose', { nom: c.nom })), classe: c.classe };
    },
    async mettre_a_jour({ nom, accord = false }) {
      const c = await trouver(nom);
      autoriser(c, 'mettre_a_jour', accord);
      return { ...(await viaComposeur('mettre_a_jour', { nom: c.nom })), classe: c.classe };
    },
    async modifier_compose({ nom, remplacements, texte, accord = false }) {
      const c = await trouver(nom);
      if (!accord && droit(c.classe, 'modifier_compose') === 'carte') {
        autoriser(c, 'modifier_compose', true);
        const v = await viaComposeur('verifier_compose', { nom: c.nom, remplacements, texte, accord: true });
        throw refus(`modifier le compose de « ${c.nom} » (classe ${c.classe}) demande l'accord de l’utilisateur (carte)`, 403, { carte: true, classe: c.classe, resume: v.resume });
      }
      autoriser(c, 'modifier_compose', accord);
      return { ...(await viaComposeur('modifier_compose', { nom: c.nom, remplacements, texte, accord: !!accord })), classe: c.classe };
    },
  };
  return actions;
}

/** Client HTTP du socket-proxy. */
export function clientDocker(base) {
  const u = new URL(base);
  return (methode, chemin, corps) => new Promise((res, rej) => {
    const data = corps == null ? null : JSON.stringify(corps);
    const r = http.request({ host: u.hostname, port: u.port || 2375, path: chemin, method: methode, headers: { ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) }, timeout: 600e3 }, x => {
      const ch = []; x.on('data', c => ch.push(c)); x.on('end', () => res({ status: x.statusCode, buf: Buffer.concat(ch) }));
    });
    r.on('error', rej); r.on('timeout', () => r.destroy(new Error('Docker ne répond pas'))); if (data) r.write(data); r.end();
  });
}

/** Client HTTP du composeur (jeton), ou null s'il n'est pas configuré. Les erreurs gardent leur code HTTP. */
export function clientComposeur(base, jeton, fetchImpl = globalThis.fetch) {
  if (!base || !jeton) return null;
  return async (action, corps) => {
    let r;
    try { r = await fetchImpl(`${base}/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jeton': jeton }, body: JSON.stringify(corps), signal: AbortSignal.timeout(20 * 60e3) }); }
    catch (e) { throw Object.assign(new Error(`composeur injoignable (${e.message})`), { code: 503 }); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || `composeur : HTTP ${r.status}`), { code: r.status, ...(j.rapport ? { rapport: j.rapport } : {}), ...(j.carte ? { carte: true } : {}) });
    return j;
  };
}

// ---------------------------------------------------------------- Service (lancé seulement comme programme)
const estProgramme = process.argv[1] && import.meta.url.endsWith(String(process.argv[1]).replace(/\\/g, '/').split('/').pop());
if (estProgramme) {
  const jeton = readFileSync(process.env.GARDIEN_JETON_FICHIER || '/run/secrets/docker_gardien_jeton', 'utf8').trim();
  if (jeton.length < 32) { console.error('jeton du gardien absent ou trop court'); process.exit(1); }
  // Composeur facultatif : sans lui, les opérations compose répondent 503 (le reste marche).
  const fJc = process.env.COMPOSEUR_JETON_FICHIER || '/run/secrets/docker_composeur_jeton';
  const jetonC = existsSync(fJc) ? readFileSync(fJc, 'utf8').trim() : '';
  const composeur = jetonC.length >= 32 ? clientComposeur(process.env.COMPOSEUR_URL || 'http://jacquard-composeur:7793', jetonC) : null;
  const g = createGardien({ docker: clientDocker(process.env.DOCKER_URL || 'http://jacquard-docker-proxy:2375'), labo: process.env.LABO || '/volume1/docker/apps/jacquard-lab', ipPorts: process.env.IP_PORTS || '100.64.0.10', composeur });
  const egal = t => { const a = Buffer.from(String(t || '')), b = Buffer.from(jeton); return a.length === b.length && timingSafeEqual(a, b); };
  http.createServer((req, res) => {
    const fin = (code, o) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url === '/sante') return fin(200, { ok: true });
    if (req.method !== 'POST' || !egal(req.headers['x-jeton'])) return fin(403, { error: 'refusé' });
    const action = req.url.replace(/^\/+/, '');
    if (!Object.hasOwn(g, action)) return fin(404, { error: 'action inconnue' });
    let d = ''; req.setEncoding('utf8'); req.on('data', c => { d += c; if (d.length > 1e6) req.destroy(); });
    req.on('end', async () => {
      let b; try { b = JSON.parse(d || '{}'); } catch { return fin(400, { error: 'JSON illisible' }); }
      try { const r = await g[action](b); console.log(new Date().toISOString(), action, b.nom || '', b.action || '', 'ok'); fin(200, r); }
      catch (e) { console.log(new Date().toISOString(), action, b.nom || '', b.action || '', 'refus/erreur :', e.message); fin(e.code >= 400 && e.code < 600 ? e.code : 500, { error: e.message, ...(e.carte ? { carte: true } : {}), ...(e.classe ? { classe: e.classe } : {}), ...(e.resume ? { resume: e.resume } : {}), ...(e.rapport ? { rapport: e.rapport } : {}) }); }
    });
  }).listen(Number(process.env.GARDIEN_PORT) || 7792, () => console.log(`gardien Docker de Jacquard prêt${composeur ? ' (composeur relié)' : ' (sans composeur)'}`));
}
