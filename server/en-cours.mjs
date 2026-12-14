// Panneau « En cours » (26/11/2026, repris du panneau de session de Claude Code bureau).
//
// Une seule liste de tout ce qui tourne, avec un bouton Stop par ligne :
//   - agents au travail (fils en cours, en file) — l'arrêt passe par runner.stop, comme le bouton Arrêter du fil ;
//   - tâches actives ;
//   - processus et serveurs lancés par les agents sur la machine de Jacquard (le conteneur du NAS), avec leurs ports
//     en écoute et le fil d'origine (variable JACQUARD_FIL héritée de la session de l'agent). Un processus dont le fil a
//     fini de travailler est « orphelin » : c'est le cas des serveurs de test oubliés ;
//   - commandes en cours sur le PC (file pc_travaux, agents et bouton Exécuter) ;
//   - travaux des exécuteurs (bac à sable, local) ;
//   - et, replié en bas, ce qui a fini depuis 24 h, échecs compris.
//
// Ce qui attend l’utilisateur n'est pas recopié ici : la ligne renvoie vers « En attente de toi ».
// Chaque arrêt est écrit dans le journal d'audit (ajout seul, chaîné) par l'appelant.
import { readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { usdVersEur } from './euros.mjs';
import { titreCommande } from './titre-commande.mjs';

const HZ = 100; // ticks par seconde de /proc/<pid>/stat (USER_HZ, 100 sur Linux)

// Processus d'infrastructure d'un agent : ils meurent avec la session de l'agent, inutile de les montrer.
// Plomberie du bac à sable des commandes Bash (30/11/2026, plainte de l’utilisateur : « socat UNIX-LISTEN… », « exec 3<&- || exit 126… »,
// « { set +euvx unset TMOUT… » listés comme des fils) : ce ne sont pas des travaux, jamais montrés.
const INFRA = /(?:^|[\s/])(?:claude|cli\.js)(?:\s|$)|server\/mcp\.mjs|@playwright[\\/]mcp|server\/garde\.mjs|\bapp-server\b|statusline-capture|\bsocat\b.*UNIX-(?:LISTEN|CONNECT)|\bexec \d<&-|\{ set \+euvx|\bbwrap\b|\bbubblewrap\b/;

const lire = f => { try { return readFileSync(f, 'utf8'); } catch { return null; } };

/** Ports TCP en écoute → inode de socket. */
function portsEnEcoute(proc) {
  const parInode = new Map();
  for (const f of ['tcp', 'tcp6']) {
    const t = lire(join(proc, 'net', f)); if (!t) continue;
    for (const l of t.split('\n').slice(1)) {
      const c = l.trim().split(/\s+/); if (c.length < 10 || c[3] !== '0A') continue; // 0A = LISTEN
      const [ip, ph] = c[1].split(':');
      const port = parseInt(ph, 16), inode = c[9];
      const local = /^0+$/.test(ip) ? 'toutes' : /^0100007F$|^0{24}01000000$/i.test(ip) ? 'localhost' : 'réseau';
      if (!parInode.has(inode)) parInode.set(inode, { port, ecoute: local });
    }
  }
  return parInode;
}

/** Photographie des processus de la machine (Linux). Rien sous Windows. */
export function scannerProcessus({ proc = '/proc', soi = process.pid } = {}) {
  let pids;
  try { pids = readdirSync(proc).filter(x => /^\d+$/.test(x)).map(Number); } catch { return { dispo: false, liste: [] }; }
  const btime = Number((lire(join(proc, 'stat')) || '').match(/^btime (\d+)/m)?.[1] || 0);
  const ports = portsEnEcoute(proc);
  const liste = [];
  for (const pid of pids) {
    const stat = lire(join(proc, String(pid), 'stat')); if (!stat) continue;
    const apres = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const ppid = Number(apres[1]), pgid = Number(apres[2]), etat = apres[0], debut = Number(apres[19]);
    if (etat === 'Z') continue; // zombie : déjà fini
    const cmd = (lire(join(proc, String(pid), 'cmdline')) || '').split('\0').filter(Boolean);
    if (!cmd.length) continue; // fil noyau
    const env = {};
    for (const kv of (lire(join(proc, String(pid), 'environ')) || '').split('\0')) {
      const i = kv.indexOf('='); const k = kv.slice(0, i);
      if (k === 'JACQUARD_FIL' || k === 'JACQUARD_PROJET' || k === 'JACQUARD_MACHINE') env[k] = kv.slice(i + 1);
    }
    const mesPorts = [];
    try {
      for (const fd of readdirSync(join(proc, String(pid), 'fd'))) {
        let l; try { l = readlinkSync(join(proc, String(pid), 'fd', fd)); } catch { continue; }
        const m = /^socket:\[(\d+)\]$/.exec(l); if (m && ports.has(m[1])) mesPorts.push(ports.get(m[1]));
      }
    } catch {}
    let cwd = null; try { cwd = readlinkSync(join(proc, String(pid), 'cwd')); } catch {}
    liste.push({ pid, ppid, pgid, cmd, env, ports: mesPorts, cwd, depuis: btime ? new Date((btime + debut / HZ) * 1000).toISOString() : null });
  }
  // Ancêtres du serveur Jacquard (init du conteneur, shell de lancement) : jamais montrés, jamais arrêtables.
  const parPid = new Map(liste.map(p => [p.pid, p]));
  const ancetres = new Set(); { let p = parPid.get(soi), n = 0; while (p && n++ < 50) { ancetres.add(p.pid); p = parPid.get(p.ppid); } }
  return { dispo: true, liste, parPid, ancetres, soi };
}

/** Descendants d'un processus (lui compris), d'après une photographie. */
export function descendants(scan, pid) {
  const enfants = new Map();
  for (const p of scan.liste) { if (!enfants.has(p.ppid)) enfants.set(p.ppid, []); enfants.get(p.ppid).push(p.pid); }
  const out = [], pile = [pid];
  while (pile.length && out.length < 500) { const x = pile.pop(); out.push(x); pile.push(...(enfants.get(x) || [])); }
  return out;
}

/**
 * Processus à montrer : lancés dans la session d'un agent (JACQUARD_FIL), ou serveur en écoute qui n'est pas Jacquard.
 * travaille(id) : le fil travaille-t-il encore ? (sinon le processus est orphelin)
 */
export function processusVisibles(scan, { travaille = () => false } = {}) {
  if (!scan.dispo) return [];
  const { parPid, ancetres, soi } = scan;
  const infra = p => INFRA.test(p.cmd.join(' '));
  const out = [];
  for (const p of scan.liste) {
    if (p.pid === soi || ancetres.has(p.pid)) continue;
    if (/^(ps|ss|netstat)$/.test(p.cmd[0]?.split('/').pop() || '')) continue;
    const fil = p.env.JACQUARD_FIL || null;
    if (fil && infra(p)) continue;
    if (!fil && !p.ports.length) continue;               // ni lancé par un agent, ni serveur : pas notre affaire
    // On ne montre que le haut de chaque arbre lancé (le shell d'un « npm run dev » et ses enfants = une ligne).
    const parent = parPid.get(p.ppid);
    if (parent && parent.pid !== soi && !ancetres.has(parent.pid) && (parent.env.JACQUARD_FIL || null) === fil && !infra(parent)) continue;
    const arbre = descendants(scan, p.pid).map(x => parPid.get(x)).filter(Boolean);
    const ports = [...new Map(arbre.flatMap(x => x.ports).map(x => [x.port, x])).values()].sort((a, b) => a.port - b.port);
    const vivant = fil ? travaille(fil) : null;
    out.push({
      pid: p.pid, commande: resumeCommande(p.cmd), commande_complete: p.cmd.join(' ').slice(0, 2000), dossier: p.cwd,
      ports, depuis: p.depuis, fil, projet: p.env.JACQUARD_PROJET || null, processus: arbre.length,
      origine: fil ? (vivant ? 'fil' : 'orphelin') : 'inconnue',
    });
  }
  return out.sort((a, b) => (a.origine === 'orphelin' ? 0 : 1) - (b.origine === 'orphelin' ? 0 : 1) || String(a.depuis).localeCompare(String(b.depuis)));
}

// « sh -c npx vite --port 5173 » → « npx vite --port 5173 »
export function resumeCommande(cmd) {
  let c = [...cmd];
  if (/^(ba|da|z)?sh$/.test(c[0]?.split('/').pop() || '') && c[1] === '-c') c = [c.slice(2).join(' ')];
  else if (/^(ba|da|z)?sh$/.test(c[0]?.split('/').pop() || '') && /^-\w*c$/.test(c[1] || '')) c = [c.slice(2).join(' ')];
  if (/(^|\/)node$/.test(c[0] || '') && c[1]) c = [c[1].split('/').slice(-2).join('/'), ...c.slice(2)];
  return c.join(' ').replace(/\s+/g, ' ').trim().slice(0, 160);
}

const arrondiEur = e => (e == null ? null : Math.round(e * 1000) / 1000);
/**
 * #96 : coût en euros (équivalent API, comme la page Usage) par agent (fil) : { session_eur, fil_eur, tours }.
 * Session = les tours de la dernière session du fournisseur (runs.session_id) ; sans session notée, les tours depuis le
 * dernier changement de modèle. Un fil sans tour coûté : null (rien d'affiché).
 */
export function coutsAgents(R, ids) {
  const out = new Map();
  const u = [...new Set((ids || []).filter(Boolean))].slice(0, 200);
  if (!u.length) return out;
  const q = u.map(() => '?').join(',');
  for (const r of R.prepare(`SELECT thread_id, SUM(cost_equiv_usd) usd, COUNT(cost_equiv_usd) n FROM runs WHERE thread_id IN (${q}) GROUP BY thread_id`).all(...u)) {
    out.set(r.thread_id, { fil_eur: r.n ? arrondiEur(usdVersEur(r.usd)) : null, session_eur: null, tours: r.n });
  }
  const der = R.prepare(`SELECT session_id, provider, model FROM runs WHERE thread_id = ? ORDER BY id DESC LIMIT 1`);
  const parSession = R.prepare(`SELECT SUM(cost_equiv_usd) usd, COUNT(cost_equiv_usd) n FROM runs WHERE thread_id = ? AND session_id = ?`);
  const recents = R.prepare(`SELECT provider, model, cost_equiv_usd FROM runs WHERE thread_id = ? ORDER BY id DESC LIMIT 200`);
  for (const [id, c] of out) {
    const d = der.get(id); if (!d) continue;
    let usd = null;
    if (d.session_id) { const s = parSession.get(id, d.session_id); usd = s?.n ? s.usd : null; }
    else { let s = 0, n = 0; for (const r of recents.all(id)) { if (r.provider !== d.provider || (r.model || null) !== (d.model || null)) break; if (r.cost_equiv_usd != null) { s += r.cost_equiv_usd; n++; } } usd = n ? s : null; }
    c.session_eur = arrondiEur(usdVersEur(usd));
  }
  return out;
}

export function createEnCours({ db, runner, orchestration, executeurs = null, scanner = scannerProcessus, tuer = (pid, sig) => process.kill(pid, sig), plateforme = process.platform }) {
  const R = db.raw || db;
  const iso = () => new Date().toISOString();
  const nomProjet = new Map();
  const projet = pid => { if (!pid) return null; if (!nomProjet.has(pid)) nomProjet.set(pid, db.getProject?.(pid)?.name || pid); return nomProjet.get(pid); };
  const titreFil = id => { try { return id ? (db.getThread(id)?.title || null) : null; } catch { return null; } };
  // visible(project_id) : le compte qui regarde a-t-il accès à ce projet ? Un fil inconnu n'est visible que du compte principal.
  const filVisibleDe = visible => id => { const t = id && db.getThread(id); return t ? visible(t.project_id) : visible('jacquard'); };

  // Portée du panneau (30/11/2026, demande de l’utilisateur : « voir TOUS les threads en dessous de nous »). Remplace la règle
  // n-1 du 27/11, qui cachait les fils des sous-projets et ceux lancés par un fil de l’utilisateur plutôt que par le Pilote.
  // Dans un projet : tous ses fils, ceux de ses sous-projets (tous niveaux) et tout ce que ces fils ont lancé (récursif).
  // Dans un fil : ce fil et tous ses descendants. Rend null (pas de filtre) sans portée.
  function porteeDe({ projet: P = null, fil: T = null } = {}) {
    if (!P && !T) return null;
    const un = (sql, ...a) => { try { return R.prepare(sql).get(...a); } catch { return null; } };
    const tous = (sql, ...a) => { try { return R.prepare(sql).all(...a); } catch { return []; } };
    let t = T ? un(`SELECT id, project_id, kind FROM threads WHERE id = ?`, T) : null;
    if (t && t.kind === 'coordinateur') { P = t.project_id; t = null; }   // le fil du Pilote = le projet lui-même
    const ids = new Set(), file = [];
    const ajouter = id => { if (id && !ids.has(id)) { ids.add(id); file.push(id); } };
    let racines;
    if (t) { ajouter(t.id); racines = new Set([t.id]); }
    else {
      // Le projet et ses sous-projets, à tous les niveaux : tous leurs fils.
      const projets = new Set([P]);
      for (let i = 0, l = [P]; i < l.length && i < 200; i++) for (const r of tous(`SELECT id FROM projects WHERE parent_id = ?`, l[i])) if (!projets.has(r.id)) { projets.add(r.id); l.push(r.id); }
      for (const pid of projets) for (const r of tous(`SELECT id FROM threads WHERE project_id = ?`, pid)) ajouter(r.id);
      const c = un(`SELECT id FROM threads WHERE project_id = ? AND kind = 'coordinateur'`, P);
      racines = new Set(c ? [c.id] : []);
    }
    // Puis tout ce que ces fils ont lancé, récursivement (même dans un autre projet).
    for (let i = 0; i < file.length && ids.size < 5000; i++) for (const r of tous(`SELECT id FROM threads WHERE parent_thread_id = ?`, file[i])) ajouter(r.id);
    return { racines, ids, projet: t ? null : P };
  }

  function instantane(visible = () => true, portee = null) {
    const filVisible = filVisibleDe(visible);
    const D = porteeDe(portee || {});
    const dansFil = id => !D || (!!id && D.ids.has(id));
    // Agents : tout fil qui travaille ou attend son tour (le Manager en donne l'arbre complet).
    let agents = [];
    try {
      const o = orchestration.instantane(visible, { heures: 24 });
      agents = (o.noeuds || []).filter(n => ['en_cours', 'file', 'attend'].includes(n.etat))
        .map(n => ({ id: n.id, titre: n.kind === 'coordinateur' ? `Pilote · ${n.projet}` : n.titre, projet: n.projet, project_id: n.project_id, etat: n.etat, sous_agent: n.kind === 'sous-agent',
          moteur: n.model || n.provider || null, machine: n.machine || null, depuis: n.en_cours_depuis, duree_ms: n.duree_ms, parent: n.parent_thread_id, hors_pilote: n.hors_pilote }));
      // Fils de l’utilisateur qui travaillent (pas dans l'arbre délégué)
      for (const id of runner.running?.keys?.() || []) {
        if (agents.some(a => a.id === id)) continue;
        const t = db.getThread(id); if (!t || !visible(t.project_id)) continue;
        agents.push({ id, titre: t.kind === 'coordinateur' ? (t.project_id === 'jacquard' ? 'Conversation principale' : `Pilote · ${projet(t.project_id)}`) : t.title, projet: projet(t.project_id), project_id: t.project_id, etat: 'en_cours', depuis: null, hors_pilote: !!t.hors_pilote || !!db.filDeLigneePrivee?.(t) });
      }
    } catch {}
    if (D) agents = agents.filter(a => a.sous_agent ? D.ids.has(a.parent) : D.ids.has(a.id));
    // #96 : coût en euros (équivalent API, server/euros.mjs) de chaque agent : sa session en cours et tout son fil.
    try { const cs = coutsAgents(R, agents.map(a => a.id)); for (const a of agents) a.cout = cs.get(a.id) || { session_eur: null, fil_eur: null, tours: 0 }; } catch {}

    // Une tâche et le fil qui l'exécute sont UN travail (30/11/2026) : la tâche est portée par la ligne du fil (agent.tache),
    // elle n'a sa propre ligne que sans fil qui travaille.
    // « En cours » réel (01/12) : une tâche « en cours » dont le fil ne travaille pas, n'est pas en file et qui n'a pas bougé
    // depuis 30 min ne tourne plus (reste d'un redémarrage, boucle coupée) : elle n'est pas montrée comme au travail.
    const fileIds = (() => { try { return new Set((orchestration.enFile?.() || []).map(r => r.thread_id)); } catch { return new Set(); } })();
    // Statut fiable (01/12, chien de garde) : quand le moteur dit quelles tâches il exécute vraiment (runner.tachesActives),
    // c'est la source de vérité ; l'heuristique des 30 min ne sert plus qu'aux moteurs qui ne le disent pas.
    const T = (() => { try { return runner.tachesActives?.() || null; } catch { return null; } })();
    const prises = T ? new Set([...(T.actives || [])]) : null;
    const tourne = t => (t.thread_id && (runner.running?.has?.(t.thread_id) || fileIds.has(t.thread_id))) || (prises ? prises.has(t.id) : t.etat === 'verification' || Date.now() - Date.parse(t.updated_at || 0) < 30 * 60e3);
    const taches = R.prepare(`SELECT id, titre, etat, project_id, thread_id, parent_thread_id, essais, max_essais, updated_at FROM tasks WHERE etat IN ('en_cours', 'verification') ORDER BY id DESC LIMIT 50`).all()
      .filter(t => visible(t.project_id) && tourne(t))
      .filter(t => !D || D.ids.has(t.parent_thread_id) || D.ids.has(t.thread_id) || (!t.parent_thread_id && t.project_id === D.projet)).map(t => ({ ...t, projet: projet(t.project_id) }))
      .filter(t => {
        const norm = s => String(s || '').toLowerCase().replace(/^#\d+\s*/, '').replace(/\s*[·:—-]\s*/g, ' ').replace(/\s+/g, ' ').trim();
        const a = (t.thread_id && agents.find(x => x.id === t.thread_id))
          || (norm(t.titre) && agents.find(x => !x.sous_agent && !x.tache && x.project_id === t.project_id && norm(x.titre) === norm(t.titre)));
        if (!a) return true;
        a.tache = { id: t.id, titre: t.titre, essais: t.essais, max_essais: t.max_essais }; return false;
      });

    let pc = [];
    try {
      pc = R.prepare(`SELECT * FROM pc_travaux WHERE statut IN ('pret', 'en_cours', 'analyse', 'analyse_en_cours') ORDER BY id DESC LIMIT 30`).all()
        .filter(r => r.titre !== 'explorateur') // explorateur de fichiers : jamais dans « Agents en cours »
        .filter(r => filVisible(r.thread_id) && dansFil(r.thread_id)).map(r => ({ id: r.id, thread_id: r.thread_id, langage: r.langage, statut: r.statut, origine: r.origine, debut_le: r.debut_le, cree_le: r.cree_le, commande: String(r.commande || '').slice(0, 300), titre: titreCommande(r.commande, { titre: r.titre }), titre_fil: titreFil(r.thread_id), arret: !!r.arret }));
    } catch {}

    let travaux = [];
    try { travaux = (executeurs?.enCours?.() || []).filter(w => dansFil(w.fil)); } catch {}

    const scan = plateforme === 'linux' ? scanner() : { dispo: false, liste: [] };
    const processus = processusVisibles(scan, { travaille: id => !!runner.running?.has?.(id) })
      .filter(p => filVisible(p.fil) && (!D || D.ids.has(p.fil) || (!p.fil && D.projet === 'jacquard'))).map(p => ({ ...p, titre_fil: titreFil(p.fil), projet_nom: projet(p.projet) }));

    // Fini depuis 24 h : tours d'agents (runs), commandes PC.
    const depuis = new Date(Date.now() - 24 * 3600e3).toISOString();
    let finis = [];
    try {
      finis = R.prepare(`SELECT r.id, r.thread_id, r.project_id, r.kind, r.provider, r.model, r.ok, r.erreur, r.duree_ms, r.started_at, r.cost_equiv_usd, t.title FROM runs r LEFT JOIN threads t ON t.id = r.thread_id WHERE r.started_at >= ? ORDER BY r.id DESC LIMIT 400`).all(depuis)
        .filter(r => visible(r.project_id) && dansFil(r.thread_id)).map(r => ({ type: 'tour', id: r.id, titre: r.title || r.kind, fil: r.thread_id, project_id: r.project_id, ok: !!r.ok, erreur: r.erreur ? String(r.erreur).slice(0, 300) : null, duree_ms: r.duree_ms, fini_le: r.started_at, moteur: r.model || r.provider, cout_eur: arrondiEur(usdVersEur(r.cost_equiv_usd)) }));
      finis.push(...R.prepare(`SELECT * FROM pc_travaux WHERE fini_le >= ? ORDER BY id DESC LIMIT 100`).all(depuis)
        .filter(r => r.titre !== 'explorateur')
        .filter(r => filVisible(r.thread_id) && dansFil(r.thread_id)).map(r => ({ type: 'pc', id: r.id, titre: titreCommande(r.commande, { titre: r.titre }), commande: String(r.commande || '').slice(0, 300), code: r.code, fil: r.thread_id, ok: r.statut === 'fini' ? (r.code ?? 0) === 0 : !['erreur', 'echec', 'refuse'].includes(r.statut), statut: r.statut, duree_ms: r.duree_ms, fini_le: r.fini_le })));
    } catch {}
    finis.sort((a, b) => String(b.fini_le).localeCompare(String(a.fini_le)));

    const attente = (() => { try { return R.prepare(`SELECT COUNT(*) n FROM demandes WHERE statut = 'ouverte'`).get().n; } catch { return 0; } })();
    return {
      a: iso(), machine: plateforme === 'linux' ? 'nas' : plateforme,
      processus_dispo: scan.dispo, agents, taches, processus, pc, travaux,
      finis: finis.slice(0, 60), compte_finis: finis.length, compte_echecs: finis.filter(f => !f.ok).length,
      cout_agents_eur: agents.some(a => a.cout?.session_eur != null) ? arrondiEur(agents.reduce((s, a) => s + (a.cout?.session_eur || 0), 0)) : null,
      attente, portee: D ? (D.projet ? { projet: D.projet } : { fil: [...D.racines][0] }) : null,
      // Un travail = une ligne : les processus et commandes de fond ne comptent pas (ils sont sous leur fil, repliés).
      total: agents.length + taches.length + pc.filter(c => !c.thread_id || !agents.some(a => a.id === c.thread_id)).length + travaux.length,
      orphelins: processus.filter(p => p.origine === 'orphelin').length,
    };
  }

  /** Arrête un processus et tout ce qu'il a lancé : SIGTERM, puis SIGKILL 3 s plus tard pour ce qui résiste. */
  async function arreterProcessus(pid, { attente = 3000, visible = () => true } = {}) {
    const filVisible = filVisibleDe(visible);
    pid = Number(pid);
    if (plateforme !== 'linux') throw new Error('arrêt de processus disponible seulement sur la machine Linux de Jacquard');
    const scan = scanner();
    const p = scan.parPid?.get(pid);
    if (!p) throw new Error('ce processus est déjà arrêté');
    const visibles = processusVisibles(scan, { travaille: id => !!runner.running?.has?.(id) });
    const cible = visibles.find(x => x.pid === pid);
    // Seuls les processus montrés dans le panneau peuvent être arrêtés : jamais Jacquard, son init, ni la session d'un agent.
    if (!cible) throw new Error('ce processus n’est pas un processus lancé par un agent : arrêt refusé');
    if (cible.origine === 'inconnue') throw new Error('ce processus n’a pas été lancé par un agent : arrêt refusé (fais-le toi-même si besoin)');
    if (!filVisible(cible.fil)) throw new Error('processus introuvable');
    const arbre = descendants(scan, pid).filter(x => x !== scan.soi && !scan.ancetres.has(x));
    for (const x of arbre.reverse()) { try { tuer(x, 'SIGTERM'); } catch {} }
    await new Promise(ok => setTimeout(ok, attente));
    const reste = scanner();
    const survivants = arbre.filter(x => reste.parPid?.has(x));
    for (const x of survivants) { try { tuer(x, 'SIGKILL'); } catch {} }
    runner.emit?.({ type: 'en_cours' });
    return { ok: true, pid, commande: cible.commande, ports: cible.ports.map(x => x.port), fil: cible.fil, arretes: arbre.length, forces: survivants.length };
  }

  /** Arrête une commande PC lancée par un agent (même mécanisme que le bouton : l'appli du PC voit arret = 1). */
  function arreterPC(id, { visible = () => true } = {}) {
    const filVisible = filVisibleDe(visible);
    const r = R.prepare(`SELECT * FROM pc_travaux WHERE id = ?`).get(Number(id));
    if (!r || !filVisible(r.thread_id)) throw new Error('commande introuvable');
    if (['pret', 'analyse', 'analyse_en_cours'].includes(r.statut)) R.prepare(`UPDATE pc_travaux SET statut = 'annule', fini_le = ? WHERE id = ?`).run(iso(), r.id);
    else if (r.statut === 'en_cours') R.prepare(`UPDATE pc_travaux SET arret = 1 WHERE id = ?`).run(r.id);
    else throw new Error('elle ne tourne pas');
    runner.emit?.({ type: 'en_cours' });
    return { ok: true, id: r.id, statut: r.statut };
  }

  /** Arrête un travail d'exécuteur (bac à sable, local). */
  function arreterTravail(id, { visible = () => true } = {}) {
    const w = (executeurs?.enCours?.() || []).find(x => x.id === id);
    if (!w || !filVisibleDe(visible)(w.fil)) throw new Error('travail introuvable');
    if (!executeurs.arreter(id)) throw new Error('il ne tourne plus');
    runner.emit?.({ type: 'en_cours' });
    return { ok: true, id };
  }

  return { instantane, arreterProcessus, arreterPC, arreterTravail };
}
