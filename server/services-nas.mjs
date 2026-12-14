// Services du NAS pour les agents (01/12/2026) : Immich, Paperless-ngx, Jellyfin, Jellyseerr, Radarr, Sonarr, Prowlarr,
// Bazarr, qBittorrent, Audiobookshelf, n8n, gardien des services. Un seul outil d'agent, « services_nas » (server/mcp.mjs),
// route /api/agent/services_nas (server/routes-agents.mjs).
//
// - LECTURE : libre (chercher, lister, lire un document, file de téléchargement, calendrier…). Résultats courts.
// - ÉCRITURE (demander un film, ajouter / retirer une série, activer un workflow…) : sur carte sauf actions libres explicites de Paperless et Immich. preparerEcriture() rend
//   une proposition ; la route la dépose en carte « En attente de toi » (accords.deposer) et l'exécuteur service_nas_ecrire ne
//   tourne que sur le clic de l’utilisateur. Supprimer des FICHIERS de médias n'est jamais proposé (deleteFiles=false).
// - Clés : fichier secret hors dépôt (config/services-nas.yaml, docs/services-nas.md), jamais renvoyées aux agents ni écrites
//   dans un journal. Un service sans clé répond « clé absente » avec l'étape à faire par l’utilisateur.
import { documentsNas, libres } from './documents-nas.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import YAML from 'yaml';

export const NOMS_OUTILS_SERVICES = ['services_nas'];
export const FICHIER_CLES = process.env.JACQUARD_SERVICES_CLES || '/run/secrets/services_nas';
const CLES_SECOURS = join(homedir(), '.jacquard', 'services-nas.json');

/** Actions par service : lecture (libre) et libre (écriture directe) et ecriture (carte). Sert à l'outil, à la doc et aux tests. */
export const ACTIONS = {
  immich: { lecture: { chercher: 'photos par description (recherche intelligente : « plage au coucher du soleil », « chat noir »)', recents: 'dernières photos', albums: 'liste des albums', album: 'photos d’un album (id)', stats: 'nombre de photos et vidéos' }, libre: libres.immich, ecriture: { supprimer: 'corbeille seulement (id)' } },
  paperless: { lecture: { chercher: 'documents en plein texte (OCR)', lire: 'texte d’un document (id)', recents: 'derniers documents', tags: 'étiquettes', correspondants: 'correspondants' }, libre: libres.paperless, ecriture: { supprimer: 'corbeille seulement (id)' } },
  jellyfin: { lecture: { chercher: 'films, séries, épisodes de la médiathèque', recents: 'derniers ajouts', en_cours: 'ce qui est en lecture en ce moment', bibliotheques: 'bibliothèques' }, ecriture: {} },
  jellyseerr: { lecture: { chercher: 'films / séries (catalogue TMDB) et leur état chez l’utilisateur', demandes: 'demandes et leur état' }, ecriture: { demander: 'demander un film ou une série (tmdb_id, type)' } },
  radarr: { lecture: { chercher: 'film dans la bibliothèque, sinon candidats à ajouter', calendrier: 'sorties à venir', file: 'téléchargements en cours' }, ecriture: { ajouter: 'ajouter un film (tmdb_id) et le chercher', retirer: 'retirer un film de Radarr (id ; les fichiers restent)' } },
  sonarr: { lecture: { chercher: 'série dans la bibliothèque, sinon candidats à ajouter', calendrier: 'épisodes à venir', file: 'téléchargements en cours' }, ecriture: { ajouter: 'ajouter une série (tvdb_id) et chercher les épisodes', retirer: 'retirer une série de Sonarr (id ; les fichiers restent)' } },
  prowlarr: { lecture: { indexeurs: 'indexeurs et leur état', chercher: 'recherche de versions sur les indexeurs (lecture seule)' }, ecriture: {} },
  bazarr: { lecture: { manquants: 'sous-titres manquants (films et épisodes)' }, ecriture: {} },
  qbittorrent: { lecture: { torrents: 'torrents (état, progression, vitesse)' }, ecriture: { pause: 'mettre en pause un torrent (hash)', reprendre: 'reprendre un torrent (hash)' } },
  audiobookshelf: { lecture: { bibliotheques: 'bibliothèques', chercher: 'livre audio ou podcast', en_cours: 'écoutes en cours' }, ecriture: {} },
  n8n: { lecture: { workflows: 'automatisations et si elles sont actives', executions: 'dernières exécutions' }, ecriture: { activer: 'activer un workflow (id)', desactiver: 'désactiver un workflow (id)' } },
  gardien: { lecture: { etat: 'état des services du NAS (surveillance et réparation automatique)' }, ecriture: {} },
  // Portefeuille bourse (04/12) : lecture seule, servie par server/bourse-agents.mjs (montants = accord de l’utilisateur pour le fil).
  wealthfolio: { lecture: { positions: 'titres détenus (nom, compte, poids %, perf %)', comptes: 'comptes et leur poids %', resume: 'répartition en %, principales lignes, performance %' }, ecriture: {} },
};
const ETAPES_CLE = {
  immich: 'Immich (http://100.64.0.10:2283) › avatar en haut à droite › Account Settings › API Keys › New API Key (nom « jacquard », droits : all, ou asset.read+album.read+library.read, plus asset.upload+album.create+albumAsset.create pour immich_importer)',
  paperless: 'Paperless (http://100.64.0.10:8000) › avatar en haut à droite › My Profile › API Auth Token › Regenerate (icône ↻), puis copier le jeton',
  audiobookshelf: 'Audiobookshelf (http://100.64.0.10:13378) › Settings › Users › ton compte › API Token (copier)',
  n8n: 'n8n (http://100.64.0.10:5678) › Settings › n8n API › Create an API key (nom « jacquard »)',
  qbittorrent: 'identifiant et mot de passe de l’interface web qBittorrent (http://100.64.0.10:8080)',
  wealthfolio: 'mot de passe de Wealthfolio (fichier /volume1/docker/apps/wealthfolio/MOT-DE-PASSE.txt), rangé par /volume1/docker/apps/jacquard/secrets-services/ajouter-cle.sh wealthfolio',
};
const MAX = 20;
const court = (s, n = 300) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const date = s => s ? String(s).slice(0, 10) : null;

