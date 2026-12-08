// Accords différés (non bloquants) : quand une action demande l'accord de l’utilisateur, l'agent ne l'attend plus.
// L'action exacte est figée dans la file « En attente de toi » (table demandes, survit au redémarrage) et l'agent reprend
// aussitôt la main pour continuer le reste. Quand l’utilisateur valide, c'est le SERVEUR qui exécute l'action figée (en
// repassant par ses vérifications habituelles, le garde compris), écrit le résultat dans le fil d'origine et relance ce
// fil s'il est inactif (ou le lui glisse s'il tourne encore). La validation vaut pour CETTE action précise, une seule fois.
//
// États (colonne statut de demandes) : ouverte (= en attente) → en_cours (validée, exécution) → executee | echec ;
// ouverte → refusee | expiree ; ouverte → validee (accord ponctuel : l'agent refait lui-même l'action, une fois) → executee.
// Pas de double exécution : le passage ouverte → en_cours est un UPDATE conditionnel (un seul gagnant), et une exécution
// interrompue par un redémarrage n'est jamais rejouée (elle passe en échec, avec la raison).
import { createHash, randomBytes } from 'node:crypto';
import { raisonsImportante } from '../web/demandes-boite.js';
import { spawn, spawnSync } from 'node:child_process';
import { envAgent } from './providers/proc.mjs';
import { existsSync, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { resolve, dirname, join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

// Empreinte stable d'une action (clés triées) : sert à reconnaître la même action redemandée ou refaite.
const stable = v => Array.isArray(v) ? `[${v.map(stable).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}` : JSON.stringify(v ?? null);
export const empreinte = (outil, input) => createHash('sha256').update(`${outil}\n${stable(input || {})}`).digest('hex').slice(0, 32);
// Échec d'une commande validée (code non nul) : si elle a quand même produit une sortie, c'est un échec PARTIEL. On le dit
// clairement à l'agent, avec la partie la plus probablement fautive (dans un enchaînement « ; », le code est celui de la
// dernière partie) et la dernière ligne d'erreur, pour qu'il ne relance pas toute la commande (remontée Q44 du 27/11).
export function resumeEchec(cmd, code, sortie) {
  const out = String(sortie || '').trim();
  if (!out) return `commande terminée avec le code ${code}, sans aucune sortie : elle a échoué`;
  const parties = String(cmd || '').split(/;|&&|\|\||\n/).map(s => s.trim()).filter(Boolean);
  const derniere = parties.length > 1 ? parties[parties.length - 1] : null;
  const erreur = out.split('\n').map(l => l.trim()).filter(l => /error|erreur|denied|refus|not found|introuvable|no such|cannot|impossible|permission|failed|échec/i.test(l)).pop();
  return `échec partiel (code ${code}) : la commande a produit une sortie utile (ci-dessous), mais une partie a échoué`
    + (derniere ? ` ; le code est celui de la dernière partie (« ${court(derniere, 160)} »), le plus souvent la fautive` : '')
    + (erreur ? ` ; erreur vue : « ${court(erreur, 200)} »` : '')
    + '. Ne relance pas toute la commande : garde la sortie obtenue et ne reprends, si besoin, que la partie en échec.';
}
const court = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n) + ` … (${s.length - n} caractères de plus)` : s; };

