// Workflows rejouables (comme /run-workflow d'Antigravity) : un fichier YAML dans le dossier du projet,
// .agents/workflows/<nom>.yaml, décrit des étapes (chacune devient un fil). L’utilisateur le valide UNE fois (empreinte du
// fichier) ; ensuite « lancer le workflow X » le rejoue tel quel. Un fichier modifié (par un agent ou par lui) n'est
// plus validé : il faut le revalider. Chaque exécution est gardée (historique, état de chaque étape, fils).
//
// Format :
//   nom: revue-hebdo                 # facultatif (défaut : nom du fichier)
//   description: Revue du lundi
//   etapes:
//     - id: lire                     # facultatif (défaut : e1, e2…)
//       titre: Lire les notes
//       consigne: Résume les notes de la semaine dans resume.md
//       type: recherche              # rôle (chat, recherche, redaction, code, simple, long_document)
//       projet: sous-projet-id       # facultatif : le projet du workflow ou un de ses sous-projets
//     - titre: Rapport
//       consigne: À partir du résumé, écris rapport.md
//       apres: [lire]                # attend la fin de ces étapes (sinon : en parallèle)
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';

const ROLES = ['chat', 'recherche', 'redaction', 'code', 'simple', 'long_document'];
const NOM = /^[\w][\w.-]{0,60}$/;

export function lireWorkflow(texte, nomFichier = 'workflow') {
  let y;
  try { y = YAML.parse(texte); } catch (e) { throw new Error(`YAML illisible : ${e.message}`); }
  if (!y || typeof y !== 'object') throw new Error('fichier vide');
  const etapes = Array.isArray(y.etapes) ? y.etapes : Array.isArray(y.steps) ? y.steps : null;
  if (!etapes?.length) throw new Error('aucune étape (clé « etapes »)');
  if (etapes.length > 20) throw new Error('20 étapes au plus');
  const ids = new Set();
  const out = etapes.map((e, i) => {
    if (!e || typeof e !== 'object') throw new Error(`étape ${i + 1} : illisible`);
    const id = String(e.id || `e${i + 1}`);
    if (!NOM.test(id) || ids.has(id)) throw new Error(`étape ${i + 1} : id « ${id} » invalide ou en double`);
    ids.add(id);
    const consigne = String(e.consigne || e.prompt || '').trim();
    if (!consigne) throw new Error(`étape « ${id} » : consigne vide`);
    const type = String(e.type || 'chat');
    if (!ROLES.includes(type)) throw new Error(`étape « ${id} » : type « ${type} » inconnu (${ROLES.join(', ')})`);
    const apres = [].concat(e.apres || e.after || []).map(String);
    return { id, titre: String(e.titre || e.title || consigne).replace(/\s+/g, ' ').slice(0, 60), consigne, type, projet: e.projet ? String(e.projet) : null, modele: e.modele ? String(e.modele) : null, apres };
  });
  for (const e of out) for (const a of e.apres) if (!ids.has(a)) throw new Error(`étape « ${e.id} » : « apres: ${a} » ne correspond à aucune étape`);
  // Pas de cycle (sinon des étapes n'auraient jamais lieu).
  const vu = new Set(), pile = new Set(), parId = Object.fromEntries(out.map(e => [e.id, e]));
  const dfs = id => { if (pile.has(id)) throw new Error(`cycle dans « apres » autour de « ${id} »`); if (vu.has(id)) return; pile.add(id); parId[id].apres.forEach(dfs); pile.delete(id); vu.add(id); };
  out.forEach(e => dfs(e.id));
  return { nom: String(y.nom || y.name || nomFichier), description: String(y.description || ''), etapes: out };
}

