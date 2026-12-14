// Routes d'agent des services du NAS, de Docker et de « ce que je sais faire » (01/12/2026), appelées par
// server/routes-agents.mjs ; exécuteurs des cartes (installés au démarrage par server/index.mjs).
import { createServicesNas, ErreurService } from './services-nas.mjs';
import { createDockerNas } from './docker-nas.mjs';
import { lireCapacites } from './capacites.mjs';
import { createServicesCles, declarationsDepuis } from './services-cles.mjs';
import { comptesExternesPartages } from './comptes-externes.mjs';

let svc = null, dock = null;
const services = root => svc ||= createServicesNas({ root });
const docker = root => dock ||= createDockerNas({ root });
// Services par clé API (lot D) : déclarations relues à chaque appel, clé lue dans le coffre des comptes externes.
let cles = null;
export const cles_ = root => cles ||= createServicesCles({ declarations: () => declarationsDepuis(root), cleDe: id => { const c = comptesExternesPartages().pourConnexion(id); return c?.type === 'api' ? c.secret : null; } });

/** Exécuteurs des cartes « En attente de toi » (ne tournent que sur le clic de l’utilisateur). */
export function installerExecuteursNas(EXECUTEURS, root) {
  EXECUTEURS.service_nas_ecrire = async i => { try { return await services(root).ecrire(i); } catch (e) { return { ok: false, info: e.message }; } };
  EXECUTEURS.docker_nas_agir = async i => { try { return await docker(root).executerAccord(i); } catch (e) { return { ok: false, info: e.message }; } };
}

/**
 * action : services_nas | docker_nas | mes_capacites. Rend [code, corps].
 * ctx : { root, from, th, proprio, accords, agentQuota, sensible }
 */
export async function routeNas(action, b, { root, from, th, proprio, accords, agentQuota, base = null, clientNas = null, sensible = false, db = null, journalGarde = null, incognito = false }) {
  if (action === 'mes_capacites') return [200, lireCapacites(root, { domaine: String(b.domaine || '') })];
  if (sensible) return [403, { error: 'projet sensible : pas de services du NAS ni de Docker depuis ce projet (les données sortiraient du projet)' }];
  if (action === 'services_nas') {
    const S = clientNas ?? services(root);
    if (!b.service) { const cles = cles_(root).etat(); return [200, cles.length ? { ...S.etat(), services_a_cle: cles } : S.etat()]; }
    if (agentQuota(from, 'services_nas', 300)) return [429, { error: 'trop d’appels aux services du NAS cette heure-ci' }];
    // Services par clé API (lot D, server/services-cles.mjs) : déclarés dans config/services-cles.yaml, lecture seule,
    // la clé ajoutée par le serveur et jamais rendue. Un nom de service du NAS passe toujours avant.
    { const { ACTIONS } = await import('./services-nas.mjs');
      if (!ACTIONS[b.service] && b.service !== 'wealthfolio' && cles_(root).connu(String(b.service))) {
        try { return [200, await cles_(root).lire(String(b.service), String(b.action || ''), b)]; }
        catch (e) { return [['argument', 'action', 'inconnu'].includes(e.code) ? 400 : ['cle_absente'].includes(e.code) ? 503 : 502, { error: e.message }]; }
      } }
    // Portefeuille bourse (04/12) : lecture seule, montants sur accord de l’utilisateur pour le fil (server/bourse-agents.mjs).
    if (b.service === 'wealthfolio') {
      const { routeBourse } = await import('./bourse-agents.mjs');
      try { return await routeBourse(b, { root, from, th, proprio, accords, db, journalGarde, incognito }); }
      catch (e) { return [502, { error: e.message }]; }
    }
    try {
      const { ACTIONS } = await import('./services-nas.mjs');
      const libre = ACTIONS[b.service]?.libre?.includes(b.action);
      const ecriture = libre || Object.hasOwn(ACTIONS[b.service]?.ecriture || {}, b.action);
      if (!ecriture) return [200, await S.lire(String(b.service), String(b.action || ''), b)];
      if (agentQuota(from, 'services_nas_ecriture', 20)) return [429, { error: 'trop de propositions cette heure-ci' }];
      if (libre) return [200, await S.agirLibre(String(b.service), String(b.action), b, base)];
      const p = await S.preparerEcriture(String(b.service), String(b.action), b);
      const r = accords.deposer({ proprio, from, th, outil: 'service_nas_ecrire', suppression: p.input.action === 'supprimer', input: p.input, phrase: p.phrase, raison: b.raison ? `Services du NAS : ${String(b.raison).slice(0, 200)}` : 'Services du NAS : modification proposée par un agent', cible: p.phrase });
      return [200, { ok: false, en_attente: true, demande: r.numero, info: r.texte }];
    } catch (e) {
      return [e instanceof ErreurService && ['argument', 'action', 'inconnu', 'deja', 'introuvable', 'ecriture'].includes(e.code) ? 400 : e instanceof ErreurService && ['cle_absente', 'coupe'].includes(e.code) ? 503 : 502, { error: e.message }];
    }
  }
  if (action === 'docker_nas') {
    if (agentQuota(from, 'docker_nas', 200)) return [429, { error: 'trop d’appels Docker cette heure-ci' }];
    try {
      const r = await docker(root).agir(String(b.action || ''), b, { projet: from, fil: th });
      if (r.carte) {
        const d = accords.deposer({ proprio, from, th, outil: 'docker_nas_agir', suppression: r.carte.input.action === 'supprimer', input: r.carte.input, phrase: r.carte.phrase, raison: b.raison ? `Docker : ${String(b.raison).slice(0, 200)}` : 'Docker : action qui demande ton accord (classe du conteneur)', cible: r.carte.phrase });
        return [200, { ok: false, en_attente: true, demande: d.numero, info: d.texte }];
      }
      return [200, r.resultat];
    } catch (e) { return [e.code >= 400 && e.code < 600 ? e.code : 502, { error: e.message }]; }
  }
  return [404, { error: 'action inconnue' }];
}