function lireYaml(f) { try { return YAML.parse(readFileSync(f, 'utf8')) || {}; } catch { return {}; } }

/** Configuration (config/services-nas.yaml) : services avec leur URL. Pur hormis la lecture du fichier. */
export function confServices(root) {
  const y = lireYaml(join(root, 'config', 'services-nas.yaml'));
  const hote = String(process.env.JACQUARD_SERVICES_HOTE || y.hote || 'http://100.64.0.10').replace(/\/+$/, '');
  const services = {};
  for (const [id, s] of Object.entries(y.services || {})) {
    if (!ACTIONS[id]) continue;
    services[id] = { id, nom: s.nom || id, auth: s.auth || 'cle', actif: s.actif !== false, url: String(s.url || `${hote}:${s.port}`).replace(/\/+$/, ''), profil: s.profil || null };
  }
  return { actif: y.actif !== false, hote, delai_s: Number(y.delai_s) || 15, services, docker: { actif: y.docker?.actif !== false, url: process.env.JACQUARD_DOCKER_GARDIEN_URL || y.docker?.url || 'http://jacquard-docker-gardien:7792', labo: y.docker?.labo || '/volume1/docker/apps/jacquard-lab' } };
}

/** Clés (fichier secret). Jamais renvoyées telles quelles : seulement « présente / absente ». */
export function lireCles(fichier = null) {
  for (const f of [fichier, FICHIER_CLES, CLES_SECOURS].filter(Boolean)) {
    try { if (existsSync(f)) return JSON.parse(readFileSync(f, 'utf8')) || {}; } catch {}
  }
  return {};
}

export class ErreurService extends Error { constructor(code, message) { super(message); this.code = code; } }

/**
 * Client des services. deps : { root, fetchImpl, cles (objet, pour les tests), fichierCles }.
 * lire(service, action, args) → résultat court ; preparerEcriture(...) → { phrase, input } ; ecrire(input) → { ok, info }.
 */