// Fichiers que lance une commande (script, package.json pour npm, Makefile pour make) : leur empreinte est notée avec
// l'accord et revérifiée juste avant l'exécution. Un accord porte sur ce que l’utilisateur a vu : si un agent réécrit le script
// entre la carte et le clic, rien n'est exécuté (règle du 29/11 : « contenu figé »).
export function empreintesFichiers(cmd, cwd) {
  const c = String(cmd || ''), out = {};
  const cands = new Set([...c.matchAll(/(?:^|[\s"'=(<;&|])((?:[a-z]:)?[\w.~\/\\-]*[\w-]\.(?:sh|bash|zsh|py|mjs|cjs|js|ts|rb|pl|php|ps1|lua)|(?:\.{1,2}|~)?[\/\\][\w.\/\\-]+)(?=$|[\s"';&|)<>])/gi)].map(m => m[1]));
  if (/\b(npm|yarn|pnpm|bun)\b/.test(c)) cands.add('package.json');
  if (/\bmake\b/.test(c)) for (const f of ['Makefile', 'makefile', 'GNUmakefile']) cands.add(f);
  for (const x of cands) {
    try { const f = resolve(cwd || '.', x); if (!existsSync(f)) continue; const st = statSync(f); if (!st.isFile() || st.size > 5 * 1024 * 1024) continue; out[f] = createHash('sha256').update(readFileSync(f)).digest('hex'); } catch {}
    if (Object.keys(out).length >= 40) break;
  }
  return out;
}
// Outils natifs de Claude Code que le serveur sait rejouer lui-même. Les autres (WebFetch, lecture sur accord, MCP…)
// passent en « accord ponctuel » : l'agent est relancé pour refaire l'action, qui passe alors une fois sans redemande.
export const NATIFS_EXECUTABLES = ['Bash', 'PowerShell', 'Write', 'Edit', 'MultiEdit'];

// Dossier où l'agent a lancé la commande (04/12, Q148 : le garde l'avait jugée depuis donnees/tp-m2, dossier courant de
// l'agent, et Jacquard l'a exécutée depuis la racine du projet → « script introuvable »). Le garde le note avec sa demande
// (garde-demandes.jsonl) ; la carte le garde, et la commande validée est rejugée par le garde puis lancée LÀ. Absent ou
// disparu : le dossier du fil, comme avant.
export const dossierValide = d => { try { return typeof d === 'string' && isAbsolute(d) && statSync(d).isDirectory(); } catch { return false; } };
export const dossierLancement = (d, g) => (dossierValide(d) ? d : g.cwd);
// Interroge le garde (noyau, lecture seule) sur une action. Point d'accroche stable : server/garde-evaluer.mjs (evaluer)
// quand il est présent (branche next-garde-suite) ; sinon le programme garde.mjs lui-même, comme Claude Code l'appelle.
// Rend { type: 'permis' | 'refus' | 'accord', motif, entree? }. Garde en erreur = refus.
export async function evaluerGarde({ tool_name, tool_input, cwd, env, session_id = null, tool_use_id = null }, root = resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([a-z]:)/i, '$1')), '..')) {
  const f = join(root, 'server', 'garde-evaluer.mjs');
  try {
    if (existsSync(f)) {
      const m = await import(pathToFileURL(f).href);
      const r = await m.evaluer({ tool_name, tool_input, cwd, env, session_id, tool_use_id });
      return { type: ['permis', 'refus', 'accord'].includes(r?.type) ? r.type : 'refus', motif: r?.motif || (r?.raisons || []).join(' ; '), entree: r?.entree && JSON.stringify(r.entree) !== JSON.stringify(tool_input) ? r.entree : null };
    }
    const g = spawnSync(process.execPath, [join(root, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name, tool_input, cwd, session_id, tool_use_id }), encoding: 'utf8', timeout: 60000, windowsHide: true, env });
    if (g.error) return { type: 'refus', motif: `garde injoignable (${g.error.message}) : refusé par prudence` };
    let o = {}; try { o = JSON.parse(g.stdout || '{}').hookSpecificOutput || {}; } catch {}
    if (o.permissionDecision === 'deny') return { type: 'refus', motif: o.permissionDecisionReason || 'refusé par le garde' };
    if (o.permissionDecision === 'ask') return { type: 'accord', motif: o.permissionDecisionReason };
    return { type: 'permis', entree: o.permissionDecision === 'allow' && o.updatedInput ? o.updatedInput : null };
  } catch (e) { return { type: 'refus', motif: `erreur du garde (${e.message}) : refusé par prudence` }; }
}

// Cible comparable d'une commande (ou adresse) : sans la description, espaces ramenés. Pas pour une écriture de fichier
// (même fichier, contenu différent = autre action) : null, seule l'empreinte exacte compte alors.
export function cibleNormale(outil, input = {}) {
  const i = input || {};
  const brut = i.command ?? i.commande ?? i.url ?? null;
  return brut == null || !String(brut).trim() ? null : `${String(outil || '')}|${String(brut).replace(/\s+/g, ' ').trim()}`;
}

export function createAccords({ db, runner, root, notifier = () => {}, titreFil = () => 'Jacquard', lienFil = () => '/', journalGarde = null, reglages = () => ({}), executeurs = {}, estimer = null, surFin = null, transmis = null, absence = null, delaiRepriseMs = 20000 }) {
  const R = db.raw;
  // Réglages (jacquard.yaml ou local.yaml, clé accords) : expiration_h, relancer (tour court après validation), relancer_sur_refus.
  // JACQUARD_ACCORDS_RELANCER=0 : ne relance aucun agent (tests automatiques, sans appel de modèle).
  const cfg = () => ({ expiration_h: 72, relancer: true, relancer_sur_refus: true, ...(reglages() || {}), ...(process.env.JACQUARD_ACCORDS_RELANCER === '0' ? { relancer: false, relancer_sur_refus: false } : {}) });
  const maintenant = () => new Date().toISOString();
  const lire = id => { const d = R.prepare(`SELECT * FROM demandes WHERE id = ?`).get(Number(id)); if (d) d.detailJ = d.detail ? JSON.parse(d.detail) : {}; return d; };
  const estDifferee = d => !!d && !!(d.detailJ || (d.detail ? JSON.parse(d.detail) : {}))?.differee;

  // Ligne compacte dans le fil d'origine (événement : jamais envoyé au modèle, cliquable dans l'interface).
  function ligne(th, texte, accord) {
    const t = th && db.getThread(th); if (!t) return null;
    const m = db.addMessage({ thread_id: t.id, role: 'evenement', author: 'jacquard', content: texte, meta: { accord } });
    runner.emit({ type: 'message', thread_id: t.id, project_id: t.project_id, message: m });
    return m;
  }
  const changer = (d, statut, reponse, extra = {}) => {
    const r = R.prepare(`UPDATE demandes SET statut = ?, reponse = COALESCE(?, reponse), repondu_le = COALESCE(?, repondu_le), par_appareil = COALESCE(?, par_appareil) WHERE id = ? AND statut = ?`)
      .run(statut, reponse ?? null, extra.repondu_le ?? null, extra.appareil ?? null, d.id, extra.depuis || d.statut);
    if (r.changes) runner.emit({ type: 'demande', cle: d.cle, statut, id: d.id, thread_id: d.thread_id });
    return r.changes > 0;
  };
  // Message à l'agent du fil : glissé dans son tour s'il travaille, sinon un court tour pour qu'il enchaîne.
  function prevenirAgent(d, texte, { relancer = cfg().relancer } = {}) {
    const t = d.thread_id && db.getThread(d.thread_id); if (!t) return false;
    if (runner.running.has(t.id)) { runner.enqueue(t, texte, 'auto', 'jacquard'); return true; }
    if (!relancer) { const m = db.addMessage({ thread_id: t.id, role: 'user', author: 'jacquard', content: texte }); runner.emit({ type: 'message', thread_id: t.id, project_id: t.project_id, message: m }); return false; }
    runner.runTurn({ thread: t, sel: 'auto', author: 'jacquard', text: texte }).catch(e => runner.emit({ type: 'error', thread_id: t.id, error: e.message }));
    return true;
  }

  /**
   * Dépose une demande d'accord et rend la main tout de suite.
   * spec : { proprio, from, th, outil, input, phrase, raisons|raison, suppression, cible, portee, renforce, attendu }
   * Rend { id, numero, deja, texte } : texte = ce que l'agent reçoit comme résultat de son outil.
   */
  function deposer(spec) {
    const { proprio = 'proprio', from, th, outil, input = {}, phrase, suppression = false } = spec;
    const raisons = spec.raisons || [spec.raison || 'action hors des règles habituelles'];
    // Portée (combien de fichiers, réversible ?) : estimée par le serveur si l'appelant ne l'a pas donnée. Au-delà du seuil,
    // la validation demande de taper le nombre de fichiers (confirmation renforcée), comme l'ancienne carte.
    if (!spec.portee && estimer) { try { const e = estimer(outil, input, from); if (e) Object.assign(spec, { portee: e.portee, renforce: e.renforce, attendu: e.attendu }); } catch {} }
    const emp = empreinte(outil, input);
    // La même action déjà en attente (l'agent a réessayé) : pas de doublon, on rappelle le numéro. « Même action » =
    // même empreinte ; ou même outil et même commande / URL aux espaces près, même si la description change (29/11 :
    // 6 demandes lisaient le même journal) ; ou même outil, même cible et même phrase (tâche relancée qui réécrit le même
    // fichier avec un autre contenu ; supprimer et archiver un même projet restent deux demandes).
    const cibleN = cibleNormale(outil, input);
    const cibleP = String(spec.cible || phrase || '').slice(0, 600), titreP = String(phrase).slice(0, 300);
    const deja = th ? (R.prepare(`SELECT id FROM demandes WHERE thread_id = ? AND statut = 'ouverte' AND detail LIKE ? ORDER BY id DESC LIMIT 1`).get(th, `%"empreinte":"${emp}"%`)
      || R.prepare(`SELECT id, titre, detail FROM demandes WHERE thread_id = ? AND statut = 'ouverte' AND detail LIKE '%"differee":1%' ORDER BY id DESC LIMIT 50`).all(th)
        .find(x => { try { const dt = JSON.parse(x.detail || '{}'); if (dt.outil !== outil) return false;
          return (cibleN && cibleNormale(dt.outil, dt.input) === cibleN) || (cibleP && dt.cible === cibleP && x.titre === titreP); } catch { return false; } })) : null;
    // Point D : un message de l’utilisateur transmis tel quel à ce fil peut valoir accord (server/accord-transmis.mjs, noyau ;
    // inerte sans lui ou sans protege.yaml › accord_transmis.actif). Même chemin qu'un clic ensuite (repondre).
    let auto = null;
    if (th && transmis) {
      // Dossier du fil (cwd du garde) : un chemin dedans peut être nommé relativement à lui dans le message de l’utilisateur.
      let dossier = null; try { const t = db.getThread(th); dossier = (t && runner.configGarde ? runner.configGarde(t) : null)?.cwd || null; } catch {}
      try { const a = transmis.chercher({ outil, input, raisons, phrase, cible: String(spec.cible || phrase), suppression, renforce: !!spec.renforce, empreinte: emp, dossier }, th); if (a?.ok) auto = a; } catch (e) { console.error('accord transmis :', e.message); }
    }
    // Validation par le message transmis (audit du 03/12) : repondre D'ABORD ; l'accord n'est consommé, et le journal ne dit
    // « accordé », qu'une fois la validation réellement passée (sinon la demande reste à l’utilisateur, l'accord intact).
    const parTransmis = (id, deja) => {
      const t = auto.transmis;
      const src = db.getThread(t.fil_source);
      const quand = new Date(t.message_cree_le).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' });
      const qui = `« ${String(src?.title || t.fil_source).slice(0, 80)} »`;
      const r = repondre(id, { oui: true, appareil: `message de l’utilisateur transmis par ${qui}` });
      if (r.code !== 200) return null;
      if (!transmis.consommer(t.id, emp, id)) console.error('accord transmis : consommation impossible après validation de Q' + id);
      ligne(th, `Accord tiré du message de l’utilisateur du ${quand} transmis par ${qui} : ${String(phrase).slice(0, 200)} (Q${id})`, { id, statut: r.statut, transmis: t.id });
      journalGarde?.noter({ fil: th, projet: from, outil, cible: String(spec.cible || phrase).slice(0, 600), decision: 'accordé (message transmis)', regle: `Q${id} : accord tiré du message ${t.message_id} de l’utilisateur (${t.message_cree_le}, fil ${t.fil_source}) transmis à ce fil ; ${auto.raison}` });
      runner.logActivity({ project_id: from, thread_id: th, agent: 'jacquard', texte: `Q${id} validée par le message de l’utilisateur transmis par ${qui} : ${phrase}` });
      return { id, numero: `Q${id}`, deja, transmis: t.id, texte: `Demande Q${id} « ${String(phrase).slice(0, 300)} » : accord tiré du message de l’utilisateur du ${quand} transmis par ${qui} (il nomme cette action). ${r.statut === 'validee' ? 'Refais maintenant EXACTEMENT cette action (même outil, mêmes paramètres) : elle passera une fois sans redemande.' : 'Jacquard exécute lui-même cette action exacte ; le résultat t’arrivera dans ce fil. Ne la refais pas.'} Continue le reste de ton travail.` };
    };
    // Carte déjà en attente : l'accord transmis ne vaut que si c'est EXACTEMENT la même action (empreinte complète). Une
    // carte plus ancienne retrouvée par sa cible ou sa phrase (300 premiers caractères) n'est jamais validée ainsi.
    const dejaMeme = deja && (() => { if (!deja.detail) return true; try { return JSON.parse(deja.detail).empreinte === emp; } catch { return false; } })();
    if (deja) return (auto && dejaMeme && parTransmis(deja.id, true)) || { id: deja.id, numero: `Q${deja.id}`, deja: true, texte: texteDepot(deja.id, phrase, true) };
    const expire = new Date(Date.now() + Number(cfg().expiration_h) * 3600e3).toISOString();
    let fichiers = null;
    if (/^natif:(Bash|PowerShell)$/.test(outil) && th) { try { const t = db.getThread(th), g = t && runner.configGarde ? runner.configGarde(t) : null; if (g) fichiers = empreintesFichiers(input.command, dossierLancement(spec.cwd, g)); } catch {} }
    const detail = { differee: 1, ...(dossierValide(spec.cwd) ? { cwd: spec.cwd } : {}), ...(fichiers && Object.keys(fichiers).length ? { fichiers } : {}), ...(spec.ponctuel ? { ponctuel: 1 } : {}), outil, input, raisons, cible: String(spec.cible || phrase).slice(0, 600), empreinte: emp, portee: spec.portee || null, renforce: !!spec.renforce, attendu: spec.attendu || null, expire_le: expire, mode: spec.mode || null, ...(spec.attente_id ? { attente_id: Number(spec.attente_id) } : {}) };
    const cle = `accord:${randomBytes(6).toString('hex')}`;
    const id = Number(R.prepare(`INSERT INTO demandes(cle, type, owner, project_id, thread_id, priorite, titre, detail, cree_le, vivante) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`)
      .run(cle, suppression ? 'suppression' : 'permission', proprio, from || null, th || null, suppression ? 'haute' : 'normale', String(phrase).slice(0, 300), JSON.stringify(detail), maintenant()).lastInsertRowid);
    if (auto) { runner.emit({ type: 'demande', cle, statut: 'ouverte', id, thread_id: th, project_id: from, titre: String(phrase).slice(0, 300) }); const v = parTransmis(id, false); if (v) return v; }
    ligne(th, `Accord demandé : ${String(phrase).slice(0, 200)} → En attente de toi (Q${id})`, { id, statut: 'ouverte' });
    runner.emit({ type: 'demande', cle, statut: 'ouverte', id, thread_id: th, project_id: from, titre: String(phrase).slice(0, 300), nouvelle: true });
    journalGarde?.noter({ fil: th, projet: from, outil, cible: detail.cible, decision: 'demandé', regle: `Q${id}, sans attendre : ${raisons.join(' ; ')}${suppression ? ' (SUPPRESSION)' : ''}` });
    runner.logActivity({ project_id: from, thread_id: th, agent: 'jacquard', texte: `Accord demandé (Q${id}) : ${phrase}`, niveau: suppression ? 'alerte' : 'info' });
    // Fiche 11 : pendant l'absence de l’utilisateur, les actions exigeant son accord écrit sont mises de côté sans notification, pour être présentées à son retour.
    const estAbsent = !!absence?.estAbsent?.(proprio);
    if (estAbsent) {
      try { absence.mettreDeCote(proprio, { demande_id: id, cle, type: suppression ? 'suppression' : 'permission', titre: String(phrase).slice(0, 300), thread_id: th, project_id: from }); } catch {}
    } else {
      // Notification « a besoin de toi » (téléphone + cloche) : pas de bouton Autoriser dans la notification.
      try {
        notifier(proprio, { type: 'attente', titre: `Jacquard a besoin de toi · ${titreFil(th)}`, corps: `${suppression ? 'Suppression' : 'Accord'} Q${id} : ${phrase}`,
          url: `/#/attente/${id}`, tag: `q-${id}`, thread_id: th, demande: id, refusable: true });
      } catch {}
    }
    // Audit du 30/11 : un fil qui accumule les demandes ne doit pas en déposer des variantes en boucle.
    let ouvertes = 0; try { ouvertes = th ? R.prepare(`SELECT COUNT(*) n FROM demandes WHERE thread_id = ? AND statut = 'ouverte'`).get(th).n : 0; } catch {}
    const enPlus = ouvertes >= 2 ? ` Tu as maintenant ${ouvertes} demandes en attente dans ce fil : n'en dépose PAS de variante (autre écriture de la même commande) ; continue ce qui ne dépend pas d'elles, ou termine ton tour en le disant.` : '';
    const noteAbsent = estAbsent ? ' (L’utilisateur est absent : mis de côté sans notification, présenté à son retour.)' : '';
    return { id, numero: `Q${id}`, deja: false, ...(estAbsent ? { mis_de_cote: true } : {}), texte: texteDepot(id, phrase, false) + noteAbsent + enPlus };
  }
  const texteDepot = (id, phrase, deja) => `${deja ? 'Cette action est DÉJÀ en attente' : 'Demande'} Q${id} ${deja ? '' : 'déposée '}dans « En attente de toi » : « ${String(phrase).slice(0, 300)} ». L’utilisateur validera plus tard ; si c'est validé, Jacquard exécutera lui-même cette action exacte et le résultat t'arrivera dans ce fil. NE REFAIS PAS cette action et ne la contourne pas : continue le reste de ton travail (ou termine ton tour en signalant que Q${id} attend l’utilisateur).`;

  /** Réponse de l’utilisateur. oui → exécution par le serveur (en arrière-plan) ; non → l'agent est prévenu. */
  function repondre(id, { oui, appareil = null, confirmation = '', toujours = null } = {}) {
    const d = lire(id);
    if (!d || !estDifferee(d)) return { code: 404, error: 'demande introuvable' };
    if (d.statut !== 'ouverte') return { code: 409, error: 'déjà traitée', statut: d.statut, reponse: d.reponse, par_appareil: d.par_appareil };
    const det = d.detailJ;
    if (oui && det.renforce && String(confirmation || '').replace(/\s/g, '') !== String(det.attendu)) return { code: 400, error: `action importante : tape ${det.attendu} (le nombre de fichiers concernés) pour confirmer`, renforce: true };
    if (!oui) {
      if (!changer(d, 'refusee', 'refusé', { repondu_le: maintenant(), appareil })) return { code: 409, error: 'déjà traitée' };
      journalGarde?.noter({ fil: d.thread_id, projet: d.project_id, outil: det.outil, cible: det.cible, decision: 'refusé par l’utilisateur', regle: `Q${d.id} : ${(det.raisons || []).join(' ; ')}` });
      ligne(d.thread_id, `Accord refusé : ${d.titre} (Q${d.id})`, { id: d.id, statut: 'refusee' });
      prevenirAgent(d, `[Demande Q${d.id} REFUSÉE par l’utilisateur${appareil ? `, depuis ${appareil}` : ''}] « ${d.titre} ». Ne refais pas cette action et ne la contourne pas. Tiens-en compte pour la suite ; en une ou deux lignes, dis ce que tu fais à la place (ou que tu t'arrêtes là).`, { relancer: !!cfg().relancer && !!cfg().relancer_sur_refus });
      return { code: 200, ok: true, statut: 'refusee' };
    }
    // Accord ponctuel : outils que le serveur ne rejoue pas (WebFetch, lecture…) ou dont le résultat ne doit aller qu'à l'agent.
    const ponctuel = !!det.ponctuel || (det.outil?.startsWith('natif:') && !NATIFS_EXECUTABLES.includes(det.outil.slice(6)));
    if (ponctuel) {
      // Accord ponctuel : l'agent refait l'action, elle passera une fois sans redemande (consommer()).
      if (!changer(d, 'validee', 'validé (l’agent refait l’action)', { repondu_le: maintenant(), appareil })) return { code: 409, error: 'déjà traitée' };
      ligne(d.thread_id, `Accord donné : ${d.titre} (Q${d.id}) — l’agent refait l’action`, { id: d.id, statut: 'validee' });
      prevenirAgent(d, `[Demande Q${d.id} VALIDÉE par l’utilisateur] « ${d.titre} ». Refais maintenant EXACTEMENT cette action (même outil, mêmes paramètres) : elle passera sans redemande, une seule fois. Puis enchaîne la suite.`);
      return { code: 200, ok: true, statut: 'validee', relance: true };
    }
    if (!changer(d, 'en_cours', 'validé, exécution…', { repondu_le: maintenant(), appareil })) return { code: 409, error: 'déjà traitée' };
    if (toujours) try { toujours(); } catch {}
    ligne(d.thread_id, `Accord donné : ${d.titre} (Q${d.id}) — exécution par Jacquard`, { id: d.id, statut: 'en_cours' });
    executer({ ...d, statut: 'en_cours' }, appareil).catch(e => console.error('accord', d.id, e.message));
    return { code: 200, ok: true, statut: 'en_cours', relance: true };
  }

  async function executer(d, appareil) {
    const det = d.detailJ || JSON.parse(d.detail || '{}');
    let r;
    try {
      const outil = String(det.outil || '');
      const ex = outil.startsWith('natif:') ? natif : executeurs[outil];
      if (!ex) throw new Error(`aucun exécuteur pour « ${outil} »`);
      r = await ex(det.input || {}, { id: d.id, outil: outil.replace(/^natif:/, ''), project_id: d.project_id, thread_id: d.thread_id, proprio: d.owner, appareil, detail: det });
    } catch (e) { r = { ok: false, info: e.message }; }
    const ok = !!r?.ok;
    const info = String(r?.info || (ok ? 'fait' : 'échec')).slice(0, 300);
    changer({ ...d, statut: 'en_cours' }, ok ? 'executee' : 'echec', `${ok ? 'exécuté' : 'échec'} : ${info}`);
    journalGarde?.noter({ fil: d.thread_id, projet: d.project_id, outil: det.outil, cible: det.cible, decision: ok ? 'accordé' : 'échec à l’exécution', regle: `Q${d.id}, exécuté par Jacquard : ${info}` });
    runner.logActivity({ project_id: d.project_id, thread_id: d.thread_id, agent: 'jacquard', texte: `Q${d.id} ${ok ? 'exécutée' : 'en échec'} : ${d.titre}${ok ? '' : ` (${info})`}`, niveau: ok ? 'info' : 'alerte' });
    ligne(d.thread_id, `${ok ? 'Fait' : 'Échec'} : ${d.titre} (Q${d.id})${ok ? '' : ` — ${info}`}`, { id: d.id, statut: ok ? 'executee' : 'echec' });
    const sortie = r?.sortie != null ? `\nSortie :\n${court(r.sortie, 6000)}` : '';
    prevenirAgent(d, ok
      ? `[Demande Q${d.id} validée par l’utilisateur et EXÉCUTÉE par Jacquard] « ${d.titre} ».\nRésultat : ${info}${sortie}\nNe refais pas cette action, elle est faite. Si la suite de ton travail en dépendait, enchaîne maintenant ; sinon rends compte en une ligne.`
      : `[Demande Q${d.id} validée par l’utilisateur, mais l'exécution a ÉCHOUÉ] « ${d.titre} ».\nRaison : ${info}${sortie}\nNe la refais pas telle quelle : explique en une ou deux lignes ce qui bloque et ce que tu proposes.`);
    // Commande lancée depuis un élément « En attente de toi » (bouton Exécuter) : il se coche si elle a réussi.
    if (det.attente_id && surFin) try { surFin(det.attente_id, ok, info); } catch (e) { console.error('accords', e.message); }
    try { notifier(d.owner || 'proprio', { type: ok ? 'fin' : 'attente', titre: `${ok ? 'Fait' : 'Échec'} · Q${d.id} · ${titreFil(d.thread_id)}`, corps: `${d.titre}${ok ? '' : ` — ${info}`}`, url: d.thread_id ? lienFil(d.project_id, d.thread_id) : `/#/attente/${d.id}`, tag: `q-${d.id}`, thread_id: d.thread_id }); } catch {}
    return { ok, info };
  }

  // ---------- Outils natifs de Claude Code (Bash, Write, Edit…) rejoués par le serveur ----------
  async function natif(input, ctx) {
    const t = ctx.thread_id && db.getThread(ctx.thread_id);
    if (!t) throw new Error('fil d’origine introuvable : action non rejouée');
    const g = runner.configGarde ? runner.configGarde(t) : null;
    if (!g) throw new Error('configuration du garde indisponible');
    // Repasse par le garde normal, en mode « demander » (déterministe : pas d'arbitre). Refus = échec ; « accord » = c'est
    // exactement ce que l’utilisateur vient de valider ; rien à redire = on y va.
    const v = await evaluerGarde({ tool_name: ctx.outil, tool_input: input, cwd: dossierLancement(ctx.detail?.cwd, g), env: envAgent({ ...g.env, JACQUARD_PERMISSIONS: 'demander', JACQUARD_ASKLOG: '' }), session_id: null, tool_use_id: `accord-Q${ctx.id}` }, root);
    if (v.type === 'refus') return { ok: false, info: String(v.motif || 'refusé par le garde').replace(/ N'essaie pas.*$/, '') };
    // Fichiers lancés par la commande : tels qu'au moment de l'accord, sinon rien n'est exécuté.
    if (ctx.detail?.fichiers) {
      const maintenant = empreintesFichiers(input.command, dossierLancement(ctx.detail?.cwd, g));
      const change = Object.keys(ctx.detail.fichiers).find(f => maintenant[f] !== ctx.detail.fichiers[f]);
      if (change) return { ok: false, info: `le fichier « ${change} » a changé (ou disparu) depuis ton accord : rien n'est exécuté. Si c'est voulu, l'agent doit redemander.` };
    }
    const o = { permissionDecision: v.entree ? 'allow' : null, updatedInput: v.entree };
    const ti = o.permissionDecision === 'allow' && o.updatedInput ? o.updatedInput : input;
    const cwd = dossierLancement(ctx.detail?.cwd, g);
    if (ctx.outil === 'Write') {
      const f = resolve(cwd, ti.file_path); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, String(ti.content ?? ''), 'utf8');
      return { ok: true, info: `fichier écrit : ${f} (${Buffer.byteLength(String(ti.content ?? ''))} octets)` };
    }
    if (ctx.outil === 'Edit' || ctx.outil === 'MultiEdit') {
      const f = resolve(cwd, ti.file_path);
      if (!existsSync(f)) return { ok: false, info: `fichier introuvable : ${f}` };
      let txt = readFileSync(f, 'utf8');
      const edits = ctx.outil === 'Edit' ? [ti] : (ti.edits || []);
      for (const e of edits) {
        const n = txt.split(String(e.old_string)).length - 1;
        if (!n) return { ok: false, info: `texte à remplacer introuvable dans ${f} (le fichier a changé depuis la demande)` };
        if (n > 1 && !e.replace_all) return { ok: false, info: `texte à remplacer présent ${n} fois dans ${f} : remplacement ambigu, rien n'est modifié` };
        txt = e.replace_all ? txt.split(String(e.old_string)).join(String(e.new_string)) : txt.replace(String(e.old_string), () => String(e.new_string));
      }
      writeFileSync(f, txt, 'utf8');
      return { ok: true, info: `fichier modifié : ${f} (${edits.length} remplacement${edits.length > 1 ? 's' : ''})` };
    }
    // Commande : même interpréteur que l'agent (bash ; PowerShell sous Windows), même dossier, même environnement.
    const cmd = String(ti.command || '');
    const [bin, args] = ctx.outil === 'PowerShell' ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd]]
      : process.platform === 'win32' ? ['bash', ['-c', cmd]] : [existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh', ['-c', cmd]];
    const delai = Math.min(Math.max(Number(ti.timeout) || 120000, 1000), 600000);
    return await new Promise(ok => {
      let out = '', fini = false;
      const c = spawn(bin, args, { cwd, env: envAgent(g.env), windowsHide: true });
      const garde = setTimeout(() => { try { c.kill('SIGKILL'); } catch {} }, delai);
      const lire = b => { if (out.length < 200000) out += b.toString('utf8'); };
      c.stdout.on('data', lire); c.stderr.on('data', lire);
      c.on('error', e => { if (fini) return; fini = true; clearTimeout(garde); ok({ ok: false, info: `commande impossible à lancer : ${e.message}`, sortie: out }); });
      c.on('close', code => { if (fini) return; fini = true; clearTimeout(garde); ok({ ok: code === 0, info: code === 0 ? 'commande terminée (code 0)' : code == null ? `commande arrêtée (délai de ${delai / 1000} s)` : resumeEchec(cmd, code, out), sortie: out }); });
    });
  }

  /**
   * Avant de déposer un accord pour un outil natif que le serveur rejouera (Bash, Write, Edit…) : le garde, interrogé comme
   * au moment de l'exécution (mode « demander »), le refuserait-il de toute façon ? Si oui, rien n'est déposé : l’utilisateur
   * n'a pas à trancher une action qui échouera (29/11 : Q22 demandait un curl que le garde interdit). Rend le motif ou null.
   */
  async function refusDAvance(th, outilNatif, input, cwdAgent = null) {
    if (!NATIFS_EXECUTABLES.includes(outilNatif)) return null;
    const t = th && db.getThread(th); const g = t && runner.configGarde ? runner.configGarde(t) : null;
    if (!g) return null;
    try {
      const v = await evaluerGarde({ tool_name: outilNatif, tool_input: input, cwd: dossierLancement(cwdAgent, g), env: envAgent({ ...g.env, JACQUARD_PERMISSIONS: 'demander', JACQUARD_ASKLOG: '' }), session_id: null, tool_use_id: 'accord-avant-depot' }, root);
      // Garde injoignable ou en erreur : on ne décide pas à sa place, la demande est déposée comme avant.
      if (v.type === 'refus' && !/garde (injoignable|indisponible)|erreur du garde/.test(String(v.motif || ''))) return String(v.motif || 'refusé par le garde').replace(/ N'essaie pas.*$/, '');
    } catch {}
    return null;
  }

  /** Accord ponctuel : l'agent refait l'action validée → elle passe une fois. Rend true si un accord a été consommé. */
  function consommer(th, outil, input) {
    if (!th) return null;
    const emp = empreinte(outil, input);
    const d = R.prepare(`SELECT * FROM demandes WHERE thread_id = ? AND statut = 'validee' AND detail LIKE ? ORDER BY id LIMIT 1`).get(th, `%"empreinte":"${emp}"%`);
    if (!d) return null;
    if (!R.prepare(`UPDATE demandes SET statut = 'executee', reponse = 'validé, refait par l’agent' WHERE id = ? AND statut = 'validee'`).run(d.id).changes) return null;
    runner.emit({ type: 'demande', cle: d.cle, statut: 'executee', id: d.id, thread_id: th });
    journalGarde?.noter({ fil: th, projet: d.project_id, outil, cible: d.titre, decision: 'accordé', regle: `Q${d.id} : accord ponctuel de l’utilisateur, une fois` });
    return d.id;
  }

  /**
   * Audit du 30/11 (cartes en boucle dans les fils TP) : la même action (même empreinte, ou même commande aux espaces près)
   * a-t-elle déjà été validée par l’utilisateur et exécutée dans CE fil depuis moins de `heures` ? Rend son numéro, sinon null.
   * Jamais pour une suppression ni une action vers l'extérieur (l'appelant les exclut ; ici, revérifié sur la demande).
   */
  function dejaValide(th, outil, input, heures = 12) {
    // Seulement les actions que le serveur a lui-même exécutées (Bash, Write…) ; jamais un accord ponctuel (« une fois »).
    if (!th || !String(outil).startsWith('natif:') || !NATIFS_EXECUTABLES.includes(String(outil).slice(6))) return null;
    const emp = empreinte(outil, input), cibleN = cibleNormale(outil, input);
    const depuis = new Date(Date.now() - heures * 3600e3).toISOString();
    const l = R.prepare(`SELECT id, type, detail FROM demandes WHERE thread_id = ? AND statut = 'executee' AND type = 'permission' AND repondu_le >= ? AND detail LIKE '%"differee":1%' ORDER BY id DESC LIMIT 50`).all(th, depuis);
    const d = l.find(x => { try { const dt = JSON.parse(x.detail || '{}'); if (dt.outil !== outil || dt.ponctuel || [].concat(dt.raisons || []).some(r => /EXTÉRIEUR/.test(String(r)))) return false; return dt.empreinte === emp || (cibleN && cibleNormale(dt.outil, dt.input) === cibleN); } catch { return false; } });
    if (!d) return null;
    // Contenu figé : si la commande lance des fichiers (script, Makefile…), ils doivent être tels qu'au moment de l'accord.
    try {
      const dt = JSON.parse(d.detail || '{}');
      if (dt.fichiers && Object.keys(dt.fichiers).length) {
        const t = db.getThread(th), g = t && runner.configGarde ? runner.configGarde(t) : null;
        if (!g) return null;
        const maintenant = empreintesFichiers(input.command, dossierLancement(dt.cwd, g));
        if (Object.keys(dt.fichiers).some(f => maintenant[f] !== dt.fichiers[f])) return null;
      }
    } catch { return null; }
    return d.id;
  }

  /**
   * L'agent retire une demande d'accord devenue inutile (audit des conversations, 27/11 : essai TP4, 14 accords inutiles
   * laissés à l’utilisateur). Retirer = ne rien exécuter : c'est un refus venant de l'agent lui-même, jamais une validation.
   * `autorise` : l'appelant a vérifié que l'accord vient de son fil ou d'un fil qu'il a lancé. Trace : statut « ecartee »,
   * raison, journal du garde, ligne dans le fil d'origine.
   */
  /**
   * Arbitrage N+1 (« OK, arbitrage N+1 », 30/11) : le fil PARENT direct tranche une demande MINEURE de son sous-fil.
   * decision : 'oui' | 'non' | 'remonter'. Jamais pour une demande importante (envoi, suppression, argent, noyau, hors
   * périmètre, geste, principe, urgente, renforcée, déjà remontée ou vieille de plus de 30 min : raisonsImportante, la même
   * règle que la case Demandes). 'oui' seulement si le parent pourrait faire l'action lui-même sans accord (son garde,
   * mode « demander ») : un parent ne valide jamais plus que ses propres droits. Tout est noté au journal et dans le fil.
   */
  async function trancherParParent(id, { parentTh, decision, raison = '', actif = true, maintenantMs = Date.now() } = {}) {
    if (!actif) return { code: 403, error: 'arbitrage par le fil parent coupé (regles.yaml › accords.arbitrage_n1) : la demande reste à l’utilisateur' };
    const d = lire(String(id ?? '').replace(/^Q/i, ''));
    if (!d || !estDifferee(d)) return { code: 404, error: 'demande introuvable (numéro Qn d’un accord du garde)' };
    if (d.statut !== 'ouverte') return { code: 409, error: `déjà traitée (${d.statut})` };
    const fils = d.thread_id && db.getThread(d.thread_id);
    if (!fils || !parentTh || fils.parent_thread_id !== parentTh) return { code: 403, error: 'seul le fil parent direct du fil qui a demandé peut trancher (sinon : l’utilisateur)' };
    if (!['oui', 'non', 'remonter'].includes(decision)) return { code: 400, error: "decision : 'oui', 'non' ou 'remonter'" };
    const motif = String(raison || '').trim().slice(0, 400);
    if (!motif) return { code: 400, error: 'raison obligatoire (une ligne : pourquoi tu valides, refuses ou remontes)' };
    const det = d.detailJ || {};
    const parent = db.getThread(parentTh);
    const qui = `fil parent « ${String(parent?.title || parentTh).slice(0, 80)} »`;
    const noter = dec => { journalGarde?.noter({ fil: d.thread_id, projet: d.project_id, outil: det.outil, cible: det.cible, decision: dec, regle: `Q${d.id} tranchée par le ${qui} : ${motif}` });
      runner.logActivity({ project_id: d.project_id, thread_id: d.thread_id, agent: 'jacquard', texte: `Q${d.id} ${dec} par le ${qui} : ${motif}` }); };
    if (decision === 'remonter') {
      R.prepare(`UPDATE demandes SET detail = ? WHERE id = ? AND statut = 'ouverte'`).run(JSON.stringify({ ...det, escalade: 1, escalade_raison: motif }), d.id);
      runner.emit({ type: 'demande', cle: d.cle, statut: 'ouverte', id: d.id, thread_id: d.thread_id });
      noter('remontée à l’utilisateur');
      ligne(d.thread_id, `Q${d.id} remontée à l’utilisateur par le ${qui} : ${motif}`, { id: d.id, statut: 'ouverte' });
      return { code: 200, ok: true, statut: 'ouverte', remontee: true };
    }
    if (decision === 'oui') {
      const importante = raisonsImportante({ type: d.type, titre: d.titre, detail: det, priorite: d.priorite, renforce: det.renforce, chaine_fils: [parentTh], cree_le: d.cree_le }, { maintenant: maintenantMs });
      if (importante.length) return { code: 403, error: `demande importante (${importante.join(', ')}) : elle reste à l’utilisateur` };
      const outil = String(det.outil || '');
      if (!outil.startsWith('natif:') || !NATIFS_EXECUTABLES.includes(outil.slice(6))) return { code: 403, error: 'action que le fil parent ne peut pas vérifier (pas une commande ni une écriture de fichier) : elle reste à l’utilisateur' };
      const g = runner.configGarde ? runner.configGarde(parent) : null;
      if (!g) return { code: 403, error: 'droits du fil parent illisibles : la demande reste à l’utilisateur' };
      const v = await evaluerGarde({ tool_name: outil.slice(6), tool_input: det.input || {}, cwd: g.cwd, env: envAgent({ ...g.env, JACQUARD_PERMISSIONS: 'demander', JACQUARD_ASKLOG: '' }), session_id: null, tool_use_id: `n1-Q${d.id}` }, root);
      if (v.type !== 'permis') return { code: 403, error: `le fil parent n’a pas lui-même le droit de faire cette action sans accord (${String(v.motif || v.type).slice(0, 200)}) : elle reste à l’utilisateur` };
    }
    const r = repondre(d.id, { oui: decision === 'oui', appareil: qui });
    if (r.code === 200) noter(decision === 'oui' ? 'validée' : 'refusée');
    return r;
  }

  function retirer(id, { autorise = false, raison = '', qui = '' } = {}) {
    const d = lire(String(id ?? '').replace(/^Q/i, ''));
    if (!d || !estDifferee(d)) return { code: 404, error: 'demande d’accord introuvable' };
    if (d.statut !== 'ouverte') return { code: 409, error: 'déjà traitée', statut: d.statut };
    if (!autorise) return { code: 403, error: `Q${d.id} est un accord demandé par un autre fil : seul ce fil (ou celui qui l’a lancé) peut le retirer ; sinon, laisse-le à l’utilisateur` };
    const pourquoi = String(raison || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (pourquoi.length < 8) return { code: 400, error: 'raison : dis en une phrase pourquoi cet accord n’est plus utile' };
    if (!changer(d, 'ecartee', `retiré par l’agent${qui ? ` (fil « ${String(qui).slice(0, 80)} »)` : ''} : ${pourquoi}`, { repondu_le: maintenant() })) return { code: 409, error: 'déjà traitée' };
    journalGarde?.noter({ fil: d.thread_id, projet: d.project_id, outil: d.detailJ.outil, cible: d.detailJ.cible, decision: 'retiré par l’agent', regle: `Q${d.id} : ${pourquoi}` });
    ligne(d.thread_id, `Accord retiré (plus utile) : ${d.titre} (Q${d.id}) — ${pourquoi}`, { id: d.id, statut: 'ecartee' });
    runner.logActivity({ project_id: d.project_id, thread_id: d.thread_id, agent: 'jacquard', texte: `Q${d.id} retirée par l'agent : ${pourquoi}` });
    return { code: 200, ok: true, statut: 'ecartee', info: `Q${d.id} retirée de « En attente de toi » (rien n'a été exécuté).` };
  }

  // Expiration (réglable : accords.expiration_h) et reprise après un redémarrage.
  function expirer() {
    const l = R.prepare(`SELECT * FROM demandes WHERE statut IN ('ouverte', 'validee') AND detail LIKE '%"differee":1%'`).all();
    let n = 0;
    for (const d of l) {
      const det = JSON.parse(d.detail || '{}');
      if (!det.expire_le || det.expire_le > maintenant()) continue;
      if (!changer(d, 'expiree', 'expirée sans réponse', { repondu_le: maintenant() })) continue;
      n++;
      ligne(d.thread_id, `Accord expiré sans réponse : ${d.titre} (Q${d.id})`, { id: d.id, statut: 'expiree' });
      const t = d.thread_id && db.getThread(d.thread_id);
      if (t) { const m = db.addMessage({ thread_id: t.id, role: 'user', author: 'jacquard', content: `[Demande Q${d.id} expirée sans réponse de l’utilisateur] « ${d.titre} » n'a pas été faite. Si elle est toujours utile, redemande-la.` }); runner.emit({ type: 'message', thread_id: t.id, project_id: t.project_id, message: m }); }
    }
    return n;
  }
  function reprendreAuDemarrage() {
    const l = R.prepare(`SELECT * FROM demandes WHERE statut = 'en_cours' AND detail LIKE '%"differee":1%'`).all();
    for (const d of l) {
      if (!changer(d, 'echec', 'interrompue par un redémarrage pendant l’exécution : non rejouée (pas de double exécution)')) continue;
      ligne(d.thread_id, `Échec : ${d.titre} (Q${d.id}) — interrompue par un redémarrage, non rejouée`, { id: d.id, statut: 'echec' });
      // Q253 (Astrolab, 07/12) : le message était posé SANS relancer l'agent ; son tour était fini (accord différé), donc le
      // fil restait figé jusqu'à un « ok continue » de l’utilisateur (45 min). L'agent est maintenant relancé (comme après une
      // validation), un peu après le démarrage pour ne pas croiser la reprise des tours ; l'action n'est toujours pas rejouée.
      const texte = `[Demande Q${d.id}] « ${d.titre} » : Jacquard a redémarré pendant son exécution. Elle n'est pas rejouée automatiquement (pour éviter de la faire deux fois). Vérifie son effet réel : si elle n'a rien changé (lecture), redemande-la ; sinon continue ton travail sans elle.`;
      const t = setTimeout(() => { try { prevenirAgent({ ...d }, texte); } catch (e) { console.error('accords', e.message); } }, delaiRepriseMs); t.unref?.();
    }
    return l.length;
  }
  reprendreAuDemarrage();
  try { expirer(); } catch (e) { console.error('accords', e.message); }
  const minuterie = setInterval(() => { try { expirer(); } catch (e) { console.error('accords', e.message); } }, 60000); minuterie.unref?.();

  // refusCertain (noyau/execution-python) = même vérification préalable que refusDAvance (fix/attente) : une seule.
    // Relais d'un message de l’utilisateur (lancer_fil / ecrire_fil avec message_proprio) : le module noyau relit lui-même le message.
  const noterTransmis = (filCible, filSource) => { try { return transmis?.noterTransmis({ filCible, filSource }) || null; } catch (e) { console.error('accord transmis :', e.message); return null; } };
  return { refusDAvance, refusCertain: refusDAvance, deposer, noterTransmis, dejaValide, repondre, retirer, trancherParParent, executer, natif, consommer, expirer, reprendreAuDemarrage, estDifferee, lire, empreinte };
}
