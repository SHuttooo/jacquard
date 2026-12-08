// Outil d'agent « docker_nas » (01/12/2026, classes de conteneurs le 06/12) : gérer les conteneurs du NAS. Jacquard ne touche
// jamais au socket Docker : il appelle le gardien Docker (server/docker-gardien.mjs, conteneur jacquard-docker-gardien) avec son
// jeton ; les fichiers compose et les mises à jour d'image passent du gardien au composeur (server/docker-composeur.mjs).
// Ce qui est libre, sur carte ou refusé dépend de la CLASSE du conteneur (table CLASSES / DROITS du gardien) ; une action
// « carte » part dans « En attente de toi » (exécuteur docker_nas_agir, accord: true).
import { readFileSync, existsSync } from 'node:fs';
import { confServices } from './services-nas.mjs';
import { classer, CLASSES, DROITS, PREFIXE, PORTS } from './docker-gardien.mjs';

export const NOMS_OUTILS_DOCKER = ['docker_nas'];
export const ACTIONS_DOCKER = {
  lister: 'conteneurs du NAS (état, image, ports, classe)',
  inspecter: 'détail d’un conteneur (nom) : santé, plafonds, montages, réseaux, ports',
  journaux: 'dernières lignes des journaux (nom, lignes)',
  stats: 'CPU et mémoire (nom, ou tous)',
  lancer: `lancer un conteneur de Jacquard (nom → ${PREFIXE}<nom>, image, commande, env, ports hôte ${PORTS[0]}-${PORTS[1]}, volumes sous son dossier)`,
  demarrer: 'démarrer (nom)',
  arreter: 'arrêter (nom)',
  redemarrer: 'redémarrer (nom)',
  supprimer: 'supprimer un conteneur (nom ; jamais ses volumes)',
  lire_compose: 'lire le fichier compose du service (nom ; secrets masqués)',
  modifier_compose: 'modifier le compose du service (nom + remplacements [{ ancien, nouveau }] ou texte complet) ; copie, validation, santé, retour arrière automatique',
  mettre_a_jour: 'mettre à jour l’image du service (nom) : pull + recréation, retour arrière automatique si pas en bonne santé',
  supprimer_image: 'supprimer une image inutilisée (image)',
  creer_service: 'créer un NOUVEAU service du NAS, toujours sur carte (nom, image avec sa version, memoire_mo ≤ 4096, cpus, env, volumes sous apps/<nom>/, commande, but) : apps/<nom>/docker-compose.yml sur le réseau nas_default, AUCUN port publié ; retour arrière automatique s’il ne démarre pas en bonne santé',
};
const VERBES = { demarrer: 'démarrer', arreter: 'arrêter', redemarrer: 'redémarrer', supprimer: 'supprimer', mettre_a_jour: 'mettre à jour l’image de', modifier_compose: 'modifier le compose de', creer_service: 'créer le service' };
const RETOURS = {
  demarrer: 'retour : l’arrêter',
  arreter: 'retour : le redémarrer',
  redemarrer: 'sans effet durable',
  supprimer: 'ses volumes et données restent ; retour : le recréer par son compose (docker compose up -d)',
  mettre_a_jour: 'retour arrière automatique sur l’ancienne image s’il ne revient pas en bonne santé',
  modifier_compose: 'copie « .avant-jacquard-<date> » gardée, retour arrière automatique s’il ne revient pas en bonne santé',
  creer_service: 'retour : l’arrêter puis le supprimer (ses fichiers restent dans apps/<nom>/) ; retour arrière automatique s’il ne démarre pas en bonne santé',
};

/** Phrase de carte : quoi, quel conteneur et sa classe, retour arrière possible. Pur. */
export function phraseCarte(action, a = {}, { classe = classer(a.nom), resume = '' } = {}) {
  if (action === 'creer_service') return `Docker : créer le service « ${a.nom} » (${resume || `image ${a.image}, mem_limit ${a.memoire_mo}m, réseau nas_default, aucun port publié`})${a.but ? ` — but : ${String(a.but).slice(0, 160)}` : ''} ; ${RETOURS.creer_service}.`;
  if (action === 'supprimer_image') return `Docker : supprimer l’image « ${a.image} » (plus utilisée par aucun conteneur) ; retour : la retélécharger (docker pull).`;
  const extra = action === 'modifier_compose'
    ? ` : ${resume || 'changement'}${Array.isArray(a.remplacements) ? ` — ${a.remplacements.map(r => `« ${String(r.ancien).slice(0, 120)} » → « ${String(r.nouveau).slice(0, 120)} »`).join(' ; ').slice(0, 600)}` : ' (texte complet)'}`
    : '';
  return `Docker : ${VERBES[action]} « ${a.nom} » (classe ${classe})${extra} ; ${RETOURS[action]}.`;
}
export const FICHIER_JETON = process.env.JACQUARD_DOCKER_GARDIEN_JETON_FICHIER || '/run/secrets/docker_gardien_jeton';

