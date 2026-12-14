// Images (26/11/2026) : génération par les ABONNEMENTS de l’utilisateur, jamais par une API payante.
//   - Gemini « Nano Banana » : Antigravity CLI (agy -p), abonnement Google AI Pro ; l'agent d'Antigravity a un outil
//     generate_image, le fichier est récupéré dans son dossier de travail (brain/<conversation>) ou dans le dossier donné.
//   - ChatGPT (gpt-image) : Codex CLI (codex exec), abonnement ChatGPT ; outil image_generation intégré à Codex.
// Chaque génération tourne dans un dossier jetable (data/images-travail/<id>), sans les clés API de l'environnement
// (proc.mjs : envSansCles), puis l'image est rangée dans la bibliothèque (dossier « images » du NAS) avec une fiche .json
// (prompt exact, fournisseur, date, origine). Rien n'est jamais supprimé : « retirer » masque l'image dans l'appli.
import { mkdirSync, existsSync, readdirSync, statSync, copyFileSync, writeFileSync, rmSync, readFileSync, renameSync } from 'node:fs';
import { join, extname, basename, relative, isAbsolute, resolve, dirname } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { runLines, tryJson } from './providers/proc.mjs';
import { findCodex } from './providers/codex-cli.mjs';
import { findAgy } from './providers/agy-cli.mjs';
import { protectionAgy } from './agy-protection.mjs';

const EXT = /\.(png|jpe?g|webp|gif)$/i;
// Noms courts compris par l’utilisateur et par les agents → id du fournisseur dans fournisseurs.yaml.
export const ALIAS_IMAGES = { gemini: 'antigravity', google: 'antigravity', 'nano-banana': 'antigravity', nanobanana: 'antigravity', antigravity: 'antigravity', chatgpt: 'codex', openai: 'codex', gpt: 'codex', codex: 'codex' };
export const NOMS_IMAGES = { antigravity: 'Gemini (Nano Banana)', codex: 'ChatGPT (gpt-image)' };

const slug = s => String(s || 'image').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'image';

// Toutes les images d'un dossier (récursif, profondeur bornée), modifiées depuis « depuis ».
function imagesRecentes(dir, depuis, { profondeur = 4, exclure = [] } = {}) {
  const out = [];
  const marche = (d, n) => {
    let es; try { es = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      const p = join(d, e.name);
      if (exclure.some(x => p.startsWith(x))) continue;
      if (e.isDirectory()) { if (n < profondeur) marche(p, n + 1); continue; }
      if (!EXT.test(e.name)) continue;
      try { const st = statSync(p); if (st.mtimeMs >= depuis - 2000 && st.size > 1000) out.push({ p, t: st.mtimeMs, taille: st.size }); } catch {}
    }
  };
  if (dir && existsSync(dir)) marche(dir, 0);
  return out.sort((a, b) => b.t - a.t);
}

// Chemins de fichiers cités dans une réponse JSON (n'importe où) qui existent sur le disque.
function cheminsCites(obj, acc = []) {
  if (typeof obj === 'string') { if (EXT.test(obj) && isAbsolute(obj) && existsSync(obj)) acc.push(obj); }
  else if (Array.isArray(obj)) obj.forEach(x => cheminsCites(x, acc));
  else if (obj && typeof obj === 'object') Object.values(obj).forEach(x => cheminsCites(x, acc));
  return acc;
}

/** Réglages des images demandées par les agents (fonction pure). */
export function normaliserReglagesImages(r = {}) {
  const n = Math.round(Number(r.limite_horaire_agents));
  return { limite_horaire_agents: Number.isFinite(n) && n > 0 ? Math.min(n, 1000) : 0 };
}

/**
 * Pause avant une nouvelle tentative si TOUS les échecs viennent d'une limite de débit du fournisseur, sinon 0.
 * Délai croissant (15, 30, 60 min…), plafonné à 2 h ; au plus 12 reprises (réglables : images.reprise_limite_min, reprises_max).
 */
export function pauseLimiteImages(echecs, reprise, r = {}) {
  const LIMITE = /rate.?limit|too many requests|\b429\b|quota|usage limit|limit(e)? (atteinte|reached)|rythme maximal|try again (later|in)|resource.?exhausted|trop de demandes/i;
  if (!echecs?.length || !echecs.every(e => LIMITE.test(e))) return 0;
  const max = Number.isFinite(Number(r.reprises_max)) && r.reprises_max !== null && r.reprises_max !== '' ? Math.max(0, Math.min(50, Math.floor(Number(r.reprises_max)))) : 12;
  if (reprise >= max) return 0;
  const base = (Number(r.reprise_limite_min) || 15) * 60e3;
  return Math.min(base * 2 ** reprise, 2 * 3600e3);
}