export function createServicesNas({ root, fetchImpl = globalThis.fetch, cles = null, fichierCles = null } = {}) {
  const conf = () => confServices(root);
  const docs = documentsNas(requete, ErreurService);
  const K = () => cles || lireCles(fichierCles);
  const cache = new Map(); // petites tables (étiquettes, utilisateur Jellyfin) : 10 min
  const memo = async (k, f) => { const c = cache.get(k); if (c && Date.now() - c.t < 600e3) return c.v; const v = await f(); cache.set(k, { t: Date.now(), v }); return v; };

  function service(id) {
    const c = conf();
    if (!c.actif) throw new ErreurService('coupe', 'services du NAS coupés (config/services-nas.yaml, actif: false)');
    const s = c.services[id];
    if (!s) throw new ErreurService('inconnu', `service inconnu : « ${id} ». Services : ${Object.keys(c.services).join(', ')}`);
    if (!s.actif) throw new ErreurService('coupe', `${s.nom} est coupé dans config/services-nas.yaml`);
    return { ...s, delai: c.delai_s };
  }
  function secret(s) {
    const k = K()[s.id] || {};
    if (s.auth === 'aucune') return k;
    if (s.auth === 'identifiants' ? !(k.utilisateur && k.mot_de_passe) : !k.cle)
      throw new ErreurService('cle_absente', `${s.nom} : ${s.auth === 'identifiants' ? 'identifiants absents' : 'clé absente'} — l’utilisateur doit la créer : ${ETAPES_CLE[s.id] || 'voir docs/services-nas.md'}, ${s.id === 'wealthfolio' ? 'voir docs/services-nas.md' : 'puis lancer en SSH sh deploy/nas/ajouter-cle.sh ' + s.id}. Dis-le-lui en une ligne avec demander_a_utilisateur si ce n'est pas déjà en attente.`);
    return k;
  }
  function entetes(s, k) {
    switch (s.id) {
      case 'jellyfin': return { authorization: `MediaBrowser Client="Jacquard", Device="NAS", DeviceId="jacquard", Version="1", Token="${k.cle}"` };
      case 'paperless': return { authorization: `Token ${k.cle}`, accept: 'application/json; version=5' };
      case 'audiobookshelf': return { authorization: `Bearer ${k.cle}` };
      case 'n8n': return { 'x-n8n-api-key': k.cle };
      case 'bazarr': return { 'x-api-key': k.cle };
      case 'immich': return { 'x-api-key': k.cle, accept: 'application/json' };
      case 'gardien': case 'qbittorrent': return {};
      default: return { 'x-api-key': k.cle };
    }
  }
  const sidQbit = new Map();
  async function requete(s, chemin, { methode = 'GET', corps = null, forme = null, multipart = null, brut = false } = {}) {
    const k = secret(s);
    const h = { ...entetes(s, k) };
    if (s.id === 'qbittorrent') {
      h.referer = s.url;
      if (!sidQbit.get(s.url)) sidQbit.set(s.url, await connexionQbit(s, k));
      h.cookie = sidQbit.get(s.url);
    }
    let body = multipart ?? undefined;
    if (corps != null) { h['content-type'] = 'application/json'; body = JSON.stringify(corps); }
    if (forme != null) { h['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(forme).toString(); }
    let r;
    try { r = await fetchImpl(`${s.url}${chemin}`, { method: methode, headers: h, body, signal: AbortSignal.timeout(s.delai * 1000), redirect: 'manual' }); }
    catch (e) { throw new ErreurService('injoignable', `${s.nom} injoignable (${e?.name === 'TimeoutError' ? `pas de réponse en ${s.delai} s` : e.message})`); }
    if (r.status === 401 || r.status === 403) { if (s.id === 'qbittorrent') sidQbit.delete(s.url); throw new ErreurService('refuse', `${s.nom} refuse la clé (HTTP ${r.status}) : clé fausse ou révoquée, à refaire par l’utilisateur (${ETAPES_CLE[s.id] || 'docs/services-nas.md'})`); }
    if (r.status >= 300 && r.status < 400) throw new ErreurService('refuse', `${s.nom} renvoie vers une page de connexion (HTTP ${r.status}) : clé absente ou refusée`);
    const texte = await r.text();
    if (!r.ok) throw new ErreurService('erreur', `${s.nom} : HTTP ${r.status}`);
    if (brut) return texte;
    try { return texte ? JSON.parse(texte) : null; } catch { return texte; }
  }
  async function connexionQbit(s, k) {
    const r = await fetchImpl(`${s.url}/api/v2/auth/login`, { method: 'POST', headers: { referer: s.url, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ username: k.utilisateur, password: k.mot_de_passe }).toString(), signal: AbortSignal.timeout(s.delai * 1000), redirect: 'manual' });
    const c = (r.headers.get('set-cookie') || '').match(/SID=[^;]+/);
    if (!r.ok || !c) throw new ErreurService('refuse', `${s.nom} refuse les identifiants`);
    return c[0];
  }
  const q = o => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v != null && v !== '') p.set(k, String(v)); const t = p.toString(); return t ? `?${t}` : ''; };
  const borne = (n, d = 10) => Math.max(1, Math.min(MAX, Math.floor(Number(n) || d)));
  const exiger = (v, nom) => { if (v == null || v === '') throw new ErreurService('argument', `argument « ${nom} » requis`); return v; };

  // ---------------------------------------------------------------- Lectures
  const LECTURES = {
    immich: {
      async chercher(s, a) {
        const r = await requete(s, '/api/search/smart', { methode: 'POST', corps: { query: String(exiger(a.recherche, 'recherche')), size: borne(a.limite, 12) } });
        return { photos: (r?.assets?.items || []).slice(0, borne(a.limite, 12)).map(x => photo(s, x)) };
      },
      async recents(s, a) {
        const r = await requete(s, '/api/search/metadata', { methode: 'POST', corps: { order: 'desc', size: borne(a.limite, 12), withExif: true } });
        return { photos: (r?.assets?.items || []).map(x => photo(s, x)) };
      },
      async albums(s) {
        const r = await requete(s, '/api/albums');
        return { albums: (r || []).map(x => ({ id: x.id, nom: x.albumName, photos: x.assetCount, debut: date(x.startDate), fin: date(x.endDate), lien: `${s.url}/albums/${x.id}` })).slice(0, 60) };
      },
      async album(s, a) {
        const r = await requete(s, `/api/albums/${encodeURIComponent(exiger(a.id, 'id'))}`);
        return { nom: r?.albumName, photos: r?.assetCount, lien: `${s.url}/albums/${r?.id}`, extrait: (r?.assets || []).slice(0, borne(a.limite, 12)).map(x => photo(s, x)) };
      },
      async stats(s) {
        const r = await requete(s, '/api/assets/statistics');
        return { photos: r?.images, videos: r?.videos, total: r?.total };
      },
    },
    paperless: {
      async chercher(s, a) {
        const r = await requete(s, `/api/documents/${q({ query: exiger(a.recherche, 'recherche'), page_size: borne(a.limite, 10) })}`);
        return { total: r?.count, documents: await documents(s, r?.results || []) };
      },
      async recents(s, a) {
        const r = await requete(s, `/api/documents/${q({ ordering: '-added', page_size: borne(a.limite, 10) })}`);
        return { total: r?.count, documents: await documents(s, r?.results || []) };
      },
      async lire(s, a) {
        const d = await requete(s, `/api/documents/${encodeURIComponent(exiger(a.id, 'id'))}/`);
        const [doc] = await documents(s, [d]);
        const t = String(d?.content || ''), depuis = Math.max(0, Number(a.depuis) || 0), n = 12000;
        return { ...doc, texte: t.slice(depuis, depuis + n), longueur: t.length, ...(t.length > depuis + n ? { suite: `services_nas { service: 'paperless', action: 'lire', id: ${d.id}, depuis: ${depuis + n} }` } : {}) };
      },
      async tags(s) { return { tags: Object.values(await tablePaperless(s, 'tags')) }; },
      async correspondants(s) { return { correspondants: Object.values(await tablePaperless(s, 'correspondents')) }; },
    },
    jellyfin: {
      async chercher(s, a) {
        const r = await requete(s, `/Items${q({ searchTerm: exiger(a.recherche, 'recherche'), IncludeItemTypes: 'Movie,Series,Episode', Recursive: 'true', Limit: borne(a.limite, 12), Fields: 'ProductionYear,Overview,DateCreated' })}`);
        return { resultats: (r?.Items || []).map(x => media(s, x)) };
      },
      async recents(s, a) {
        const u = await utilisateurJellyfin(s);
        const r = await requete(s, `/Users/${u}/Items/Latest${q({ Limit: borne(a.limite, 12), Fields: 'ProductionYear,DateCreated' })}`);
        return { ajouts: (r || []).map(x => media(s, x)) };
      },
      async en_cours(s) {
        const r = await requete(s, `/Sessions${q({ activeWithinSeconds: 900 })}`);
        const l = (r || []).filter(x => x.NowPlayingItem).map(x => ({ qui: x.UserName, appareil: `${x.Client || ''} ${x.DeviceName || ''}`.trim(), titre: x.NowPlayingItem.SeriesName ? `${x.NowPlayingItem.SeriesName} — ${x.NowPlayingItem.Name}` : x.NowPlayingItem.Name, en_pause: !!x.PlayState?.IsPaused }));
        return { lectures: l, note: l.length ? undefined : 'rien en lecture en ce moment' };
      },
      async bibliotheques(s) {
        const r = await requete(s, '/Library/VirtualFolders');
        return { bibliotheques: (r || []).map(x => ({ nom: x.Name, type: x.CollectionType })) };
      },
    },
    jellyseerr: {
      async chercher(s, a) {
        const r = await requete(s, `/api/v1/search?query=${encodeURIComponent(String(exiger(a.recherche, 'recherche')))}&page=1`);
        return { resultats: (r?.results || []).filter(x => x.mediaType === 'movie' || x.mediaType === 'tv').slice(0, borne(a.limite, 10)).map(x => ({ tmdb_id: x.id, type: x.mediaType === 'movie' ? 'film' : 'serie', titre: x.title || x.name, annee: (x.releaseDate || x.firstAirDate || '').slice(0, 4) || null, etat: ETAT_MEDIA[x.mediaInfo?.status] || 'pas demandé', resume: court(x.overview, 160) })) };
      },
      async demandes(s, a) {
        const r = await requete(s, `/api/v1/request${q({ take: borne(a.limite, 10), skip: 0, sort: 'added', filter: a.filtre || 'all' })}`);
        const l = await Promise.all((r?.results || []).map(async x => {
          const t = x.media?.tmdbId ? await memo(`js:${x.type}:${x.media.tmdbId}`, () => requete(s, `/api/v1/${x.type === 'tv' ? 'tv' : 'movie'}/${x.media.tmdbId}`).catch(() => null)) : null;
          return { id: x.id, type: x.type === 'tv' ? 'serie' : 'film', titre: t?.title || t?.name || `tmdb ${x.media?.tmdbId}`, demande: ETAT_DEMANDE[x.status] || x.status, media: ETAT_MEDIA[x.media?.status] || null, par: x.requestedBy?.displayName || null, le: date(x.createdAt) };
        }));
        return { total: r?.pageInfo?.results, demandes: l };
      },
    },
    radarr: {
      async chercher(s, a) { return chercherArr(s, a, 'movie'); },
      async calendrier(s, a) {
        const r = await requete(s, `/api/v3/calendar${q(periode(a))}`);
        return { sorties: (r || []).slice(0, MAX).map(x => ({ id: x.id, titre: x.title, annee: x.year, cinema: date(x.inCinemas), numerique: date(x.digitalRelease), physique: date(x.physicalRelease), telecharge: !!x.hasFile })) };
      },
      async file(s) { return fileArr(s, 'movie'); },
    },
    sonarr: {
      async chercher(s, a) { return chercherArr(s, a, 'series'); },
      async calendrier(s, a) {
        const r = await requete(s, `/api/v3/calendar${q({ ...periode(a), includeSeries: 'true' })}`);
        return { episodes: (r || []).slice(0, MAX * 2).map(x => ({ serie: x.series?.title, episode: `S${String(x.seasonNumber).padStart(2, '0')}E${String(x.episodeNumber).padStart(2, '0')}`, titre: x.title, diffusion: x.airDateUtc ? x.airDateUtc.slice(0, 16).replace('T', ' ') : null, telecharge: !!x.hasFile })) };
      },
      async file(s) { return fileArr(s, 'series'); },
    },
    prowlarr: {
      async indexeurs(s) {
        const r = await requete(s, '/api/v1/indexer');
        return { indexeurs: (r || []).map(x => ({ id: x.id, nom: x.name, actif: x.enable, protocole: x.protocol })) };
      },
      async chercher(s, a) {
        const r = await requete(s, `/api/v1/search${q({ query: exiger(a.recherche, 'recherche'), type: 'search', limit: 50 })}`);
        return { versions: (r || []).sort((x, y) => (y.seeders || 0) - (x.seeders || 0)).slice(0, borne(a.limite, 10)).map(x => ({ titre: x.title, indexeur: x.indexer, taille_go: x.size ? +(x.size / 1e9).toFixed(2) : null, sources: x.seeders ?? null, publie: date(x.publishDate) })), note: 'lecture seule : pour récupérer un film ou une série, passer par radarr/sonarr ajouter ou jellyseerr demander' };
      },
    },
    bazarr: {
      async manquants(s, a) {
        const n = borne(a.limite, 10);
        const [f, e] = await Promise.all([requete(s, `/api/movies/wanted${q({ start: 0, length: n })}`), requete(s, `/api/episodes/wanted${q({ start: 0, length: n })}`)]);
        const langues = l => (l || []).map(x => x.name || x.code2 || x).join(', ');
        return { films: { total: f?.total, liste: (f?.data || []).map(x => ({ titre: x.title, manque: langues(x.missing_subtitles) })) }, episodes: { total: e?.total, liste: (e?.data || []).map(x => ({ serie: x.seriesTitle, episode: x.episode_number, titre: x.episodeTitle, manque: langues(x.missing_subtitles) })) } };
      },
    },
    qbittorrent: {
      async torrents(s, a) {
        const r = await requete(s, `/api/v2/torrents/info${q({ filter: a.filtre || 'all', sort: 'added_on', reverse: 'true', limit: borne(a.limite, 15) })}`);
        return { torrents: (r || []).map(x => ({ hash: x.hash, nom: x.name, etat: x.state, progression: `${Math.round((x.progress || 0) * 100)} %`, taille_go: +(x.size / 1e9).toFixed(2), vitesse_ko_s: Math.round((x.dlspeed || 0) / 1024), reste_min: x.eta && x.eta < 8640000 ? Math.round(x.eta / 60) : null })) };
      },
    },
    audiobookshelf: {
      async bibliotheques(s) { const r = await requete(s, '/api/libraries'); return { bibliotheques: (r?.libraries || []).map(x => ({ id: x.id, nom: x.name, type: x.mediaType })) }; },
      async chercher(s, a) {
        const libs = (await requete(s, '/api/libraries'))?.libraries || [];
        const out = [];
        for (const l of libs) {
          const r = await requete(s, `/api/libraries/${l.id}/search${q({ q: exiger(a.recherche, 'recherche'), limit: borne(a.limite, 8) })}`);
          for (const x of [...(r?.book || []), ...(r?.podcast || [])]) { const m = x.libraryItem?.media?.metadata || {}; out.push({ bibliotheque: l.name, titre: m.title, auteur: m.authorName || m.author || null, lien: `${s.url}/item/${x.libraryItem?.id}` }); }
        }
        return { resultats: out.slice(0, borne(a.limite, 10)) };
      },
      async en_cours(s) { const r = await requete(s, '/api/me/items-in-progress'); return { en_cours: (r?.libraryItems || []).slice(0, MAX).map(x => ({ titre: x.media?.metadata?.title, auteur: x.media?.metadata?.authorName || null })) }; },
    },
    n8n: {
      async workflows(s) { const r = await requete(s, `/api/v1/workflows${q({ limit: 100 })}`); return { workflows: (r?.data || []).map(x => ({ id: x.id, nom: x.name, actif: !!x.active, modifie: date(x.updatedAt) })) }; },
      async executions(s, a) { const r = await requete(s, `/api/v1/executions${q({ limit: borne(a.limite, 15) })}`); return { executions: (r?.data || []).map(x => ({ id: x.id, workflow: x.workflowId, etat: x.status || (x.finished ? 'success' : 'en cours'), debut: x.startedAt, fin: x.stoppedAt })) }; },
    },
    gardien: {
      async etat(s) { const r = await requete(s, '/gardien.json'); return { etat: r?.etat, detail: r?.message, repares: r?.repares, casses: r?.casses, verifie: r?.verifie }; },
    },
  };
  const ETAT_MEDIA = { 1: 'inconnu', 2: 'demandé (en attente)', 3: 'en cours', 4: 'en partie disponible', 5: 'disponible', 6: 'supprimé' };
  const ETAT_DEMANDE = { 1: 'en attente de validation', 2: 'validée', 3: 'refusée', 4: 'échec', 5: 'terminée' };
  function photo(s, x) {
    const e = x.exifInfo || {};
    return { id: x.id, fichier: x.originalFileName, type: x.type === 'VIDEO' ? 'vidéo' : 'photo', le: date(x.localDateTime || x.fileCreatedAt), lieu: [e.city, e.country].filter(Boolean).join(', ') || null, lien: `${s.url}/photos/${x.id}` };
  }
  function media(s, x) {
    return { id: x.Id, type: { Movie: 'film', Series: 'série', Episode: 'épisode' }[x.Type] || x.Type, titre: x.SeriesName ? `${x.SeriesName} — ${x.Name}` : x.Name, annee: x.ProductionYear || null, ajoute: date(x.DateCreated), lien: `${s.url}/web/#/details?id=${x.Id}` };
  }
  async function utilisateurJellyfin(s) {
    return memo(`jf:${s.url}`, async () => {
      const us = await requete(s, '/Users');
      const u = (us || []).find(x => x.Policy?.IsAdministrator) || (us || [])[0];
      if (!u) throw new ErreurService('erreur', 'Jellyfin : aucun utilisateur');
      return u.Id;
    });
  }
  async function tablePaperless(s, quoi) {
    return memo(`pl:${quoi}`, async () => {
      const r = await requete(s, `/api/${quoi}/${q({ page_size: 500 })}`);
      return Object.fromEntries((r?.results || []).map(x => [x.id, { id: x.id, nom: x.name, documents: x.document_count }]));
    });
  }
  async function documents(s, liste) {
    const [tags, corr, types] = await Promise.all(['tags', 'correspondents', 'document_types'].map(t => tablePaperless(s, t).catch(() => ({}))));
    return liste.map(d => ({ id: d.id, titre: d.title, date: date(d.created), correspondant: corr[d.correspondent]?.nom || null, type: types[d.document_type]?.nom || null, tags: (d.tags || []).map(t => tags[t]?.nom || t), extrait: d.__search_hit__?.highlights ? court(String(d.__search_hit__.highlights).replace(/<\/?span[^>]*>/g, ''), 240) : undefined, lien: `${s.url}/documents/${d.id}/details` }));
  }
  function periode(a) {
    const j = Math.max(1, Math.min(90, Number(a.jours) || 14));
    const debut = a.depuis ? new Date(a.depuis) : new Date();
    return { start: debut.toISOString().slice(0, 10), end: new Date(debut.getTime() + j * 864e5).toISOString().slice(0, 10) };
  }
  async function chercherArr(s, a, genre) {
    const terme = String(exiger(a.recherche, 'recherche')), t = norm(terme);
    const lib = await requete(s, genre === 'movie' ? '/api/v3/movie' : '/api/v3/series');
    const dans = (lib || []).filter(x => norm(`${x.title} ${x.originalTitle || ''} ${(x.alternateTitles || []).map(y => y.title).join(' ')}`).includes(t)).slice(0, 10)
      .map(x => genre === 'movie'
        ? { id: x.id, titre: x.title, annee: x.year, telecharge: !!x.hasFile, surveille: x.monitored, taille_go: x.sizeOnDisk ? +(x.sizeOnDisk / 1e9).toFixed(1) : 0 }
        : { id: x.id, titre: x.title, annee: x.year, episodes: `${x.statistics?.episodeFileCount ?? '?'}/${x.statistics?.episodeCount ?? '?'}`, surveille: x.monitored, etat: x.status });
    if (dans.length && !a.candidats) return { dans_la_bibliotheque: dans };
    const l = await requete(s, `/api/v3/${genre}/lookup${q({ term: terme })}`);
    const candidats = (l || []).slice(0, borne(a.limite, 8)).map(x => genre === 'movie'
      ? { tmdb_id: x.tmdbId, titre: x.title, annee: x.year, deja: !!x.id, resume: court(x.overview, 140) }
      : { tvdb_id: x.tvdbId, titre: x.title, annee: x.year, saisons: x.statistics?.seasonCount ?? (x.seasons || []).length, deja: !!x.id, resume: court(x.overview, 140) });
    return { dans_la_bibliotheque: dans, candidats, note: `Pour en ajouter un : services_nas { service: '${s.id}', action: 'ajouter', ${genre === 'movie' ? 'tmdb_id' : 'tvdb_id'}: … } (carte à valider par l’utilisateur). Ou plus simple pour lui : jellyseerr demander.` };
  }
  async function fileArr(s, genre) {
    const r = await requete(s, `/api/v3/queue${q({ pageSize: 50, [genre === 'movie' ? 'includeMovie' : 'includeSeries']: 'true', ...(genre === 'series' ? { includeEpisode: 'true' } : {}) })}`);
    return { total: r?.totalRecords ?? 0, telechargements: (r?.records || []).slice(0, MAX).map(x => ({ titre: genre === 'movie' ? (x.movie?.title || x.title) : `${x.series?.title || ''} ${x.episode ? `S${String(x.episode.seasonNumber).padStart(2, '0')}E${String(x.episode.episodeNumber).padStart(2, '0')}` : ''}`.trim() || x.title, etat: x.trackedDownloadState || x.status, progression: x.size ? `${Math.round((1 - (x.sizeleft || 0) / x.size) * 100)} %` : null, reste: x.timeleft || null, alerte: (x.statusMessages || []).flatMap(m => m.messages || []).slice(0, 2).join(' ; ') || undefined })) };
  }
  const norm = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  /** Lecture : libre. */
  async function lire(id, action, args = {}) {
    const s = service(id);
    const f = Object.hasOwn(LECTURES[id] || {}, action) && LECTURES[id][action];
    if (!f) {
      if (ACTIONS[id]?.ecriture?.[action]) throw new ErreurService('ecriture', `« ${action} » modifie ${s.nom} : passe par la même commande, elle part en carte pour l’utilisateur`);
      throw new ErreurService('action', `${s.nom} : action inconnue « ${action} ». Lecture : ${Object.keys(ACTIONS[id].lecture).join(', ')}${Object.keys(ACTIONS[id].ecriture).length ? ` ; avec accord : ${Object.keys(ACTIONS[id].ecriture).join(', ')}` : ''}`);
    }
    return { service: s.nom, action, ...(await f(s, args || {})) };
  }

  /** Écriture : proposition à déposer en carte (rien n'est fait ici, sauf des lectures pour nommer la cible). */
  async function preparerEcriture(id, action, a = {}) {
    const s = service(id);
    if (!Object.hasOwn(ACTIONS[id]?.ecriture || {}, action)) throw new ErreurService('action', `${s.nom} : « ${action} » n'est pas une action d'écriture connue`);
    secret(s);
    if (action === 'supprimer' && Object.hasOwn(libres, id)) return docs.carte(s, a);
    const P = (phrase, input) => ({ phrase, input: { service: id, action, ...input } });
    switch (`${id}:${action}`) {
      case 'jellyseerr:demander': {
        const type = /^(tv|serie|série|series)$/i.test(String(a.type || '')) ? 'tv' : 'movie';
        const tmdb = Number(exiger(a.tmdb_id, 'tmdb_id'));
        const d = await requete(s, `/api/v1/${type}/${tmdb}`);
        const titre = d?.title || d?.name || `tmdb ${tmdb}`, annee = (d?.releaseDate || d?.firstAirDate || '').slice(0, 4);
        if (d?.mediaInfo?.status >= 2 && d?.mediaInfo?.status !== 6) throw new ErreurService('deja', `« ${titre} » est déjà ${ETAT_MEDIA[d.mediaInfo.status]} : rien à demander`);
        return P(`Jellyseerr : demander ${type === 'tv' ? 'la série' : 'le film'} « ${titre} »${annee ? ` (${annee})` : ''}`, { type, tmdb_id: tmdb, titre });
      }
      case 'radarr:ajouter': {
        const tmdb = Number(exiger(a.tmdb_id, 'tmdb_id'));
        const l = await requete(s, `/api/v3/movie/lookup/tmdb${q({ tmdbId: tmdb })}`);
        if (!l?.tmdbId) throw new ErreurService('introuvable', `Radarr : film tmdb ${tmdb} introuvable`);
        if (l.id) throw new ErreurService('deja', `« ${l.title} » est déjà dans Radarr (id ${l.id})`);
        return P(`Radarr : ajouter le film « ${l.title} » (${l.year}) et le chercher`, { tmdb_id: tmdb, titre: l.title });
      }
      case 'sonarr:ajouter': {
        const tvdb = Number(exiger(a.tvdb_id, 'tvdb_id'));
        const l = (await requete(s, `/api/v3/series/lookup${q({ term: `tvdb:${tvdb}` })}`))?.[0];
        if (!l?.tvdbId) throw new ErreurService('introuvable', `Sonarr : série tvdb ${tvdb} introuvable`);
        if (l.id) throw new ErreurService('deja', `« ${l.title} » est déjà dans Sonarr (id ${l.id})`);
        return P(`Sonarr : ajouter la série « ${l.title} » (${l.year}) et chercher les épisodes`, { tvdb_id: tvdb, titre: l.title });
      }
      case 'radarr:retirer': case 'sonarr:retirer': {
        const g = id === 'radarr' ? 'movie' : 'series', x = await requete(s, `/api/v3/${g}/${Number(exiger(a.id, 'id'))}`);
        return P(`${s.nom} : retirer « ${x?.title} » (les fichiers restent sur le disque)`, { id: x.id, titre: x.title });
      }
      case 'qbittorrent:pause': case 'qbittorrent:reprendre': {
        const h = String(exiger(a.hash, 'hash')).toLowerCase();
        if (!/^[a-f0-9]{40}$/.test(h)) throw new ErreurService('argument', 'hash de torrent invalide (40 caractères hexadécimaux, donné par torrents)');
        const t = (await requete(s, `/api/v2/torrents/info${q({ hashes: h })}`))?.[0];
        if (!t) throw new ErreurService('introuvable', 'torrent introuvable');
        return P(`qBittorrent : ${action === 'pause' ? 'mettre en pause' : 'reprendre'} « ${court(t.name, 120)} »`, { hash: h, titre: t.name });
      }
      case 'n8n:activer': case 'n8n:desactiver': {
        const w = await requete(s, `/api/v1/workflows/${encodeURIComponent(exiger(a.id, 'id'))}`);
        return P(`n8n : ${action} l’automatisation « ${w?.name} »`, { id: w.id, titre: w.name });
      }
    }
    throw new ErreurService('action', 'action non prise en charge');
  }

  /** Exécution d'une écriture VALIDÉE par l’utilisateur (exécuteur de la carte). */
  async function ecrire(i) {
    const s = service(i.service);
    if (i.action === 'supprimer' && Object.hasOwn(libres, i.service)) return docs.corbeille(s, i);
    switch (`${i.service}:${i.action}`) {
      case 'jellyseerr:demander': {
        await requete(s, '/api/v1/request', { methode: 'POST', corps: i.type === 'tv' ? { mediaType: 'tv', mediaId: i.tmdb_id, seasons: 'all' } : { mediaType: 'movie', mediaId: i.tmdb_id } });
        return { ok: true, info: `demande envoyée à Jellyseerr : « ${i.titre} »` };
      }
      case 'radarr:ajouter': case 'sonarr:ajouter': {
        const film = i.service === 'radarr';
        const l = film ? await requete(s, `/api/v3/movie/lookup/tmdb${q({ tmdbId: i.tmdb_id })}`) : (await requete(s, `/api/v3/series/lookup${q({ term: `tvdb:${i.tvdb_id}` })}`))?.[0];
        const [profils, racines] = await Promise.all([requete(s, '/api/v3/qualityprofile'), requete(s, '/api/v3/rootfolder')]);
        const p = (profils || []).find(x => x.name === s.profil) || (profils || [])[0], r = (racines || [])[0];
        if (!p || !r) throw new ErreurService('erreur', `${s.nom} : profil de qualité ou dossier racine introuvable`);
        const corps = film
          ? { ...l, qualityProfileId: p.id, rootFolderPath: r.path, monitored: true, minimumAvailability: 'released', addOptions: { searchForMovie: true } }
          : { ...l, qualityProfileId: p.id, rootFolderPath: r.path, monitored: true, seasonFolder: true, addOptions: { monitor: 'all', searchForMissingEpisodes: true } };
        const x = await requete(s, film ? '/api/v3/movie' : '/api/v3/series', { methode: 'POST', corps });
        return { ok: true, info: `« ${x?.title || i.titre} » ajouté à ${s.nom} (profil ${p.name}), recherche lancée` };
      }
      case 'radarr:retirer': case 'sonarr:retirer': {
        await requete(s, `/api/v3/${i.service === 'radarr' ? 'movie' : 'series'}/${Number(i.id)}${q({ deleteFiles: 'false', addImportExclusion: 'false' })}`, { methode: 'DELETE' });
        return { ok: true, info: `« ${i.titre} » retiré de ${s.nom} (fichiers gardés)` };
      }
      case 'qbittorrent:pause': case 'qbittorrent:reprendre': {
        const v5 = i.action === 'pause' ? 'stop' : 'start', v4 = i.action === 'pause' ? 'pause' : 'resume';
        try { await requete(s, `/api/v2/torrents/${v5}`, { methode: 'POST', forme: { hashes: i.hash }, brut: true }); }
        catch (e) { if (!/HTTP 404/.test(e.message)) throw e; await requete(s, `/api/v2/torrents/${v4}`, { methode: 'POST', forme: { hashes: i.hash }, brut: true }); }
        return { ok: true, info: `qBittorrent : « ${court(i.titre, 100)} » ${i.action === 'pause' ? 'en pause' : 'repris'}` };
      }
      case 'n8n:activer': case 'n8n:desactiver': {
        await requete(s, `/api/v1/workflows/${encodeURIComponent(i.id)}/${i.action === 'activer' ? 'activate' : 'deactivate'}`, { methode: 'POST' });
        return { ok: true, info: `n8n : « ${i.titre} » ${i.action === 'activer' ? 'activé' : 'désactivé'}` };
      }
    }
    throw new ErreurService('action', 'action non prise en charge');
  }

  /** État de chaque service : configuré, clé présente (jamais la clé). */
  function etat() {
    const c = conf(), k = K();
    return { actif: c.actif, services: Object.values(c.services).map(s => ({ service: s.id, nom: s.nom, url: s.url, actif: s.actif, cle: s.auth === 'aucune' ? 'inutile' : (s.auth === 'identifiants' ? (k[s.id]?.utilisateur && k[s.id]?.mot_de_passe) : s.auth === 'mot_de_passe' ? (k[s.id]?.mot_de_passe || k[s.id]?.cle) : k[s.id]?.cle) ? 'présente' : `ABSENTE (${ETAPES_CLE[s.id] || 'docs/services-nas.md'})`, lecture: Object.keys(ACTIONS[s.id].lecture), libre: ACTIONS[s.id].libre || [], avec_accord: Object.keys(ACTIONS[s.id].ecriture) })) };
  }
  async function agirLibre(id, action, a, base) {
    const s = service(id);
    secret(s);
    return docs.agir(s, action, a, base);
  }
  return { lire, agirLibre, preparerEcriture, ecrire, etat, conf };
}