export function createDockerNas({ root, fetchImpl = globalThis.fetch, jeton = null } = {}) {
  const conf = () => confServices(root).docker;
  function lireJeton() {
    if (jeton) return jeton;
    if (!existsSync(FICHIER_JETON)) throw Object.assign(new Error('outil Docker pas encore installé (gardien et jeton absents) : voir docs/services-nas.md, « Docker »'), { code: 503 });
    return readFileSync(FICHIER_JETON, 'utf8').trim();
  }
  async function appel(action, corps = {}) {
    const c = conf();
    if (!c.actif) throw Object.assign(new Error('outil Docker coupé (config/services-nas.yaml, docker.actif: false)'), { code: 503 });
    let r;
    try { r = await fetchImpl(`${c.url}/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jeton': lireJeton() }, body: JSON.stringify(corps), signal: AbortSignal.timeout(['lancer', 'mettre_a_jour', 'modifier_compose', 'creer_service'].includes(action) ? 20 * 60e3 : 60e3) }); }
    catch (e) { throw Object.assign(new Error(`gardien Docker injoignable (${e.message})`), { code: 503 }); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { code: r.status, carte: !!j.carte, classe: j.classe, resume: j.resume });
    return j;
  }
  /**
   * Action d'agent. Rend { resultat } ou { carte: { phrase, input } } quand il faut l'accord de l’utilisateur.
   */
  async function agir(action, a = {}, { projet = '', fil = '' } = {}) {
    if (!ACTIONS_DOCKER[action]) throw Object.assign(new Error(`action inconnue « ${action} ». Actions : ${Object.keys(ACTIONS_DOCKER).join(', ')}`), { code: 400 });
    switch (action) {
      case 'lister': return { resultat: await appel('lister', { tous: a.tous !== false }) };
      case 'inspecter': case 'journaux': case 'stats': return { resultat: await appel(action, { nom: a.nom, lignes: a.lignes }) };
      case 'lancer': return { resultat: await appel('lancer', { nom: a.nom, image: a.image, commande: a.commande, env: a.env, ports: a.ports, volumes: a.volumes, permanent: a.permanent, memoire_mo: a.memoire_mo, but: a.but, projet, fil }) };
      case 'lire_compose': return { resultat: await appel('lire_compose', { nom: a.nom }) };
      case 'creer_service': {
        const corps = { nom: String(a.nom || '').trim().toLowerCase(), image: a.image, memoire_mo: a.memoire_mo, cpus: a.cpus, env: a.env, volumes: a.volumes, commande: a.commande, ports: a.ports, but: a.but };
        if (!corps.nom) throw Object.assign(new Error('nom du service requis'), { code: 400 });
        try { return { resultat: await appel('creer_service', corps) }; }
        catch (e) { if (e.carte) { const input = { action: 'creer_service', ...corps }; return { carte: { phrase: phraseCarte('creer_service', input, { classe: e.classe, resume: e.resume }), input } }; } throw e; }
      }
      case 'supprimer_image': {
        const image = String(a.image || '');
        if (!image) throw Object.assign(new Error('image requise'), { code: 400 });
        try { return { resultat: await appel('supprimer_image', { image }) }; }
        catch (e) { if (e.carte) return { carte: { phrase: phraseCarte('supprimer_image', { image }), input: { image, action: 'supprimer_image' } } }; throw e; }
      }
      default: {
        const nom = String(a.nom || '');
        if (!nom) throw Object.assign(new Error('nom du conteneur requis'), { code: 400 });
        if (classer(nom) === 'interdit') throw Object.assign(new Error(`« ${nom} » est de classe interdit (Vaultwarden, Forgejo, sauvegardes, Tailscale, proxys et gardien Docker, journal) : Jacquard n'y touche jamais`), { code: 403 });
        const corps = { nom, action, ...(action === 'modifier_compose' ? { remplacements: a.remplacements, texte: a.texte } : {}) };
        try { return { resultat: await appel(['mettre_a_jour', 'modifier_compose'].includes(action) ? action : 'agir', corps) }; }
        catch (e) {
          if (e.carte) {
            const input = { nom, action, ...(action === 'modifier_compose' ? (a.remplacements != null ? { remplacements: a.remplacements } : { texte: a.texte }) : {}) };
            return { carte: { phrase: phraseCarte(action, input, { classe: e.classe, resume: e.resume }), input } };
          }
          throw e;
        }
      }
    }
  }
  /** Exécuteur d'une carte validée par l’utilisateur. */
  async function executerAccord(i) {
    const r = i.action === 'creer_service' ? await appel('creer_service', { nom: i.nom, image: i.image, memoire_mo: i.memoire_mo, cpus: i.cpus, env: i.env, volumes: i.volumes, commande: i.commande, ports: i.ports, but: i.but, accord: true })
      : i.action === 'supprimer_image' ? await appel('supprimer_image', { image: i.image, accord: true })
      : ['mettre_a_jour', 'modifier_compose'].includes(i.action) ? await appel(i.action, { nom: i.nom, remplacements: i.remplacements, texte: i.texte, accord: true })
      : await appel('agir', { nom: i.nom, action: i.action, accord: true });
    return { ok: true, info: r.info };
  }
  return { agir, executerAccord, appel };
}