export function createWorkflows({ db, contexte, orchestration, runner, notifier = () => {}, ouvrirDemande = () => {} }) {
  const R = db.raw;
  R.exec(`CREATE TABLE IF NOT EXISTS workflows_valides (project_id TEXT NOT NULL, nom TEXT NOT NULL, empreinte TEXT NOT NULL, valide_par TEXT, valide_le TEXT NOT NULL, PRIMARY KEY (project_id, nom));
    CREATE TABLE IF NOT EXISTS workflow_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, nom TEXT NOT NULL, empreinte TEXT NOT NULL, statut TEXT NOT NULL DEFAULT 'en_cours',
      lance_par TEXT, parent_thread_id TEXT, message_id INTEGER, etapes TEXT NOT NULL, debut TEXT NOT NULL, fin TEXT);`);
  // Au démarrage : une exécution « en cours » n'a plus personne pour enchaîner ses étapes → « interrompue » (visible).
  R.prepare(`UPDATE workflow_runs SET statut = 'interrompu', fin = ? WHERE statut = 'en_cours'`).run(new Date().toISOString());

  const dossier = pid => join(contexte.projectDir(pid), '.agents', 'workflows');
  const empreinte = t => createHash('sha256').update(t).digest('hex').slice(0, 16);
  function lister(pid) {
    const d = dossier(pid);
    const fichiers = existsSync(d) ? readdirSync(d).filter(f => /\.ya?ml$/i.test(f)) : [];
    return fichiers.map(f => {
      const nom = f.replace(/\.ya?ml$/i, '');
      const texte = readFileSync(join(d, f), 'utf8');
      const e = empreinte(texte);
      const v = R.prepare(`SELECT * FROM workflows_valides WHERE project_id = ? AND nom = ?`).get(pid, nom);
      let def = null, erreur = null;
      try { def = lireWorkflow(texte, nom); } catch (x) { erreur = x.message; }
      return { nom, fichier: `.agents/workflows/${f}`, texte, empreinte: e, valide: !!v && v.empreinte === e && !erreur, modifie_depuis_validation: !!v && v.empreinte !== e, valide_le: v?.valide_le || null, erreur, description: def?.description || '', etapes: def?.etapes || [] };
    });
  }
  const trouver = (pid, nom) => lister(pid).find(w => w.nom === nom);
  function historique(pid, limit = 30) {
    return R.prepare(`SELECT * FROM workflow_runs WHERE project_id = ? ORDER BY id DESC LIMIT ?`).all(pid, limit).map(r => ({ ...r, etapes: JSON.parse(r.etapes) }));
  }
  function valider(pid, nom, emp, par = 'proprio') {
    const w = trouver(pid, nom);
    if (!w) throw new Error('workflow introuvable');
    if (w.erreur) throw new Error(`workflow invalide : ${w.erreur}`);
    if (emp && emp !== w.empreinte) throw new Error('le fichier a changé depuis que tu l’as ouvert : relis-le avant de valider');
    R.prepare(`INSERT INTO workflows_valides(project_id, nom, empreinte, valide_par, valide_le) VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id, nom) DO UPDATE SET empreinte = excluded.empreinte, valide_par = excluded.valide_par, valide_le = excluded.valide_le`)
      .run(pid, nom, w.empreinte, par, new Date().toISOString());
    return trouver(pid, nom);
  }

  const majRun = (id, f) => {
    const r = R.prepare(`SELECT * FROM workflow_runs WHERE id = ?`).get(id);
    const etapes = JSON.parse(r.etapes);
    f(etapes, r);
    R.prepare(`UPDATE workflow_runs SET etapes = ? WHERE id = ?`).run(JSON.stringify(etapes), id);
    return { ...r, etapes };
  };
  function avancer(runId) {
    const r = R.prepare(`SELECT * FROM workflow_runs WHERE id = ?`).get(runId);
    if (!r || r.statut !== 'en_cours') return;
    const etapes = JSON.parse(r.etapes);
    const parId = Object.fromEntries(etapes.map(e => [e.id, e]));
    for (const e of etapes) {
      if (e.etat !== 'attente') continue;
      if (e.apres.some(a => ['echec', 'saute'].includes(parId[a].etat))) { e.etat = 'saute'; continue; }
      if (!e.apres.every(a => parId[a].etat === 'fini')) continue;
      const avant = e.apres.map(a => `### Résultat de l’étape « ${parId[a].titre} »\n${String(parId[a].resultat || '').slice(0, 3000)}`).join('\n\n');
      const cible = db.getProject(e.projet || r.project_id);
      try {
        const x = orchestration.lancer({ from: r.project_id, th: r.parent_thread_id, cible, titre: `${r.nom} · ${e.titre}`, role: e.type, sel: e.modele || 'auto', author: 'jacquard',
          consigne: `Étape « ${e.titre} » du workflow « ${r.nom} » (exécution #${r.id}).\n\n${e.consigne}${avant ? `\n\n${avant}` : ''}\n\nRends un compte rendu court du résultat.`,
          workflow_run: r.id, etape: e.id, parent_message_id: r.message_id || null });
        e.etat = x.en_file ? 'file' : 'en_cours'; e.fil = x.fil;
      } catch (err) { e.etat = 'echec'; e.resultat = err.message; }
    }
    R.prepare(`UPDATE workflow_runs SET etapes = ? WHERE id = ?`).run(JSON.stringify(etapes), runId);
    terminerSiFini(runId);
  }
  function terminerSiFini(runId) {
    const r = R.prepare(`SELECT * FROM workflow_runs WHERE id = ?`).get(runId);
    const etapes = JSON.parse(r.etapes);
    if (r.statut !== 'en_cours' || etapes.some(e => ['attente', 'file', 'en_cours'].includes(e.etat))) return;
    const statut = etapes.every(e => e.etat === 'fini') ? 'fini' : 'echec';
    R.prepare(`UPDATE workflow_runs SET statut = ?, fin = ? WHERE id = ?`).run(statut, new Date().toISOString(), runId);
    const bilan = etapes.map(e => `- ${e.etat === 'fini' ? '✓' : e.etat === 'saute' ? '↷' : '✗'} ${e.titre}${e.fil ? ` (fil ${e.fil})` : ''}${e.etat !== 'fini' && e.resultat ? ` : ${String(e.resultat).slice(0, 200)}` : ''}`).join('\n');
    runner.logActivity({ project_id: r.project_id, thread_id: r.parent_thread_id, agent: 'jacquard', texte: `Workflow « ${r.nom} » #${r.id} : ${statut === 'fini' ? 'terminé' : 'terminé avec des échecs'}`, niveau: statut === 'fini' ? 'info' : 'alerte' });
    if (r.parent_thread_id) notifier(r.parent_thread_id, `${statut === 'fini' ? '✓' : '⚠️'} Workflow « ${r.nom} » (exécution #${r.id}) ${statut === 'fini' ? 'terminé' : 'terminé avec des échecs'} :\n${bilan}\n\nRésume pour l’utilisateur en quelques lignes.`);
    runner.emit({ type: 'workflow', project_id: r.project_id, run: r.id, statut });
  }
  orchestration.onFin(({ thread, ok, texte, row }) => {
    if (!row?.workflow_run) return;
    const echec = !ok || orchestration.etat(thread.id) === 'echec' || orchestration.etat(thread.id) === 'arrete';
    majRun(row.workflow_run, etapes => { const e = etapes.find(x => x.id === row.etape); if (e) { e.etat = echec ? 'echec' : 'fini'; e.resultat = String(texte).slice(0, 4000); } });
    avancer(row.workflow_run);
    runner.emit({ type: 'workflow', project_id: thread.project_id, run: row.workflow_run });
  });

  /**
   * Rejoue un workflow VALIDÉ. th = fil qui le lance (les étapes s'affichent sous son message) ; s'il est lancé depuis
   * l'interface, un message « ▶ Workflow… » est écrit dans le Pilote du projet et les fils s'affichent dessous.
   */
  function lancer(pid, nom, { th = null, par = 'proprio' } = {}) {
    const w = trouver(pid, nom);
    if (!w) throw Object.assign(new Error(`workflow « ${nom} » introuvable dans .agents/workflows du projet`), { status: 404 });
    if (w.erreur) throw Object.assign(new Error(`workflow « ${nom} » invalide : ${w.erreur}`), { status: 400 });
    if (!w.valide) {
      ouvrirDemande(`workflow:${pid}:${nom}:${w.empreinte}`, { type: 'workflow', project_id: pid, thread_id: th, priorite: 'normale', titre: `Valider le workflow « ${nom} » (${w.etapes.length} étapes)${w.modifie_depuis_validation ? ' — modifié depuis ta dernière validation' : ''}`, detail: { project_id: pid, nom, empreinte: w.empreinte } });
      throw Object.assign(new Error(`le workflow « ${nom} » n'est pas validé par l’utilisateur${w.modifie_depuis_validation ? ' (le fichier a changé depuis sa validation)' : ''} : je lui ai demandé de le valider (file « En attente de toi »). Ne le contourne pas en lançant les étapes à la main.`), { status: 403 });
    }
    let message_id = null, parent = th;
    if (!th) {
      const coord = db.coordinatorThread(pid);
      const m = db.addMessage({ thread_id: coord.id, role: 'assistant', author: 'jacquard', content: `▶ Workflow « ${nom} » lancé${par ? ` par ${par}` : ''} : ${w.etapes.length} étape(s).${w.description ? `\n\n${w.description}` : ''}`, meta: { workflow: { nom } } });
      runner.emit({ type: 'message', thread_id: coord.id, project_id: pid, message: m });
      parent = coord.id; message_id = m.id;
    }
    const etapes = w.etapes.map(e => ({ ...e, etat: 'attente', fil: null, resultat: null }));
    const r = R.prepare(`INSERT INTO workflow_runs(project_id, nom, empreinte, statut, lance_par, parent_thread_id, message_id, etapes, debut) VALUES (?, ?, ?, 'en_cours', ?, ?, ?, ?, ?)`)
      .run(pid, nom, w.empreinte, par, parent, message_id, JSON.stringify(etapes), new Date().toISOString());
    const id = Number(r.lastInsertRowid);
    runner.logActivity({ project_id: pid, thread_id: parent, agent: 'jacquard', texte: `Workflow « ${nom} » lancé (exécution #${id})` });
    avancer(id);
    runner.emit({ type: 'workflow', project_id: pid, run: id });
    return { execution: id, nom, etapes: JSON.parse(R.prepare(`SELECT etapes FROM workflow_runs WHERE id = ?`).get(id).etapes).map(e => ({ id: e.id, titre: e.titre, etat: e.etat, fil: e.fil })) };
  }
  return { lister, trouver, valider, lancer, historique, lireWorkflow };
}