/** Description de l'outil (générée depuis ACTIONS : ne peut pas dériver). */
export function descriptionOutil() {
  const l = Object.entries(ACTIONS).map(([id, a]) => `${id} : ${[...Object.keys(a.lecture), ...(a.libre || [])].join(', ')}${Object.keys(a.ecriture).length ? ` | avec accord : ${Object.keys(a.ecriture).join(', ')}` : ''}`).join(' ; ');
  return `Services auto-hébergés sur le NAS de l’utilisateur : photos (Immich), documents scannés (Paperless), films et séries (Jellyfin, Jellyseerr, Radarr, Sonarr, Prowlarr, Bazarr, qBittorrent), livres audio (Audiobookshelf), automatisations (n8n), état des services (gardien), PORTEFEUILLE BOURSE de l’utilisateur (wealthfolio : positions, comptes, resume ; lecture seule, jamais d'ordre ; sans accord : noms et pourcentages ; montants: true = montants précis après une carte oui/non de l’utilisateur, valable pour tout le fil). Lecture et modifications sans mention « avec accord » libres. Le reste (dont supprimer vers la corbeille) part en carte « En attente de toi » et Jacquard l'exécute sur son clic. Sans service : état des services et des clés. Actions — ${l}. Exemples : { service: 'paperless', action: 'chercher', recherche: 'facture EDF' } ; { service: 'immich', action: 'chercher', recherche: 'plage coucher de soleil' } ; { service: 'wealthfolio', action: 'positions' } ; { service: 'wealthfolio', action: 'resume', montants: true } ; { service: 'jellyseerr', action: 'demander', tmdb_id: 27205, type: 'film' }. Donne à l’utilisateur les liens rendus (champ lien).`;
}