/** Prochaine heure pleine (l'heure du compteur horaire des agents), en HH:MM. */
export function heureSuivante(maintenant = new Date()) {
  const d = new Date(maintenant); d.setMinutes(60, 0, 0);
  return d.toTimeString().slice(0, 5);
}

export function createImages({ db, dossier, travail, getProviders, chargeQuota = () => null, logActivity = () => {}, emit = () => {}, home = homedir() }) {
  mkdirSync(travail, { recursive: true });
  let enCours = 0; const file = [];
  const MAX = 2; // générations simultanées (chacune lance un CLI ; le NAS reste léger)
  const prendre = () => new Promise(ok => { if (enCours < MAX) { enCours++; ok(); } else file.push(ok); });
  const rendre = () => { const n = file.shift(); if (n) n(); else enCours--; };

  const reglages = () => getProviders().images || {};
  const get = id => db.raw.prepare(`SELECT * FROM images WHERE id = ?`).get(id);
  const vue = r => r && ({ ...r, references: r.references_ ? JSON.parse(r.references_) : [], references_: undefined, fournisseur_nom: NOMS_IMAGES[r.fournisseur] || r.fournisseur, url: r.fichier ? `/api/images/${r.id}/fichier` : null });

  // Fournisseurs d'images utilisables ici : configurés, actifs sur cette machine (local.yaml) et dont le CLI répond.
  async function disponibles() {
    const { byId } = getProviders();
    const ordre = reglages().ordre || ['antigravity', 'codex'];
    const out = [];
    for (const id of ordre) {
      const pv = byId[id];
      if (!pv) { out.push({ id, nom: NOMS_IMAGES[id] || id, ok: false, detail: 'désactivé sur cette machine (config/local.yaml)' }); continue; }
      const st = await pv.status().catch(e => ({ ok: false, detail: e.message }));
      const q = chargeQuota(id, '');
      out.push({ id, nom: NOMS_IMAGES[id] || id, ok: !!st.ok, detail: st.ok ? (q?.pct != null ? `quota ${q.fenetre} ${Math.round(q.pct)} %` : 'prêt') : (st.detail || 'injoignable'), quota_pct: q?.pct ?? null });
    }
    return out;
  }

  // ---------- Codex (ChatGPT) ----------
  async function viaCodex(pv, { prompt, refs, T, signal, modele }) {
    const b = await findCodex(pv.commande);
    if (!b) throw new Error('Codex CLI introuvable');
    const depuis = Date.now();
    const consigne = [
      'Tâche unique : génère UNE image avec ton outil intégré de génération d\'images (image_generation).',
      `Enregistre le résultat dans le dossier courant sous le nom image.png. N'exécute aucune autre commande, ne modifie aucun autre fichier, n'écris pas de code.`,
      refs.length ? `Images de référence fournies (à respecter : sujet, style ou base à retoucher) : ${refs.map(r => `references/${basename(r)}`).join(', ')}.` : '',
      '', 'Description de l\'image voulue :', prompt,
    ].filter(x => x !== null).join('\n');
    const args = ['exec', '--json', '--skip-git-repo-check', '--ignore-user-config', '-s', 'workspace-write', '-c', 'sandbox_workspace_write.network_access=false', '-C', T];
    if (modele) args.push('-m', modele);
    for (const r of refs) args.push('-i', join(T, 'references', basename(r)));
    args.push('-');
    const cites = []; let texte = '';
    for await (const line of runLines(b, args, { stdin: consigne, cwd: T, signal, sansClesApi: true })) {
      const ev = tryJson(line); if (!ev) continue;
      cheminsCites(ev, cites);
      if (ev.type === 'item.completed' && ev.item?.type === 'agent_message') texte += ev.item.text || '';
      if (ev.type === 'turn.failed' || ev.type === 'error') throw new Error(ev.error?.message || ev.message || 'erreur Codex');
    }
    const refsDir = join(T, 'references');
    const codexHome = process.env.CODEX_HOME || join(home, '.codex');
    const trouve = [...imagesRecentes(T, depuis, { exclure: [refsDir] }), ...cites.map(p => ({ p, t: statSync(p).mtimeMs })).filter(x => !x.p.startsWith(refsDir)), ...imagesRecentes(join(codexHome, 'generated_images'), depuis)][0];
    if (!trouve) throw new Error(`Codex n'a pas produit d'image${texte ? ` : ${texte.slice(0, 300)}` : ''}`);
    return { fichier: trouve.p, note: texte.slice(0, 500) };
  }

  // ---------- Antigravity (Gemini, Nano Banana) ----------
  async function viaAgy(pv, { prompt, refs, T, signal, modele }) {
    const b = findAgy(pv.commande);
    if (!b) throw new Error('CLI « agy » non installé');
    const depuis = Date.now();
    const texte = [
      'Tâche unique : génère UNE image avec ton outil de génération d\'images (generate_image, Nano Banana).',
      `Enregistre-la dans ce dossier : ${T}/image.png si tu peux ; sinon laisse-la simplement là où l'outil la range. Ne lance aucune autre commande, ne modifie aucun autre fichier.`,
      refs.length ? `Images de référence (à respecter : sujet, style ou base à retoucher) : ${refs.map(r => join(T, 'references', basename(r))).join(', ')}.` : '',
      '', 'Description de l\'image voulue :', prompt,
    ].join('\n');
    if (texte.length > 30000) throw new Error('description trop longue');
    const R = reglages().antigravity || {};
    const args = ['-p', texte, '--output-format', 'json', ...(Array.isArray(R.args) ? R.args.map(String) : ['--sandbox'])];
    if (modele || R.modele) args.push('--model', modele || R.modele);
    let raw = '';
    // Protection du compte Google (#82) : même rythme et même pause que les conversations agy.
    const liberer = await protectionAgy().acquerir({ reglages: pv.protection, signal, quoi: 'image agy' });
    try { for await (const line of runLines(b, args, { cwd: T, signal, sansClesApi: true })) raw += line + '\n'; }
    catch (e) { protectionAgy().noterErreur(e?.message, { reglages: pv.protection }); throw e; }
    finally { liberer(); }
    const j = tryJson(raw.trim()) || tryJson(raw.trim().split('\n').pop()) || {};
    if (j.status && j.status !== 'SUCCESS') protectionAgy().noterErreur(`Antigravity : ${j.status}${j.error ? ' — ' + JSON.stringify(j.error) : ''}`, { reglages: pv.protection });
    const cid = j.conversation_id;
    const g = join(home, '.gemini');
    const lieux = [T, ...(cid ? [join(g, 'antigravity-cli', 'brain', cid), join(g, 'antigravity', 'brain', cid)] : []), join(g, 'antigravity-cli', 'scratch')];
    const refsDir = join(T, 'references');
    const trouve = [...cheminsCites(j).filter(p => !p.startsWith(refsDir)).map(p => ({ p, t: statSync(p).mtimeMs })), ...lieux.flatMap(d => imagesRecentes(d, depuis, { exclure: [refsDir] }))].sort((a, b) => b.t - a.t)[0];
    if (!trouve) {
      const refus = Array.isArray(j.denied_actions) && j.denied_actions.length ? ` ; actions refusées par Antigravity : ${JSON.stringify(j.denied_actions).slice(0, 300)} (régler images.antigravity.args dans config/fournisseurs.yaml)` : '';
      throw new Error(`Antigravity n'a pas produit d'image (${j.status || 'réponse illisible'})${refus}${j.response ? ` : ${String(j.response).slice(0, 300)}` : ''}`);
    }
    return { fichier: trouve.p, note: String(j.response || '').slice(0, 500) };
  }

  // Ordre d'essai : choix explicite → ce fournisseur seul ; « auto » → ordre de la config, en évitant un abonnement presque épuisé.
  function chaine(fournisseur) {
    const { byId } = getProviders();
    const voulu = ALIAS_IMAGES[String(fournisseur || 'auto').toLowerCase()] || null;
    if (fournisseur && fournisseur !== 'auto' && !voulu) throw new Error(`fournisseur d'images inconnu : ${fournisseur} (gemini, chatgpt ou auto)`);
    if (voulu) { if (!byId[voulu]) throw new Error(`${NOMS_IMAGES[voulu]} n'est pas disponible sur cette machine${voulu === 'codex' ? ' (Codex pas encore connecté au compte ChatGPT sur le NAS)' : ''}`); return [voulu]; }
    const ordre = (reglages().ordre || ['antigravity', 'codex']).filter(id => byId[id]);
    const seuil = reglages().quota_evite_pct ?? 90;
    const ok = ordre.filter(id => (chargeQuota(id, '')?.pct ?? 0) < seuil);
    const res = ok.length ? [...ok, ...ordre.filter(id => !ok.includes(id) && (chargeQuota(id, '')?.pct ?? 0) < 100)] : ordre.filter(id => (chargeQuota(id, '')?.pct ?? 0) < 100);
    if (!res.length) throw new Error('aucun abonnement disponible pour les images (Antigravity / Codex désactivés ou quotas épuisés)');
    return res;
  }

  /**
   * Lance une génération. Rend tout de suite la fiche (statut « en_cours ») et une promesse du résultat final.
   * references : chemins ABSOLUS déjà vérifiés par l'appelant (fichiers du projet ou de la bibliothèque).
   */
  function generer({ owner, project_id = null, thread_id = null, prompt, fournisseur = 'auto', references = [], parent_id = null, modele = '' }) {
    prompt = String(prompt || '').trim();
    if (!prompt) throw new Error('description vide');
    if (prompt.length > 8000) throw new Error('description trop longue (8 000 caractères au plus)');
    const essais = chaine(fournisseur); // erreur claire tout de suite si rien n'est possible
    const refs = (references || []).slice(0, 4);
    const id = `${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomBytes(4).toString('hex')}`;
    const cree_le = new Date().toISOString();
    db.raw.prepare(`INSERT INTO images(id, owner, project_id, thread_id, prompt, fournisseur, modele, references_, parent_id, statut, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'en_cours', ?)`)
      .run(id, owner || null, project_id, thread_id, prompt, essais[0], modele || null, JSON.stringify(refs.map(r => basename(r))), parent_id, cree_le);
    emit({ type: 'image', project_id, image: vue(get(id)) });
    let signalerFile = () => {};
    const enFile = new Promise(r => { signalerFile = r; });
    const fin = (async () => {
      await prendre();
      const T = join(travail, id), t0 = Date.now();
      let echecs = [];
      try {
       // Vraie limite du fournisseur (13/12) : l'image reste en file et repart seule, sans question à l’utilisateur.
       for (let reprise = 0; ; reprise++) {
        echecs = [];
        mkdirSync(join(T, 'references'), { recursive: true });
        for (const r of refs) copyFileSync(r, join(T, 'references', basename(r)));
        const delai = (reglages().delai_s || 480) * 1000;
        for (const pid of essais) {
          const pv = getProviders().byId[pid];
          db.raw.prepare(`UPDATE images SET fournisseur = ? WHERE id = ?`).run(pid, id);
          try {
            const r = await (pid === 'codex' ? viaCodex : viaAgy)(pv, { prompt, refs, T, signal: AbortSignal.timeout(delai), modele: modele || (reglages()[pid] || {}).modele || '' });
            const mois = cree_le.slice(0, 7);
            mkdirSync(join(dossier, mois), { recursive: true });
            const nom = `${id}-${slug(prompt)}${extname(r.fichier).toLowerCase() || '.png'}`;
            copyFileSync(r.fichier, join(dossier, mois, nom));
            const rel = `${mois}/${nom}`;
            try { writeFileSync(join(dossier, mois, nom.replace(/\.[a-z]+$/, '.json')), JSON.stringify({ id, prompt, fournisseur: pid, modele: modele || null, references: refs.map(r => basename(r)), parent_id, projet: project_id, fil: thread_id, cree_le, note: r.note || '' }, null, 1)); } catch {}
            db.raw.prepare(`UPDATE images SET statut = 'pret', fichier = ?, erreur = NULL, duree_ms = ? WHERE id = ?`).run(rel, Date.now() - t0, id);
            logActivity({ project_id, thread_id, agent: 'jacquard', texte: `Image générée (${NOMS_IMAGES[pid]}) : ${prompt.slice(0, 80)}` });
            return vue(get(id));
          } catch (e) { echecs.push(`${NOMS_IMAGES[pid] || pid} : ${String(e.message).slice(0, 400)}`); }
        }
        const pause = pauseLimiteImages(echecs, reprise, reglages());
        if (!pause) break;
        const a = new Date(Date.now() + pause);
        const note = `en file : limite du fournisseur atteinte, reprise automatique vers ${a.toTimeString().slice(0, 5)}`;
        db.raw.prepare(`UPDATE images SET erreur = ? WHERE id = ?`).run(note, id);
        emit({ type: 'image', project_id, image: vue(get(id)) });
        logActivity({ project_id, thread_id, agent: 'jacquard', texte: `Image mise en file (${note}) : ${prompt.slice(0, 80)}` });
        signalerFile({ reprendre_a: a.toISOString(), note });
        rendre(); // la place de génération est libérée pendant l'attente
        await new Promise(r => setTimeout(r, pause));
        await prendre();
        try { rmSync(T, { recursive: true, force: true }); } catch {} // recréé (références comprises) en tête de boucle
       }
        db.raw.prepare(`UPDATE images SET statut = 'echec', erreur = ?, duree_ms = ? WHERE id = ?`).run(echecs.join(' | ').slice(0, 2000), Date.now() - t0, id);
        logActivity({ project_id, thread_id, agent: 'jacquard', texte: `Image non générée : ${echecs.join(' | ').slice(0, 200)}`, niveau: 'alerte' });
        return vue(get(id));
      } catch (e) {
        // Toute erreur hors fournisseur (référence disparue pendant l'attente…) donne un état final, jamais « en cours » sans fin.
        db.raw.prepare(`UPDATE images SET statut = 'echec', erreur = ?, duree_ms = ? WHERE id = ?`).run(String(e?.message || e).slice(0, 2000), Date.now() - t0, id);
        return vue(get(id));
      } finally {
        try { rmSync(T, { recursive: true, force: true }); } catch {} // dossier jetable de Jacquard (copies), jamais un fichier de l’utilisateur
        rendre();
        emit({ type: 'image', project_id, image: vue(get(id)) });
      }
    })();
    return { image: vue(get(id)), fin, enFile };
  }

  function lister({ owner, q = '', favoris = false, limite = 60, avant = null, project_id = null } = {}) {
    const w = ['masque = 0', 'owner IS ?'], a = [owner || null];
    if (q) { w.push('prompt LIKE ?'); a.push(`%${String(q).slice(0, 100)}%`); }
    if (favoris) w.push('favori = 1');
    if (avant) { w.push('cree_le < ?'); a.push(avant); }
    if (project_id) { w.push('project_id = ?'); a.push(project_id); }
    return db.raw.prepare(`SELECT * FROM images WHERE ${w.join(' AND ')} ORDER BY cree_le DESC LIMIT ?`).all(...a, Math.min(200, Math.max(1, Number(limite) || 60))).map(vue);
  }

  function modifier(id, owner, f) {
    const r = get(id);
    if (!r || (r.owner || null) !== (owner || null)) return null;
    if ('favori' in f) db.raw.prepare(`UPDATE images SET favori = ? WHERE id = ?`).run(f.favori ? 1 : 0, id);
    if ('masque' in f) db.raw.prepare(`UPDATE images SET masque = ? WHERE id = ?`).run(f.masque ? 1 : 0, id);
    const v = vue(get(id)); emit({ type: 'image', project_id: r.project_id, image: v }); return v;
  }

  // Fichier d'une image de la bibliothèque (chemin absolu vérifié : reste dans le dossier images).
  function fichier(id, owner) {
    const r = get(id);
    if (!r || !r.fichier || (r.owner || null) !== (owner || null)) return null;
    const p = resolve(dossier, r.fichier);
    const rel = relative(resolve(dossier), p);
    if (rel.startsWith('..') || isAbsolute(rel) || !existsSync(p)) return null;
    return p;
  }

  // Réglages visibles (13/12, page Images) : aucun plafond maison ne bride l'abonnement sans réglage visible.
  // limite_horaire_agents : images que les agents d'un même projet peuvent demander par heure ; 0 = pas de plafond
  // (seule la vraie limite du fournisseur compte).
  const fichierReglages = join(dirname(travail), 'images-reglages.json');
  function reglagesAgents() {
    try { return normaliserReglagesImages(JSON.parse(readFileSync(fichierReglages, 'utf8'))); } catch { return normaliserReglagesImages({}); }
  }
  function reglerAgents(v = {}) {
    const r = normaliserReglagesImages({ ...reglagesAgents(), ...v });
    writeFileSync(fichierReglages + '.tmp', JSON.stringify(r)); renameSync(fichierReglages + '.tmp', fichierReglages);
    return r;
  }
  return { generer, lister, modifier, fichier, get: id => vue(get(id)), disponibles, chaine, dossier, reglagesAgents, reglerAgents };
}
