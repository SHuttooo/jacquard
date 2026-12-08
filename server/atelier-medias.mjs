// Atelier médias (lots B, C, D du 30/11/2026) : PDF, diagrammes, vidéo, sous-titres, images, motion design, 3D.
// Les outils tournent dans des conteneurs à part sur le NAS (/volume1/docker/apps/atelier-medias) : ni Internet, ni
// dossier de projet monté. Jacquard fait tout le passage des fichiers, SOUS LE GARDE :
//   1. l'appel de l'outil (mcp__jacquard__<outil>) passe par le garde, comme une commande ;
//   2. Jacquard lit les fichiers d'entrée (seulement dans les dossiers du projet de l'agent) et les dépose à l'atelier ;
//   3. l'atelier calcule ; Jacquard récupère les sorties et les écrit dans le projet, chaque écriture repassant au garde
//      comme un Write (jamais d'écrasement : « -2 », « -3 »…) ;
//   4. le résultat principal s'ouvre dans l'aperçu de l’utilisateur (comme afficher_fichier).
// Un travail long (rendu, gros fichier, « nuit ») continue après la réponse : ses sorties sont rangées dans le projet
// dès qu'il finit (suivi en arrière-plan, persistant), et l'agent peut le reprendre avec « travail ».
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import YAML from 'yaml';

// Outil MCP → opération de la passerelle. Paramètres qui restent côté Jacquard (chemins, aperçu, suivi).
export const OUTILS_ATELIER = { pdf_operation: 'pdf', diagramme: 'diagramme', video_monter: 'video', sous_titrer: 'sous_titrer', image_traiter: 'image', animation_rendre: 'animation', modele_3d: '3d' };
const COTE_JACQUARD = new Set(['fichiers', 'fichier', 'dossier_sortie', 'afficher', 'nuit', 'travail', 'attendre_s', 'outil']);
// Ordre de préférence pour l'aperçu : ce qui se regarde le mieux d'abord.
const APERCU = { pdf: [/\.pdf$/, /\.png$/], diagramme: [/\.png$/, /\.svg$/], video: [/\.(mp4|webm)$/, /\.gif$/, /\.png$/, /\.mp3$/], sous_titrer: [/\.mp4$/, /\.srt$/], image: [/\.(png|jpe?g|webp|gif)$/], animation: [/\.(mp4|webm)$/, /\.gif$/], '3d': [/-apercu\.png$/, /\.png$/] };

