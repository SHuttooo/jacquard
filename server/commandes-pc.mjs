// Bouton « Exécuter » sur les commandes que Jacquard donne (blocs PowerShell, bash, cmd) — 26/11/2026.
//
// l’utilisateur clique sur le bouton d'un bloc de code (appli du PC, navigateur ou téléphone) : la commande part dans la
// même file que l'exécuteur PC (pc_travaux), l'appli Jacquard du PC la fait d'abord VÉRIFIER par son garde (sans rien
// lancer), l’utilisateur voit la commande complète et l'avis du garde, puis confirme. L'appli du PC l'exécute alors sans
// fenêtre visible (il joue souvent) et renvoie la sortie, affichée sous le bloc.
//
// Sécurité :
//  - seul le compte principal, connecté (cookie de session + en-tête x-jacquard-client), peut créer ou confirmer ;
//    les agents n'ont pas de session : ils passent par l'outil executer_sur_pc et sa carte d'accord ;
//  - la commande doit figurer telle quelle dans un message du fil (on n'exécute que ce que Jacquard a écrit) ;
//  - ce qui est exécuté est ce que le serveur a gardé et montré, pas ce que la page renvoie au moment du clic ;
//  - avis du garde (mode classique) : « refus » = un agent n'aurait jamais le droit ; il faut alors cocher
//    « je comprends » ; « accord » = un agent devrait te demander : ton clic est l'accord ;
//  - tout est gardé : la ligne pc_travaux (commande, avis, appareil, heures, sortie, code), le journal d'audit
//    (ajout seul, hors de portée des agents) et, sur le PC, data/commandes-pc.jsonl de l'appli.
//
// Compatibilité : une appli du PC d'avant ce changement n'annonce pas la capacité « analyse » ; elle ne reçoit que
// les travaux des agents (PowerShell), jamais une vérification ni un travail du bouton.

import { mkdirSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import { join } from 'node:path';
import { gardeConnait } from './mcp-evolution.mjs';

export const LANGAGES = {
  powershell: { nom: 'PowerShell', outil: 'PowerShell' },
  bash: { nom: 'bash', outil: 'Bash' },
  cmd: { nom: 'cmd', outil: 'PowerShell' },
};
export const CAPACITES_V2 = ['analyse', 'langages', 'arret', 'partiel'];
const MAX_COMMANDE = 20000;
const MAX_SORTIE = 200000;
const DELAI_CONFIRMATION_MS = 15 * 60e3;   // au-delà, l'avis du garde est trop vieux : on revérifie
const DELAI_ANALYSE_MS = 60e3;            // le PC n'a pas répondu : la vérification est abandonnée

// Refus du garde du PC (01/12, Q104-Q106) : l'agent recevait « Refusé sur le PC : … » et renvoyait la même commande
// retouchée, carte après carte. Le refus porte maintenant la consigne, quel que soit le chemin (direct, carte, bouton).
// pc_lire n'est cité que si le garde le connaît (accord noyau) : sinon, la lecture passe par pc_recuperer_fichier.
export const CONSIGNE_REFUS_PC = gardeConnait('pc_lire')
  ? 'Ne renvoie pas cette commande, même retouchée, et ne redemande pas d’accord pour elle : change de méthode. Pour lire ou chercher dans un fichier du PC (même dans un zip) : pc_lire ; pour le garder sur le NAS : pc_recuperer_fichier ; sinon une commande sans suppression. Si rien ne convient, dis à l’utilisateur en une ligne ce qui bloque.'
  : 'Ne renvoie pas cette commande, même retouchée, et ne redemande pas d’accord pour elle : change de méthode. Pour lire un fichier du PC : pc_recuperer_fichier (copie dans donnees/pc), puis lis-le sur le NAS ; sinon une commande sans suppression. Si rien ne convient, dis à l’utilisateur en une ligne ce qui bloque.';
export function sortieRefusPC(sortie) {
  const s = String(sortie || 'Refusé sur le PC').trim();
  return s.includes(CONSIGNE_REFUS_PC) ? s : `${s}\n\n${CONSIGNE_REFUS_PC}`;
}
const norm = s => String(s ?? '').replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '');