/** Description de l'outil, générée depuis les tables (classes, droits, actions) : elle ne peut pas dériver du code. */
export function descriptionOutilDocker() {
  const droits = k => { const d = DROITS[k]; const l = Object.keys(d).filter(a => d[a] === 'libre'), c = Object.keys(d).filter(a => d[a] === 'carte'); return [l.length ? `libre : ${l.join(', ')}` : '', c.length ? `carte : ${c.join(', ')}` : ''].filter(Boolean).join(' ; ') || 'lecture seule'; };
  const classes = CLASSES.map(c => `${c.classe.toUpperCase()} (${c.exemples}) : ${c.classe === 'interdit' ? 'lecture seule, refusé même avec accord' : droits(c.classe)}`).join(' | ');
  return `Conteneurs Docker du NAS de l’utilisateur, par le gardien Docker de Jacquard (jamais le socket directement). Lire (lister, inspecter, journaux, stats) : libre partout. Chaque conteneur a une CLASSE (rendue dans chaque réponse) : ${classes}. « carte » = demande d'accord à l’utilisateur (« En attente de toi ») qui dit quoi, quel conteneur et le retour arrière. Toujours refusés : supprimer un volume, exec, build, prune ; compose modifié avec mode privilégié, réseau de l'hôte, socket Docker, chemin système, ou sans mem_limit (ou un plafond fortement dépassé) ; supprimer une image encore utilisée. Modifier un compose : lis-le d'abord (lire_compose, secrets masqués), puis donne des remplacements exacts ; seule la section du service visé peut changer ; copie « .avant-jacquard-<date> », validation, attente de la santé et retour arrière automatiques. Images fixées par empreinte (@sha256) : mettre_a_jour ne change rien, change l'empreinte avec modifier_compose. Tes conteneurs : nommés ${PREFIXE}<nom>, dossier /volume1/docker/apps/jacquard-lab/<nom>, ports sur l'IP Tailscale du NAS entre ${PORTS[0]} et ${PORTS[1]}. Bancs d'essai : un conteneur de l'image jacquard:local au nom tiré au hasard (ex. happy_franklin) est un essai lancé par un fil de développement de Jacquard ; souvent « unhealthy » (aucun serveur dedans), il disparaît à la fin de l'essai : ce n'est ni une panne ni une copie suspecte de Jacquard, ne l'annonce pas comme une alerte. Actions — ${Object.entries(ACTIONS_DOCKER).map(([k, v]) => `${k} : ${v}`).join(' ; ')}. Exemples : { action: 'redemarrer', nom: 'bazarr' } ; { action: 'lire_compose', nom: 'radarr' } puis { action: 'modifier_compose', nom: 'radarr', remplacements: [{ ancien: '    mem_limit: 512m', nouveau: '    mem_limit: 768m' }] } ; { action: 'lancer', nom: 'whoami', image: 'traefik/whoami:v1.10', ports: [{ hote: 18080, conteneur: 80 }], but: 'tester' }.`;
}