// Mermaid (01/12, oral d'anglais : « les schémas sortent sans texte ») : par défaut Mermaid écrit ses étiquettes en HTML
// (<foreignObject>), que rsvg-convert ne sait pas dessiner : le PNG sort avec des cases vides (flowchart, classes, états,
// mindmap, ER). Une directive init en tête demande des étiquettes SVG (<text>) : PNG, PDF et Word les montrent. Mermaid
// fusionne plusieurs directives init : le thème de l'agent (même placé avant) est gardé.
const INIT_TEXTE_SVG = '%%{init: {"htmlLabels": false, "flowchart": {"htmlLabels": false}}}%%';
export function mermaidTexteSvg(source) {
  const s = String(source ?? '');
  if (!s.trim() || /["']?htmlLabels["']?\s*:/.test(s)) return s; // vide, ou l'agent a choisi lui-même
  return `${INIT_TEXTE_SVG}\n${s}`;
}

const lireYaml = f => { try { return YAML.parse(readFileSync(f, 'utf8')) || {}; } catch { return {}; } };
const deplier = p => String(p || '').replace(/^~(?=$|[\\/])/, homedir());
export function confAtelier(root) {
  const y = lireYaml(join(root, 'config', 'atelier.yaml')), c = y.medias || {};
  return {
    url: process.env.JACQUARD_MEDIAS_URL || c.url || 'http://atelier-medias:8790',
    jeton: process.env.JACQUARD_MEDIAS_JETON || c.jeton || '~/.jacquard/atelier-jeton.txt',
    attente_s: Number(c.attente_s) || 540,
    entree_max_mo: Number(c.entree_max_mo) || 2048,
    capacites: Array.isArray(y.capacites) ? y.capacites : [],
  };
}
function jetonDe(c) {
  const v = String(c.jeton || '');
  if (/^[0-9a-f]{32,}$/i.test(v)) return v; // jeton donné tel quel (tests)
  try { return readFileSync(deplier(v), 'utf8').trim(); } catch { return ''; }
}

/** Requête HTTP vers la passerelle (corps : objet JSON, Buffer ou flux de fichier). */
function requete(base, jeton, methode, chemin, { json = null, fichier = null, nom = null, vers = null, delai_ms = 120000 } = {}) {
  return new Promise((ok, ko) => {
    const u = new URL(chemin, base);
    const headers = { 'x-atelier-jeton': jeton };
    let corps = null;
    if (json) { corps = Buffer.from(JSON.stringify(json)); headers['content-type'] = 'application/json'; headers['content-length'] = corps.length; }
    if (fichier) { headers['content-length'] = statSync(fichier).size; headers['x-nom'] = encodeURIComponent(nom || basename(fichier)); headers['content-type'] = 'application/octet-stream'; }
    const r = http.request({ hostname: u.hostname, port: u.port || 80, path: u.pathname, method: methode, headers }, x => {
      if (vers && x.statusCode === 200) {
        const tmp = `${vers}.partiel`;
        const w = createWriteStream(tmp); x.pipe(w);
        w.on('finish', () => { try { renameSync(tmp, vers); ok({ code: 200 }); } catch (e) { ko(e); } });
        w.on('error', ko); return;
      }
      let d = ''; x.setEncoding('utf8'); x.on('data', c => d += c);
      x.on('end', () => { let j = {}; try { j = JSON.parse(d); } catch { j = { error: d.slice(0, 300) }; } ok({ code: x.statusCode, ...j }); });
    });
    r.setTimeout(delai_ms, () => r.destroy(new Error(`l'atelier ne répond pas (${Math.round(delai_ms / 1000)} s)`)));
    r.on('error', e => ko(new Error(e.code === 'ENOTFOUND' || e.code === 'ECONNREFUSED' || e.code === 'EAI_AGAIN' ? `atelier injoignable (${e.code}) : conteneur atelier-medias arrêté ?` : e.message)));
    if (fichier) createReadStream(fichier).pipe(r); else r.end(corps);
  });
}

/** Le garde, appelé comme Claude Code l'appelle (même programme que gardeBac de server/index.mjs). */
function appelGarde(root, { dirs, from, th, tool_name, tool_input, cwd }) {
  const g = spawnSync(process.execPath, [join(root, 'server', 'garde.mjs')], {
    input: JSON.stringify({ tool_name, tool_input, cwd, session_id: null }), encoding: 'utf8', timeout: 60000,
    env: { ...process.env, JACQUARD_DIRS: dirs.join(process.platform === 'win32' ? ';' : ':'), JACQUARD_RULES: process.env.JACQUARD_RULES || join(root, 'config', 'regles.yaml'), JACQUARD_SHELL: 'large', JACQUARD_MODE: 'patron', JACQUARD_PERMISSIONS: 'demander', JACQUARD_FIL: th || '', JACQUARD_PROJET: from || '', JACQUARD_ALLOW: '' },
  });
  let o = {}; try { o = JSON.parse(g.stdout || '{}').hookSpecificOutput || {}; } catch {}
  if (g.error || g.status !== 0) o = { permissionDecision: 'deny', permissionDecisionReason: `garde injoignable (${g.error?.message || 'code ' + g.status}) : refus par prudence` };
  return o;
}

const dedans = (base, p) => { const r = relative(base, p); return r === '' || (!r.startsWith('..') && !isAbsolute(r)); };
/** Nom libre dans un dossier : jamais d'écrasement. */
function libre(dossier, nom) {
  const ext = extname(nom), b = nom.slice(0, nom.length - ext.length);
  let p = join(dossier, nom), i = 2;
  while (existsSync(p) || existsSync(`${p}.partiel`)) p = join(dossier, `${b}-${i++}${ext}`);
  return p;
}

export function createAtelier({ root, contexte, runner = null, journalGarde = null, fichierSuivi = null }) {
  const conf = () => confAtelier(root);
  const suivi = fichierSuivi || join(root, 'data', 'atelier-travaux.json');
  let enCours = {}; try { enCours = JSON.parse(readFileSync(suivi, 'utf8')); } catch {}
  const sauver = () => { try { mkdirSync(dirname(suivi), { recursive: true }); writeFileSync(suivi, JSON.stringify(enCours, null, 1)); } catch {} };
  const log = (from, th, texte, niveau) => { try { runner?.logActivity({ project_id: from, thread_id: th, agent: 'atelier', texte, ...(niveau ? { niveau } : {}) }); } catch {} };

  /** Dossiers où l'agent de ce projet peut lire et écrire : dossier de travail, dossier du projet, dossiers donnés. */
  function racines(from, { ecriture = false } = {}) {
    const l = [contexte.dossierTravail(from), contexte.projectDir(from), ...(contexte.dossiersProjet?.(from) || []).filter(d => !ecriture || d.ecriture || d.base).map(d => d.reel)];
    return [...new Set(l.filter(Boolean).map(p => { try { return realpathSync(p); } catch { return resolve(p); } }))];
  }
  function resoudreEntree(from, chemin) {
    const brut = String(chemin || '').trim();
    if (!brut) throw Object.assign(new Error('chemin de fichier vide'), { code: 400 });
    const full = resolve(contexte.dossierTravail(from), brut.replace(/\\/g, '/'));
    if (!existsSync(full)) throw Object.assign(new Error(`fichier introuvable : ${brut} (chemin relatif au dossier du projet)`), { code: 404 });
    const reel = realpathSync(full);
    if (!racines(from).some(r => dedans(r, reel))) throw Object.assign(new Error(`hors des dossiers du projet : ${brut}. L'atelier ne lit que les dossiers du projet : demande ce dossier à l’utilisateur (demander_dossier), ou fais d'abord copier le fichier dans le projet, puis relance avec son chemin dans le projet.`), { code: 403 });
    if (/(^|[\\/])\.(git|claude|jacquard|codex|gemini)([\\/]|$)|\.env$|token|credentials|secret/i.test(reel)) throw Object.assign(new Error(`fichier protégé : ${brut}`), { code: 403 });
    const st = statSync(reel);
    if (!st.isFile()) throw Object.assign(new Error(`ce n'est pas un fichier : ${brut}`), { code: 400 });
    if (st.size > conf().entree_max_mo * 1024 * 1024) throw Object.assign(new Error(`fichier trop gros (${Math.round(st.size / 1048576)} Mo, max ${conf().entree_max_mo})`), { code: 413 });
    return reel;
  }
  function dossierSortie(from, voulu, premiereEntree) {
    const travail = contexte.dossierTravail(from);
    const ecr = racines(from, { ecriture: true });
    const d = voulu ? resolve(travail, String(voulu).replace(/\\/g, '/')) : premiereEntree && ecr.some(r => dedans(r, dirname(premiereEntree))) ? dirname(premiereEntree) : join(travail, 'atelier');
    if (!ecr.some(r => dedans(r, existsSync(d) ? realpathSync(d) : d))) throw Object.assign(new Error(`dossier de sortie hors du projet : ${voulu}`), { code: 403 });
    mkdirSync(d, { recursive: true });
    return realpathSync(d);
  }

  /** Récupère les sorties d'un travail fini et les écrit dans le projet (chaque écriture passe au garde). */
  async function ranger(t) {
    const c = conf(), jeton = jetonDe(c), ecrits = [], refuses = [];
    for (const s of t.sorties || []) {
      const dest = libre(t.dossier, s.nom);
      const o = appelGarde(root, { dirs: racines(t.from, { ecriture: true }), from: t.from, th: t.th, tool_name: 'Write', tool_input: { file_path: dest, content: '' }, cwd: contexte.dossierTravail(t.from) });
      if (o.permissionDecision === 'deny' || o.permissionDecision === 'ask') { refuses.push(`${s.nom} (${String(o.permissionDecisionReason || 'garde').slice(0, 160)})`); continue; }
      await requete(c.url, jeton, 'GET', `/travaux/${t.id}/sorties/${encodeURIComponent(s.nom)}`, { vers: dest, delai_ms: 30 * 60000 });
      ecrits.push(dest);
    }
    try { await requete(c.url, jeton, 'DELETE', `/travaux/${t.id}`); } catch {}
    const base = contexte.projectDir(t.from);
    let baseReel = base; try { baseReel = realpathSync(base); } catch {}
    const travail = contexte.dossierTravail(t.from);
    const rel = p => relative(dedans(baseReel, p) ? baseReel : travail, p).split(/[\\/]/).join('/');
    // Aperçu : le fichier le plus parlant, s'il est dans le dossier du projet (l'interface montre ce dossier-là).
    let affiche = null;
    for (const rx of APERCU[t.op] || []) { const p = ecrits.find(x => rx.test(x.toLowerCase())); if (p) { affiche = p; break; } }
    affiche ||= ecrits[0] || null;
    if (affiche && t.afficher !== false && dedans(baseReel, affiche)) { try { runner?.emit({ type: 'afficher', project_id: t.from, chemin: rel(affiche), from_thread: t.th }); } catch {} }
    try { journalGarde?.noter({ fil: t.th, projet: t.from, outil: t.outil, cible: ecrits.map(rel).join(', ').slice(0, 300), decision: 'autorisé', regle: 'atelier : fichiers produits écrits dans le projet (écritures relues par le garde)' }); } catch {}
    return { fichiers: ecrits.map(rel), affiche: affiche ? rel(affiche) : null, refuses: refuses.length ? refuses : undefined };
  }

  async function attendre(t, delai_s) {
    const c = conf(), jeton = jetonDe(c), fin = Date.now() + delai_s * 1000;
    let e = null, pas = 700;
    while (Date.now() < fin) {
      e = await requete(c.url, jeton, 'GET', `/travaux/${t.id}`);
      if (e.code === 404) return { etat: 'perdu' };
      if (e.etat === 'fini' || e.etat === 'erreur') return e;
      await new Promise(r => setTimeout(r, pas)); pas = Math.min(pas * 1.4, 5000);
    }
    return e || { etat: 'en_cours' };
  }

  // Lignes utiles du journal de l'atelier : messages des outils (dimensions, durée du rendu), sans le bruit de progression.
  const resumeJournal = j => { const l = String(j || '').split('\n').filter(x => x.trim() && !x.startsWith('$') && !x.startsWith('[') && !/^(Fra:|Saved:|Time:|Blender quit|\d+ %)/.test(x.trim()));
    const cles = l.filter(x => /^(Pièce|Rendu|Quick Sync)/.test(x.trim())); return [...new Set([...cles, ...l.slice(-4)])].join('\n').slice(-900) || undefined; };
  function compteRendu(t, e, rangement) {
    const duree = e.debut && e.fin ? Math.round((e.fin - e.debut) * 10) / 10 : undefined;
    return { ok: true, outil: t.outil, fichiers: rangement.fichiers, affiche: rangement.affiche, duree_s: duree, refuses: rangement.refuses,
      note: rangement.affiche ? `Résultat ouvert dans l'aperçu de l’utilisateur (${rangement.affiche}). Vérifie-le (lis-le ou regarde-le) avant de dire que c'est fait.` : 'Fichiers écrits dans le projet.',
      journal: resumeJournal(e.journal) };
  }

  /** Point d'entrée de l'outil. args = arguments de l'outil MCP. */
  // image_traiter sur plusieurs fichiers (01/12, oral d'anglais : « UN fichier par appel, sinon seul le premier est
  // converti ») : l'atelier ne traite que la première entrée pour ces actions ; Jacquard fait un appel par fichier et
  // rassemble les résultats (même garde, mêmes règles d'écriture pour chacun).
  const PAR_FICHIER = new Set(['retirer_fond', 'redimensionner', 'recadrer', 'convertir', 'compresser', 'pivoter', 'filigrane', 'miniature', 'infos', 'magick']);
  async function executer(o) {
    const { args = {} } = o;
    const liste = [].concat(args.fichiers || [], args.fichier || []).map(String).filter(Boolean);
    if (o.outil !== 'image_traiter' || args.travail || !PAR_FICHIER.has(args.action) || liste.length < 2) return executerUn(o);
    const res = [];
    for (const f of liste.slice(0, 50)) {
      try { res.push(await executerUn({ ...o, args: { ...args, fichiers: [f], fichier: undefined, afficher: false } })); }
      catch (e) { res.push({ ok: false, fichier: f, error: e.message }); }
    }
    const fichiers = res.flatMap(r => r.fichiers || []), erreurs = res.filter(r => r.ok === false || r.error).map(r => `${r.fichier || '?'} : ${r.error}`);
    const affiche = fichiers.find(x => /\.(png|jpe?g|webp|gif)$/i.test(x)) || fichiers[0] || null;
    if (affiche && args.afficher !== false) { try { runner?.emit({ type: 'afficher', project_id: o.from, chemin: affiche, from_thread: o.th }); } catch {} }
    return { ok: !erreurs.length || fichiers.length > 0, outil: 'image_traiter', fichiers, affiche, ...(erreurs.length ? { erreurs } : {}),
      note: `${liste.length} fichiers traités un par un (${fichiers.length} sortie(s)${erreurs.length ? `, ${erreurs.length} erreur(s)` : ''}). Vérifie-les avant de dire que c'est fait.` };
  }
  async function executerUn({ from, th, outil, args = {} }) {
    const op = OUTILS_ATELIER[outil];
    if (!op) throw Object.assign(new Error(`outil d'atelier inconnu : ${outil}`), { code: 400 });
    const c = conf(), jeton = jetonDe(c);
    if (!jeton) throw Object.assign(new Error("atelier non relié : jeton absent (comptes/.jacquard/atelier-jeton.txt sur le NAS)"), { code: 503 });

    // Reprise d'un travail long déjà lancé.
    if (args.travail) {
      const t = enCours[String(args.travail)];
      if (!t || t.from !== from) throw Object.assign(new Error('travail inconnu pour ce projet (déjà rangé ? regarde les fichiers du projet)'), { code: 404 });
      const e = await attendre(t, Math.min(Number(args.attendre_s) || 30, c.attente_s));
      return terminer(t, e);
    }

    // 1. Le garde relit l'appel, comme une commande (refus = refus ; il ne demande rien pour un outil interne).
    const o = appelGarde(root, { dirs: racines(from, { ecriture: true }), from, th, tool_name: `mcp__jacquard__${outil}`, tool_input: args, cwd: contexte.dossierTravail(from) });
    if (o.permissionDecision === 'deny') throw Object.assign(new Error(`refusé par le garde : ${o.permissionDecisionReason || 'outil non permis'}`), { code: 403 });
    if (o.permissionDecision === 'ask') throw Object.assign(new Error(`le garde demande l'accord de l’utilisateur : ${String(o.permissionDecisionReason || '').replace(/^À confirmer par l’utilisateur : /, '')}`), { code: 403 });

    // 2. Entrées : seulement des fichiers des dossiers du projet.
    const chemins = [].concat(args.fichiers || [], args.fichier || []).map(String).filter(Boolean).slice(0, 50);
    const entrees = chemins.map(p => resoudreEntree(from, p));
    const dossier = dossierSortie(from, args.dossier_sortie, entrees[0]);
    const params = Object.fromEntries(Object.entries(args).filter(([k]) => !COTE_JACQUARD.has(k)));
    if (op === 'diagramme' && String(params.langage || 'mermaid').toLowerCase() === 'mermaid') {
      const src = params.source || (entrees[0] ? readFileSync(entrees[0], 'utf8') : '');
      if (src) params.source = mermaidTexteSvg(src); // la passerelle prend la source avant le fichier
    }
    log(from, th, `Atelier : ${outil}${params.action ? ' ' + params.action : ''}${entrees.length ? ' sur ' + entrees.map(p => basename(p)).join(', ').slice(0, 120) : ''}`);

    const ids = [];
    for (const p of entrees) {
      const r = await requete(c.url, jeton, 'POST', '/fichiers', { fichier: p, delai_ms: 20 * 60000 });
      if (r.code !== 201) throw Object.assign(new Error(`dépôt à l'atelier refusé : ${r.error || r.code}`), { code: 502 });
      ids.push(r.id);
    }
    const r = await requete(c.url, jeton, 'POST', '/travaux', { json: { op, params, entrees: ids, nuit: !!args.nuit } });
    if (r.code !== 202) throw Object.assign(new Error(`atelier : ${r.error || r.code}`), { code: r.code === 403 ? 502 : 400 });
    const t = { id: r.id, op, outil, from, th, dossier, afficher: args.afficher, cree: new Date().toISOString(), nuit: !!args.nuit };
    enCours[t.id] = t; sauver();
    if (args.nuit) {
      demarrerSuivi();
      return { ok: true, en_attente: true, travail: t.id, note: "Travail programmé pour la nuit (23 h – 7 h) : ses fichiers seront rangés dans le projet à la fin (dossier " + relative(contexte.dossierTravail(from), dossier).split(/[\\/]/).join('/') + "). Pour savoir où il en est : même outil avec travail = cet id." };
    }
    const e = await attendre(t, Math.min(Math.max(Number(args.attendre_s) || c.attente_s, 5), c.attente_s));
    return terminer(t, e);
  }

  async function terminer(t, e) {
    if (e.etat === 'fini') {
      t.sorties = e.sorties; const rg = await ranger(t);
      delete enCours[t.id]; sauver();
      log(t.from, t.th, `Atelier : ${t.outil} fini → ${rg.fichiers.join(', ').slice(0, 200)}`);
      return compteRendu(t, e, rg);
    }
    if (e.etat === 'erreur' || e.etat === 'perdu') {
      delete enCours[t.id]; sauver();
      try { await requete(conf().url, jetonDe(conf()), 'DELETE', `/travaux/${t.id}`); } catch {}
      const err = Object.assign(new Error(`${t.outil} : ${e.erreur || 'travail perdu (atelier redémarré ?)'}`), { code: 422 });
      err.journal = String(e.journal || '').slice(-1500);
      throw err;
    }
    demarrerSuivi();
    return { ok: true, en_cours: true, travail: t.id, etat: e.etat, note: `Travail long, toujours en cours (${e.etat}) : ses fichiers seront rangés dans le projet automatiquement à la fin. Pour attendre ou voir où il en est : même outil avec travail = « ${t.id} ». Fais autre chose en attendant.` };
  }

  // Suivi en arrière-plan des travaux longs ou de nuit : rangés dès qu'ils finissent, même sans l'agent.
  let minuteur = null;
  function demarrerSuivi() {
    if (minuteur || !Object.keys(enCours).length) return;
    minuteur = setInterval(async () => {
      for (const t of Object.values(enCours)) {
        try {
          const e = await requete(conf().url, jetonDe(conf()), 'GET', `/travaux/${t.id}`);
          if (e.etat === 'fini') {
            t.sorties = e.sorties; const rg = await ranger(t); delete enCours[t.id]; sauver();
            log(t.from, t.th, `Atelier : ${t.outil} (travail long) fini → ${rg.fichiers.join(', ').slice(0, 200)}`);
            try { contexte.journal(t.from, `Atelier : ${t.outil} fini, fichiers rangés : ${rg.fichiers.join(', ')}`); } catch {}
          } else if (e.etat === 'erreur' || e.code === 404) {
            delete enCours[t.id]; sauver();
            log(t.from, t.th, `Atelier : ${t.outil} (travail long) en échec : ${e.erreur || 'perdu'}`, 'alerte');
          }
        } catch {}
      }
      if (!Object.keys(enCours).length) { clearInterval(minuteur); minuteur = null; }
    }, 60000);
    minuteur.unref?.();
  }
  demarrerSuivi();

  async function sante() {
    const c = conf();
    try { const r = await requete(c.url, '', 'GET', '/sante', { delai_ms: 5000 }); return { ok: !!r.ok, quick_sync: r.quick_sync, travaux: r.travaux, url: c.url, relie: !!jetonDe(c) }; }
    catch (e) { return { ok: false, erreur: e.message, url: c.url, relie: !!jetonDe(c) }; }
  }
  return { executer, sante, racines, enCours: () => ({ ...enCours }) };
}

// Une instance par serveur (créée au premier appel d'outil, avec les dépendances du moment).
let instance = null;
export function atelierPour(deps) { return instance ||= createAtelier(deps); }

// ---------------------------------------------------------------- Catalogue des capacités (socle de l'agent)
/** Lignes « tu peux … → outil » (config/atelier.yaml › capacites) pour le prompt système. Stable (préfixe en cache). */
export function blocCatalogue(root, { coordinateur = false, court = false } = {}) {
  const caps = confAtelier(root).capacites;
  if (!caps.length) return '';
  if (court) return `# Atelier\nTu peux aussi : ${caps.map(x => `${x.quoi} (${x.outil})`).join(' ; ')}. Mode d'emploi : chercher_outil.`;
  const lignes = caps.map(x => `- ${x.quoi} → ${x.outil}${x.skill ? ` (méthode : lire_skill ${x.skill})` : ''}`);
  return coordinateur
    ? `# Atelier de fichiers et de médias (ce que tes fils savent faire)\nTes fils de travail ont ces outils ; toi, tu délègues (lancer_fil, avec le rôle qui convient : rédacteur pour un document, designer pour image, vidéo, animation ou 3D, analyste pour des graphiques) :\n${lignes.join('\n')}`
    : `# Atelier de fichiers et de médias\nTu as ces outils, qui tournent sur le NAS (sans Internet) et écrivent le résultat dans le projet, ouvert dans l'aperçu de l’utilisateur. Utilise-les d'office quand la demande s'y prête, plutôt que du code ou un refus ; ils ne sont pas listés : chercher_outil({ noms: ['<outil>'] }) donne le mode d'emploi, puis utiliser_outil({ nom, arguments }) les appelle.\n${lignes.join('\n')}\nRègle : regarde le résultat (aperçu, lecture du fichier) avant de dire que c'est fait. Les rendus longs peuvent partir la nuit (nuit: true).`;
}