export function createCommandesPC({ db, emit = () => {}, audit = () => {}, pc, maintenant = () => Date.now() }) {
  const R = db.raw || db;
  for (const c of ['langage TEXT', 'origine TEXT', 'analyse TEXT', 'force INTEGER', 'appareil TEXT', 'debut_le TEXT', 'arret INTEGER', 'confirme_le TEXT', 'duree_ms INTEGER', 'titre TEXT', 'duree_longue INTEGER NOT NULL DEFAULT 0']) {
    try { R.exec(`ALTER TABLE pc_travaux ADD COLUMN ${c}`); } catch {}
  }
  R.exec(`CREATE TABLE IF NOT EXISTS pc_actions (
    travail INTEGER NOT NULL, phase TEXT NOT NULL, action_id TEXT NOT NULL UNIQUE,
    tentative TEXT, resultat TEXT, PRIMARY KEY(travail, phase))`);
  const phaseDe = statut => ['analyse', 'analyse_en_cours'].includes(statut) ? 'analyse' : 'executer';
  const iso = () => new Date(maintenant()).toISOString();
  const lire = id => R.prepare(`SELECT * FROM pc_travaux WHERE id = ?`).get(Number(id));
  // Ce que la page voit d'une commande (jamais rien d'autre que ce qui est utile à l'affichage).
  const vue = r => r && {
    id: r.id, thread_id: r.thread_id, commande: r.commande, langage: r.langage || 'powershell', dossier: r.dossier, statut: r.statut,
    analyse: r.analyse ? JSON.parse(r.analyse) : null, force: !!r.force, sortie: r.sortie || '', code: r.code,
    cree_le: r.cree_le, confirme_le: r.confirme_le, debut_le: r.debut_le, fini_le: r.fini_le, duree_ms: r.duree_ms, duree_longue: !!r.duree_longue, arret: !!r.arret, appareil: r.appareil,
  };
  const signaler = r => { if (r?.thread_id) emit({ type: 'pc_commande', thread_id: r.thread_id, commande: vue(r) }); };

  // Attente longue de l'appli du PC : réveillée dès qu'un travail arrive (prise en main quasi immédiate).
  let reveils = [];
  const reveiller = () => { const l = reveils; reveils = []; for (const f of l) f(); };
  const attendre = ms => new Promise(ok => { const t = setTimeout(() => { reveils = reveils.filter(f => f !== fin); ok(); }, ms); const fin = () => { clearTimeout(t); ok(); }; reveils.push(fin); });

  function expirerVieux() {
    const t = new Date(maintenant() - DELAI_ANALYSE_MS).toISOString();
    for (const r of R.prepare(`SELECT * FROM pc_travaux WHERE origine = 'bouton' AND statut IN ('analyse', 'analyse_en_cours') AND cree_le < ?`).all(t)) {
      R.prepare(`UPDATE pc_travaux SET statut = 'expire', fini_le = ? WHERE id = ?`).run(iso(), r.id); signaler(lire(r.id));
    }
  }

  /** Prochain travail pour l'appli du PC. caps = capacités annoncées (x-pc-capacites). */
  function prochain(caps = []) {
    const v2 = caps.includes('analyse'), v1 = caps.includes('protocole1');
    // Un ancien exécuteur ne doit jamais reprendre un travail sans limite de durée.
    const longue = caps.includes('duree_longue') && CAPACITES_V2.every(c => caps.includes(c)) ? '' : ' AND COALESCE(duree_longue, 0) = 0';
    const disponible = v1 ? '' : ` AND NOT EXISTS (SELECT 1 FROM pc_actions a WHERE a.travail = pc_travaux.id
      AND a.phase = CASE statut WHEN 'analyse' THEN 'analyse' ELSE 'executer' END)`;
    // Les travaux « telechargement » (récupérer un fichier de Téléchargements) ne vont QU'aux applis qui l'annoncent : une
    // appli plus ancienne les prendrait pour une commande PowerShell.
    const telech = (caps.includes('telechargement') ? '' : ` AND COALESCE(origine, 'agent') <> 'telechargement'`) + (caps.includes('pcoutils') ? '' : ` AND COALESCE(origine, 'agent') <> 'pc_outil'`) + (caps.includes('pcoutils2') ? '' : ` AND NOT (COALESCE(origine, 'agent') = 'pc_outil' AND (commande LIKE '%"outil":"deplacer"%' OR commande LIKE '%"outil":"recuperer_dossier"%' OR commande LIKE '%"outil":"taches"%' OR commande LIKE '%"outil":"tache_chemin"%'))`)
      // Explorateur de fichiers (01/12) : lieux, lister, chercher, ouvrir_fichier ne vont qu'à une appli qui les connaît.
      + (caps.includes('explorateur') ? '' : ` AND NOT (COALESCE(origine, 'agent') = 'pc_outil' AND (commande LIKE '%"outil":"lieux"%' OR commande LIKE '%"outil":"lister"%' OR commande LIKE '%"outil":"chercher"%' OR commande LIKE '%"outil":"ouvrir_fichier"%'))`)
      // pc_lire (01/12) : lecture seule, seulement pour une appli qui annonce « lecture ».
      + (caps.includes('lecture') ? '' : ` AND NOT (COALESCE(origine, 'agent') = 'pc_outil' AND commande LIKE '%"outil":"lire"%')`);
    const t = v2
      ? R.prepare(`SELECT * FROM pc_travaux WHERE statut IN ('pret', 'analyse')${telech}${longue}${disponible} ORDER BY id LIMIT 1`).get()
      : R.prepare(`SELECT * FROM pc_travaux WHERE statut = 'pret' AND COALESCE(origine, 'agent') NOT IN ('bouton', 'telechargement', 'pc_outil') AND COALESCE(langage, 'powershell') = 'powershell'${longue}${disponible} ORDER BY id LIMIT 1`).get();
    if (!t) return {};
    const analyse = t.statut === 'analyse';
    let protocole = {};
    if (v1) {
      // La lecture réserve l'identité de cette phase. Seul l'accusé de prise autorise son exécution.
      const phase = phaseDe(t.statut);
      R.prepare('INSERT OR IGNORE INTO pc_actions(travail, phase, action_id) VALUES (?, ?, ?)').run(t.id, phase, randomUUID());
      const a = R.prepare('SELECT action_id FROM pc_actions WHERE travail = ? AND phase = ?').get(t.id, phase);
      protocole = { protocole: 1, action_id: a.action_id };
    } else {
      R.prepare(`UPDATE pc_travaux SET statut = ?, debut_le = COALESCE(debut_le, CASE WHEN ? THEN NULL ELSE ? END) WHERE id = ?`).run(analyse ? 'analyse_en_cours' : 'en_cours', analyse ? 1 : 0, iso(), t.id);
      signaler(lire(t.id));
    }
    if (!v2) return { ...protocole, ...(v1 ? { mode: 'executer' } : {}), id: t.id, commande: t.commande, dossier: t.dossier };
    if (t.origine === 'telechargement') return { ...protocole, id: t.id, action: 'telechargement', nom: t.commande.replace(/^telechargement:/, ''), mode: 'executer', origine: 'telechargement' };
    if (t.origine === 'pc_outil') { let x = {}; try { x = JSON.parse(t.commande.replace(/^pcoutil:/, '')); } catch {} return { ...protocole, id: t.id, action: 'pcoutil', outil: x.outil, params: x.params || {}, mode: 'executer', origine: 'pc_outil' }; }
    return { ...protocole, id: t.id, commande: t.commande, dossier: t.dossier, langage: t.langage || 'powershell', mode: analyse ? 'analyse' : 'executer', force: !!t.force, duree_longue: !!t.duree_longue, origine: t.origine || 'agent' };
  }
  async function prochainAttente(caps = [], attenteS = 0, autorise = () => true) {
    expirerVieux();
    const prendre = () => autorise() ? prochain(caps) : {};
    let t = prendre();
    const fin = maintenant() + Math.max(0, Math.min(Number(attenteS) || 0, 20)) * 1000;
    while (!t.id && autorise() && maintenant() < fin) { await attendre(Math.min(fin - maintenant(), 5000)); t = prendre(); }
    return t;
  }

  /** Retour de l'appli du PC (avis du garde, sortie partielle, ou résultat). Renvoie { ok, arreter? }. */
  function retour(id, b = {}) {
    const r = lire(id); if (!r) return { ok: false };
    if (b.protocole != null || b.action_id != null) {
      if (b.protocole !== 1 || typeof b.tentative !== 'string' || !/^[a-f0-9-]{36}$/i.test(b.tentative)) return { ok: false, definitif: true };
      const a = R.prepare('SELECT * FROM pc_actions WHERE travail = ? AND action_id = ?').get(id, String(b.action_id));
      if (!a || (a.tentative && a.tentative !== b.tentative)) return { ok: false, definitif: true };
      const ack = { ok: true, action_id: a.action_id, tentative: b.tentative };
      const initial = a.phase === 'analyse' ? 'analyse' : 'pret';
      const enCours = a.phase === 'analyse' ? 'analyse_en_cours' : 'en_cours';
      if (b.prise) {
        if (a.tentative) return r.statut === enCours && !a.resultat ? ack : { ok: false, definitif: true };
        if (r.statut !== initial || r.arret) return { ok: false, definitif: true };
        R.exec('BEGIN IMMEDIATE');
        try {
          const pris = R.prepare('UPDATE pc_actions SET tentative = ? WHERE action_id = ? AND tentative IS NULL').run(b.tentative, a.action_id);
          const change = R.prepare('UPDATE pc_travaux SET statut = ?, debut_le = COALESCE(debut_le, ?) WHERE id = ? AND statut = ? AND COALESCE(arret,0) = 0')
            .run(enCours, a.phase === 'analyse' ? null : iso(), id, initial);
          if (!pris.changes || !change.changes) { R.exec('ROLLBACK'); return { ok: false, definitif: true }; }
          R.exec('COMMIT');
        } catch (e) { R.exec('ROLLBACK'); throw e; }
        signaler(lire(id)); return ack;
      }
      if (!a.tentative) return { ok: false, definitif: true };
      const { protocole, action_id, tentative, ...corps } = b;
      if (corps.partiel) return r.statut === enCours && a.phase === 'executer' ? appliquerRetour(r, corps) : { ok: false, definitif: true };
      if (!!corps.analyse !== (a.phase === 'analyse')) return { ok: false, definitif: true };
      const empreinte = createHash('sha256').update(JSON.stringify(corps)).digest('hex');
      if (a.resultat) return a.resultat === empreinte ? ack : { ok: false, definitif: true };
      if (r.statut !== enCours) return { ok: false, definitif: true };
      R.exec('BEGIN IMMEDIATE');
      try {
        const premier = R.prepare('UPDATE pc_actions SET resultat = ? WHERE action_id = ? AND resultat IS NULL').run(empreinte, a.action_id);
        if (!premier.changes) {
          const deja = R.prepare('SELECT resultat FROM pc_actions WHERE action_id = ?').get(a.action_id);
          R.exec('ROLLBACK');
          return deja?.resultat === empreinte ? ack : { ok: false, definitif: true };
        }
        const actuel = lire(id);
        if (actuel?.statut !== enCours) { R.exec('ROLLBACK'); return { ok: false, definitif: true }; }
        appliquerRetour(actuel, corps);
        R.exec('COMMIT');
      } catch (e) { R.exec('ROLLBACK'); throw e; }
      return ack;
    }
    if (R.prepare('SELECT 1 FROM pc_actions WHERE travail = ? AND phase = ?').get(id, phaseDe(r.statut))) return { ok: false };
    return appliquerRetour(r, b);
  }

  function appliquerRetour(r, b) {
    if (b.analyse && r.statut !== 'analyse_en_cours') return { ok: false };
    if (b.analyse) {
      const a = { decision: ['allow', 'ask', 'deny'].includes(b.analyse.decision) ? b.analyse.decision : 'deny', raison: String(b.analyse.raison || '').slice(0, 2000), dossier: b.analyse.dossier ? String(b.analyse.dossier).slice(0, 400) : null, os: b.analyse.os ? String(b.analyse.os).slice(0, 20) : null, mode_garde: b.analyse.mode_garde ? String(b.analyse.mode_garde).slice(0, 30) : null };
      R.prepare(`UPDATE pc_travaux SET statut = 'a_confirmer', analyse = ?, dossier = COALESCE(?, dossier) WHERE id = ?`).run(JSON.stringify(a), a.dossier, r.id);
      signaler(lire(r.id)); return { ok: true };
    }
    if (b.partiel) {
      const s = String(b.sortie || '').slice(0, MAX_SORTIE);
      if (r.statut === 'en_cours' && s !== (r.sortie || '')) { R.prepare(`UPDATE pc_travaux SET sortie = ? WHERE id = ?`).run(s, r.id); signaler(lire(r.id)); }
      return { ok: true, arreter: !!lire(r.id).arret };
    }
    if (r.statut !== 'en_cours') return { ok: false };
    R.prepare(`UPDATE pc_travaux SET statut = ?, sortie = ?, code = ?, fini_le = ?, duree_ms = ? WHERE id = ?`).run(b.refus ? 'refuse' : 'fini', (b.refus ? sortieRefusPC(b.sortie) : String(b.sortie || '')).slice(0, MAX_SORTIE), Number.isFinite(b.code) ? b.code : null, iso(), Number.isFinite(b.duree_ms) ? Math.round(b.duree_ms) : null, r.id);
    const f = lire(r.id); signaler(f);
    if (r.origine === 'bouton') audit({ action: 'pc-commande-fin', id: r.id, statut: f.statut, code: f.code, duree_ms: f.duree_ms });
    return { ok: true };
  }

  // La commande doit venir d'un message du fil : Jacquard l'a écrite, l’utilisateur clique dessus.
  function presenteDansFil(threadId, commande) {
    const c = norm(commande); if (!c) return false;
    const like = `%${c.split('\n')[0].slice(0, 200).replace(/[\\%_]/g, x => '\\' + x)}%`;
    const ms = R.prepare(`SELECT content FROM messages WHERE thread_id = ? AND role = 'assistant' AND content LIKE ? ESCAPE '\\' ORDER BY id DESC LIMIT 50`).all(threadId, like);
    return ms.some(m => [...String(m.content).replace(/\r\n?/g, '\n').matchAll(/(?:^|\n)[ \t]*(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n[ \t]*\1[ \t]*(?=\n|$)/g)]
      .some(bloc => norm(bloc[2]) === c));
  }

  /** Routes /api/pc/commande… (compte connecté). Renvoie true si la route a répondu. */
  async function routes({ req, res, p, U, readBody, json, owns, threadDe, appareil = '' }) {
    if (!p.startsWith('/api/pc/commande')) return false;
    if (!U || U.id !== 'proprio') return json(res, 403, { error: 'réservé au compte principal (c’est son PC)' }), true;
    let m;
    // Liste des commandes lancées depuis un fil (pour réafficher les sorties sous les blocs).
    if (p === '/api/pc/commandes' || (p === '/api/pc/commande' && req.method === 'GET')) {
      const url = new URL(req.url, 'http://x'); const th = url.searchParams.get('thread_id');
      const t = th && threadDe(th); if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'fil introuvable' }), true;
      return json(res, 200, R.prepare(`SELECT * FROM pc_travaux WHERE thread_id = ? AND origine = 'bouton'
        AND ((COALESCE(duree_longue, 0) = 1 AND statut IN ('pret', 'en_cours'))
          OR id IN (SELECT id FROM pc_travaux WHERE thread_id = ? AND origine = 'bouton' ORDER BY id DESC LIMIT 60))
        ORDER BY id DESC`).all(th, th).map(vue)), true;
    }
    if (p === '/api/pc/commande' && req.method === 'POST') {
      const b = await readBody(req);
      const langage = String(b.langage || '');
      if (!LANGAGES[langage]) return json(res, 400, { error: 'langage inconnu (powershell, bash ou cmd)' }), true;
      const commande = norm(b.commande);
      if (!commande) return json(res, 400, { error: 'commande vide' }), true;
      if (commande.length > MAX_COMMANDE) return json(res, 400, { error: 'commande trop longue' }), true;
      const t = b.thread_id && threadDe(String(b.thread_id));
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'fil introuvable' }), true;
      if (!presenteDansFil(t.id, commande)) return json(res, 400, { error: 'cette commande ne figure dans aucun message de ce fil' }), true;
      const etat = pc();
      if (!etat.associe) return json(res, 409, { error: 'aucun PC associé (Réglages › PC, depuis l’appli Jacquard du PC)' }), true;
      if (!etat.en_ligne) return json(res, 409, { error: 'le PC est éteint ou l’appli Jacquard y est fermée' }), true;
      if (!CAPACITES_V2.every(c => etat.capacites.includes(c))) return json(res, 409, { error: 'l’appli Jacquard du PC est trop ancienne pour ce bouton : mets-la à jour' }), true;
      if (langage === 'cmd' && etat.os !== 'windows') return json(res, 409, { error: 'cmd n’existe que sous Windows' }), true;
      const recent = R.prepare(`SELECT COUNT(*) n FROM pc_travaux WHERE origine = 'bouton' AND cree_le > ?`).get(new Date(maintenant() - 60e3).toISOString()).n;
      if (recent >= 20) return json(res, 429, { error: 'trop de commandes en une minute' }), true;
      const id = R.prepare(`INSERT INTO pc_travaux(owner, project_id, thread_id, commande, dossier, statut, cree_le, langage, origine, appareil) VALUES (?, ?, ?, ?, NULL, 'analyse', ?, ?, 'bouton', ?)`)
        .run(U.id, t.project_id, t.id, commande, iso(), langage, String(appareil).slice(0, 120)).lastInsertRowid;
      audit({ action: 'pc-commande-apercu', id: Number(id), langage, commande: commande.slice(0, 2000) }, req);
      reveiller();
      const r = lire(id); signaler(r);
      return json(res, 200, vue(r)), true;
    }
    if ((m = p.match(/^\/api\/pc\/commande\/(\d+)$/)) && req.method === 'GET') {
      const r = lire(m[1]); if (!r || r.origine !== 'bouton' || r.owner !== U.id || !threadDe(r.thread_id) || !owns(U, threadDe(r.thread_id).project_id)) return json(res, 404, { error: 'commande introuvable' }), true;
      return json(res, 200, vue(r)), true;
    }
    if ((m = p.match(/^\/api\/pc\/commande\/(\d+)\/(executer|annuler|arreter)$/)) && req.method === 'POST') {
      const r = lire(m[1]); if (!r || r.origine !== 'bouton' || r.owner !== U.id || !threadDe(r.thread_id) || !owns(U, threadDe(r.thread_id).project_id)) return json(res, 404, { error: 'commande introuvable' }), true;
      const b = await readBody(req);
      if (m[2] === 'annuler') {
        if (!['analyse', 'analyse_en_cours', 'a_confirmer', 'pret'].includes(r.statut)) return json(res, 409, { error: 'déjà lancée' }), true;
        R.prepare(`UPDATE pc_travaux SET statut = 'annule', fini_le = ? WHERE id = ?`).run(iso(), r.id);
        audit({ action: 'pc-commande-annulee', id: r.id }, req);
        const f = lire(r.id); signaler(f); return json(res, 200, vue(f)), true;
      }
      if (m[2] === 'arreter') {
        if (r.statut === 'pret') { R.prepare(`UPDATE pc_travaux SET statut = 'annule', fini_le = ? WHERE id = ?`).run(iso(), r.id); }
        else if (r.statut === 'en_cours') R.prepare(`UPDATE pc_travaux SET arret = 1 WHERE id = ?`).run(r.id);
        else return json(res, 409, { error: 'elle ne tourne pas' }), true;
        audit({ action: 'pc-commande-arret', id: r.id }, req);
        const f = lire(r.id); signaler(f); return json(res, 200, vue(f)), true;
      }
      // executer : le mode est choisi explicitement sur la confirmation, jamais déduit de la commande.
      if (b.duree_longue !== undefined && typeof b.duree_longue !== 'boolean') return json(res, 400, { error: 'duree_longue doit être un booléen' }), true;
      if (r.statut !== 'a_confirmer') return json(res, 409, { error: r.statut === 'analyse' || r.statut === 'analyse_en_cours' ? 'le garde n’a pas encore donné son avis' : 'cette commande n’attend plus de confirmation' }), true;
      if (maintenant() - Date.parse(r.cree_le) > DELAI_CONFIRMATION_MS) {
        R.prepare(`UPDATE pc_travaux SET statut = 'expire', fini_le = ? WHERE id = ?`).run(iso(), r.id); signaler(lire(r.id));
        return json(res, 409, { error: 'avis du garde trop ancien : reclique sur le bouton' }), true;
      }
      const a = JSON.parse(r.analyse || '{}');
      const force = a.decision === 'deny';
      if (force && b.accepte_avertissement !== true) return json(res, 409, { error: 'un agent n’aurait pas le droit de lancer cette commande : coche « Je comprends » pour la lancer quand même', avertissement: true }), true;
      const etat = pc();
      if (b.duree_longue === true && !etat.capacites?.includes('duree_longue')) return json(res, 409, { error: 'l’appli du PC ne prend pas en charge les commandes longue durée : mets-la à jour' }), true;
      if (!etat.en_ligne) return json(res, 409, { error: 'le PC ne répond plus' }), true;
      R.prepare(`UPDATE pc_travaux SET statut = 'pret', force = ?, confirme_le = ?, duree_longue = ? WHERE id = ?`).run(force ? 1 : 0, iso(), b.duree_longue === true ? 1 : 0, r.id);
      audit({ action: 'pc-commande-executee', id: r.id, langage: r.langage, commande: r.commande.slice(0, 2000), garde: a.decision || null, raison: (a.raison || '').slice(0, 500), force, duree_longue: b.duree_longue === true }, req);
      reveiller();
      const f = lire(r.id); signaler(f); return json(res, 200, vue(f)), true;
    }
    return json(res, 404, { error: 'route inconnue' }), true;
  }

  // ---- Récupérer un fichier de Téléchargements (accord B, outil recuperer_telechargement) ----
  // Le serveur dépose un travail « telechargement » (origine dédiée) ; l'appli du PC renvoie chaque fichier en octets bruts
  // (POST /api/pc/travail/<id>/fichier?nom=…), rangé ici dans un dossier d'attente, puis termine par son compte rendu.
  const NOM_SIMPLE = /^[^\\/:*?"<>|\x00-\x1f]{1,200}$/;
  // Contrôle du PC (lot 3) : ouvrir / récupérer / déposer. commande = « pcoutil: » + JSON { outil, params }.
  // titre « explorateur » : travaux de l'explorateur de fichiers, tenus hors de la vue « Agents en cours ».
  function creerOutilPC({ owner, project_id, thread_id, outil, params, titre = null }) {
    const id = R.prepare(`INSERT INTO pc_travaux(owner, project_id, thread_id, commande, dossier, statut, cree_le, origine, titre) VALUES (?, ?, ?, ?, NULL, 'pret', ?, 'pc_outil', ?)`)
      .run(owner, project_id, thread_id, `pcoutil:${JSON.stringify({ outil, params }).slice(0, 4000)}`, iso(), titre).lastInsertRowid;
    reveiller();
    return Number(id);
  }
  function creerTelechargement({ owner, project_id, thread_id, nom }) {
    const id = R.prepare(`INSERT INTO pc_travaux(owner, project_id, thread_id, commande, dossier, statut, cree_le, origine) VALUES (?, ?, ?, ?, NULL, 'pret', ?, 'telechargement')`)
      .run(owner, project_id, thread_id, `telechargement:${String(nom).slice(0, 200)}`, iso()).lastInsertRowid;
    reveiller();
    return Number(id);
  }
  /** Reçoit un fichier de l'appli du PC pour un travail « telechargement » en cours. Rend { ok } ou { ok: false, error }. */
  function recevoirFichier(id, nom, donnees, { dossier, max = 50 * 1024 * 1024 } = {}) {
    const r = lire(id);
    if (!r || !['telechargement', 'pc_outil'].includes(r.origine) || r.statut !== 'en_cours') return { ok: false, error: 'aucun téléchargement en cours pour ce travail' };
    if (!dossier) return { ok: false, error: 'réception non configurée' };
    const n = String(nom || '');
    if (!NOM_SIMPLE.test(n) || n.includes('..') || n.startsWith('.')) return { ok: false, error: 'nom de fichier refusé' };
    if (!Buffer.isBuffer(donnees) || donnees.length > max) return { ok: false, error: 'fichier trop gros' };
    const d = join(dossier, String(r.id)); mkdirSync(d, { recursive: true });
    writeFileSync(join(d, n), donnees);
    return { ok: true };
  }
  /** Attend la fin du travail (l'appli du PC rend son compte rendu). Rend { statut, sortie, code, fichiers: [chemins reçus] }. */
  async function attendreTelechargement(id, { delaiMs = 90e3, dossier = null } = {}) {
    const fin = maintenant() + delaiMs;
    while (maintenant() < fin) {
      const r = lire(id);
      if (r && !['pret', 'en_cours'].includes(r.statut)) {
        const d = dossier ? join(dossier, String(id)) : null;
        return { statut: r.statut, sortie: r.sortie || '', code: r.code, fichiers: d && existsSync(d) ? readdirSync(d).map(f => join(d, f)) : [] };
      }
      await new Promise(ok => setTimeout(ok, 500));
    }
    R.prepare(`UPDATE pc_travaux SET statut = 'expire', fini_le = ? WHERE id = ? AND statut IN ('pret', 'en_cours')`).run(iso(), id);
    return { statut: 'expire', sortie: '', code: null, fichiers: [] };
  }

  return { prochain, prochainAttente, retour, routes, reveiller, presenteDansFil, vue, lire, creerTelechargement, creerOutilPC, recevoirFichier, attendreTelechargement };
}
