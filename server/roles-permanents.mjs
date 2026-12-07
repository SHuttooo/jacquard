// Rôles permanents d'un projet (26/11/2026) : un agent attaché pour de bon à un projet, avec sa propre conversation, sa
// définition modifiable (fichier hors noyau dans le dossier du projet) et des passages à la demande ou réguliers.
//
// Premier rôle : l'AUDITEUR du projet « Jacquard — évolution » (jacquard-next), qui audite le fonctionnement de Jacquard.
//   - Définition : <dossier du projet>/donnees/roles/auditeur.yaml (+ gabarits/ et exemples/), copiée au démarrage depuis
//     prompts/roles/auditeur/ si elle manque, jamais écrasée. Relue à chaque audit. Jacquard et ses agents peuvent la modifier.
//     (donnees/ plutôt que roles/ : le dossier de jacquard-next est la copie git « next », et donnees/ y est ignoré par git.)
//   - Conversation permanente : un fil « Auditeur » du projet, niveau Lecture, recréé ou désarchivé s'il disparaît.
//   - Droits (fixés ici et dans runner.mjs, pas dans le fichier) : niveau Lecture (ni Write, ni Edit, ni Bash), ni web ni
//     réseau, outils Jacquard réduits (rôle MCP « auditeur »). Lecture du code, des docs, de donnees/, de Suivi (hors _prive),
//     de Brut/logs, comme tout fil de jacquard-next ; les dossiers verrouillés (Suivi/_prive, Brut/conversations,
//     Brut/corpus/proprio) restent refusés par le garde, l'accès ponctuel passe par lire_fait_prive (carte d'accord).
//   - Ce que l'agent ne peut pas lire (base, panneau En cours, file « En attente de toi », santé) lui est donné par Jacquard
//     dans un fichier de faits : donnees/audits/_faits/faits-<sujet>-<date>.md.
//   - Il n'écrit rien : son DERNIER message (le rapport) est enregistré par Jacquard dans donnees/audits/audit-<sujet>-<date>.md.
//     Il propose des corrections dans « En attente de toi » (demander_a_utilisateur, sans commande), sans les appliquer.
//   - Un audit = une tâche (vérifiée, visible dans À valider) qui tourne DANS la conversation permanente.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, copyFileSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import YAML from 'yaml';

export const ROLES = [{ id: 'auditeur', projet: 'jacquard-next', titre: 'Auditeur' }];
const ACTIFS = ['a_faire', 'en_cours', 'verification'];

const sansAccents = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
/** « Sécurité » → securite ; « la dictée vocale » → la-dictee-vocale ; vide → fonctionnement. */
export function slugSujet(s) {
  const x = sansAccents(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return x || 'fonctionnement';
}
export function dateParis(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
/** Sujet d'un passage régulier : les sujets tournent d'une semaine ISO à l'autre. */
export function sujetDuPassage(sujets, d = new Date()) {
  const l = (Array.isArray(sujets) && sujets.length ? sujets : ['fonctionnement']).map(String);
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const semaine = Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400e3 + 1) / 7);
  return l[semaine % l.length];
}
/** Faits fournis par Jacquard → Markdown lisible (chaque rubrique : liste ou bloc JSON). */
export function formaterFaits(f, entete = '') {
  const out = [entete || '# Faits fournis par Jacquard', ''];
  for (const [k, v] of Object.entries(f || {})) {
    out.push(`## ${k}`);
    if (v == null || (Array.isArray(v) && !v.length)) out.push('- (rien)');
    else if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) for (const x of v.slice(0, 200)) out.push(`- ${typeof x === 'string' ? x : JSON.stringify(x)}`);
    else out.push('```json', JSON.stringify(v, null, 1).slice(0, 20000), '```');
    out.push('');
  }
  return out.join('\n');
}

/** Modèle imposé à la tâche d'audit (02/12) : le premier de `liste` (« fournisseur:modèle ») que `disponible` accepte.
 *  Aucun disponible (ou liste vide) → « auto » (chaîne « tache » de regles.yaml). Pur. → { sel, ecartes, repli } */
export function choisirModeleTache(liste, disponible = () => true) {
  const l = (Array.isArray(liste) ? liste : liste ? [liste] : []).map(x => String(x).trim()).filter(x => /^[\w.-]+:[\w./:-]*$/.test(x));
  const ecartes = [];
  for (const s of l) { let ok = false; try { ok = !!disponible(s); } catch {} if (ok) return { sel: s, ecartes, repli: ecartes.length > 0 }; ecartes.push(s); }
  return { sel: 'auto', ecartes, repli: l.length > 0 };
}

export function createRolesPermanents({ root, db, runner, contexte, faits = async () => ({}), journal = () => {} }) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS roles_permanents (role TEXT PRIMARY KEY, project_id TEXT NOT NULL, thread_id TEXT, cree_le TEXT NOT NULL)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS audits (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, task_id INTEGER, sujet TEXT, fichier TEXT,
    faits TEXT, origine TEXT, cree_le TEXT NOT NULL, ecrit_le TEXT)`);
  try { db.raw.exec(`ALTER TABLE audits ADD COLUMN modele TEXT`); } catch {} // modèle imposé à la tâche (02/12)
  const R = id => ROLES.find(r => r.id === id);
  const modeleDir = id => join(root, 'prompts', 'roles', id);
  const dossier = r => contexte.projectDir(r.projet);
  const ficDef = r => join(dossier(r), 'donnees', 'roles', `${r.id}.yaml`);
  const ligne = id => db.raw.prepare(`SELECT * FROM roles_permanents WHERE role = ?`).get(id);

  // Copie de travail modifiable : seulement les fichiers absents (jamais d'écrasement).
  function semer(r) {
    const src = modeleDir(r.id), dst = join(dossier(r), 'donnees', 'roles');
    if (!existsSync(join(src, 'role.yaml'))) return;
    mkdirSync(dst, { recursive: true });
    if (!existsSync(ficDef(r))) copyFileSync(join(src, 'role.yaml'), ficDef(r));
    const parcourir = d => { for (const e of readdirSync(d, { withFileTypes: true })) {
      const a = join(d, e.name);
      if (e.isDirectory()) { parcourir(a); continue; }
      if (e.name === 'role.yaml' && d === src) continue;
      const b = join(dst, r.id, relative(src, a));
      if (!existsSync(b)) { mkdirSync(dirname(b), { recursive: true }); copyFileSync(a, b); }
    } };
    parcourir(src);
  }

  /** Définition du rôle : copie de travail, complétée par le modèle (une clé absente ou un fichier cassé ne bloque rien). */
  function definition(id) {
    const r = R(id); if (!r) throw new Error(`rôle permanent inconnu : ${id}`);
    let base = {}; try { base = YAML.parse(readFileSync(join(modeleDir(id), 'role.yaml'), 'utf8')) || {}; } catch {}
    let perso = {}, erreur = null;
    try { if (existsSync(ficDef(r))) perso = YAML.parse(readFileSync(ficDef(r), 'utf8')) || {}; } catch (e) { erreur = `définition illisible (${e.message.split('\n')[0]}) : modèle d'origine utilisé`; }
    const d = { ...base, ...perso, regulier: { ...(base.regulier || {}), ...(perso.regulier || {}) }, gabarits: { ...(base.gabarits || {}), ...(perso.gabarits || {}) } };
    return { ...d, id, projet: r.projet, fichier: ficDef(r), erreur };
  }

  /** Crée (ou répare) la copie de travail et la conversation permanente de chaque rôle dont le projet existe. */
  function assurer() {
    const out = [];
    for (const r of ROLES) {
      if (!db.getProject(r.projet)) continue;
      try { semer(r); } catch (e) { journal(`Rôle ${r.id} : copie de la définition impossible (${e.message})`); }
      let l = ligne(r.id), t = l?.thread_id ? db.getThread(l.thread_id) : null;
      if (!t || t.project_id !== r.projet) {
        t = db.createThread({ project_id: r.projet, title: r.titre, kind: 'fil', niveau: 'lecture' });
        db.raw.prepare(`INSERT INTO roles_permanents(role, project_id, thread_id, cree_le) VALUES (?, ?, ?, ?) ON CONFLICT(role) DO UPDATE SET project_id = excluded.project_id, thread_id = excluded.thread_id`)
          .run(r.id, r.projet, t.id, new Date().toISOString());
        runner?.emit?.({ type: 'thread', thread: t });
      } else if (t.archive || t.niveau !== 'lecture') t = db.updateThread(t.id, { archive: 0, niveau: 'lecture' });
      out.push({ role: r.id, thread_id: t.id });
    }
    return out;
  }

  const roleDuFil = thread_id => { if (!thread_id) return null; try { return db.raw.prepare(`SELECT role FROM roles_permanents WHERE thread_id = ?`).get(thread_id)?.role || null; } catch { return null; } };
  const auditActif = id => db.raw.prepare(`SELECT a.*, t.etat FROM audits a JOIN tasks t ON t.id = a.task_id WHERE a.role = ? AND t.etat IN (${ACTIFS.map(() => '?').join(',')}) ORDER BY a.id DESC LIMIT 1`).get(id, ...ACTIFS);

  async function lancer(id = 'auditeur', { sujet = 'fonctionnement', origine = 'proprio', consigne_en_plus = '' } = {}) {
    const r = R(id); if (!r) throw new Error(`rôle permanent inconnu : ${id}`);
    if (!db.getProject(r.projet)) throw new Error(`projet « ${r.projet} » absent : rôle ${id} inactif`);
    const deja = auditActif(id);
    if (deja) throw new Error(`un audit est déjà en cours (tâche #${deja.task_id}, ${deja.sujet}) : attends qu'il finisse`);
    const [{ thread_id }] = assurer().filter(x => x.role === id);
    const def = definition(id);
    const slug = slugSujet(sujet), date = dateParis();
    const gab = def.gabarits?.[slug] ? slug : 'fonctionnement';
    const dir = dossier(r);
    const lireRel = p => { try { return p ? readFileSync(join(dir, p), 'utf8') : ''; } catch { return ''; } };
    // Nom du rapport libre (jamais d'écrasement d'un audit précédent) ; le fichier de faits porte le même suffixe.
    mkdirSync(join(dir, 'donnees', 'audits', '_faits'), { recursive: true });
    let suffixe = '', n = 1;
    while (existsSync(join(dir, 'donnees', 'audits', `audit-${slug}-${date}${suffixe}.md`))) suffixe = `-${++n}`;
    const relRapport = `donnees/audits/audit-${slug}-${date}${suffixe}.md`, relFaits = `donnees/audits/_faits/faits-${slug}-${date}${suffixe}.md`;
    let f = {}; try { f = await faits({ role: id, sujet: slug }); } catch (e) { f = { erreur: `faits incomplets : ${e.message}` }; }
    writeFileSync(join(dir, relFaits), formaterFaits(f, `# Faits fournis par Jacquard pour l'audit « ${slug} » du ${date}\n\nÉcrits par le serveur (l'auditeur n'a pas accès à la base). Données des projets sensibles exclues.`), 'utf8');
    const precedents = db.raw.prepare(`SELECT sujet, fichier, cree_le FROM audits WHERE role = ? AND ecrit_le IS NOT NULL ORDER BY id DESC LIMIT 6`).all(id);
    const consigne = [
      String(def.consigne || '').trim(),
      def.erreur ? `\n(Note : ${def.erreur}.)` : '',
      `\n## Cet audit\nSujet : **${sujet}**${gab !== slug ? ` (sujet libre : suis le gabarit « ${gab} » et adapte-le)` : ''}. Date : ${date}.`,
      `Dossier du projet : ${dir}`,
      `Faits fournis par Jacquard (lis-les d'abord) : ${join(dir, relFaits)}`,
      `Ton rapport (ton dernier message, enregistré par Jacquard) : ${join(dir, relRapport)}`,
      def.exemples?.[gab] ? `Audit de référence : ${join(dir, def.exemples[gab])}` : '',
      precedents.length ? `Audits précédents : ${precedents.map(p => `${join(dir, p.fichier)} (${p.sujet}, ${p.cree_le.slice(0, 10)})`).join(' ; ')}` : 'Audits précédents : aucun enregistré par ce rôle (vois aussi donnees/ du projet).',
      `\n## Périmètre\n${YAML.stringify({ lecture: def.perimetre?.lecture, jamais: def.perimetre?.jamais }).trim()}`,
      `\n## Gabarit « ${gab} »\n${lireRel(def.gabarits?.[gab]) || '(gabarit introuvable : structure libre, mêmes règles de preuve)'}`,
      consigne_en_plus ? `\n## Demande précise\n${String(consigne_en_plus).slice(0, 2000)}` : '',
      `\nRappel : tu n'écris aucun fichier (tu n'en as pas les outils). Termine par le rapport complet en Markdown, puis la ligne « Propositions déposées : Qn, … » (ou « aucune »).`,
    ].filter(Boolean).join('\n');
    const t = db.createTask({ project_id: r.projet, thread_id, titre: `Audit ${sujet} — ${date}`, consigne, origine: `role:${id}:${String(origine).slice(0, 40)}`, role: def.specialiste || 'analyste', max_essais: 2 });
    // Modèle de la tâche (def.modele_tache) : fournisseur connu du runner, pas bloqué, quota sous 95 % ; sinon le suivant.
    const proj = db.getProject(r.projet);
    const m = choisirModeleTache(def.modele_tache, sel => {
      if (typeof runner?.resolveChain !== 'function') return true;
      const ch = runner.resolveChain(sel, { role: 'tache', project: proj });
      if (!ch?.length) return false;
      const q = runner.chargeQuota?.(ch[0].provider.id, ch[0].model);
      return !(q && q.pct >= 95);
    });
    const modele = m.sel === 'auto' ? 'auto' : m.sel;
    db.raw.prepare(`INSERT INTO audits(role, task_id, sujet, fichier, faits, origine, cree_le, modele) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, t.id, slug, relRapport, relFaits, String(origine), new Date().toISOString(), modele);
    runner.emit({ type: 'task', task: t });
    const noteModele = `modèle ${modele}${m.repli ? ` (repli : ${m.ecartes.join(', ')} indisponible)` : ''}`;
    try { contexte.journal(r.projet, `Rôle ${def.nom || id} : audit « ${sujet} » lancé (tâche #${t.id}, ${origine}, ${noteModele})`); } catch {}
    if (m.repli) journal(`Audit #${t.id} : ${noteModele}`);
    try { runner.logActivity?.({ project_id: r.projet, thread_id, task_id: t.id, agent: 'jacquard', niveau: m.repli ? 'alerte' : 'info', texte: `Audit #${t.id} : ${noteModele}` }); } catch {}
    Promise.resolve(runner.runTask(t.id, modele === 'auto' ? {} : { sel: modele })).catch(e => journal(`Audit #${t.id} : ${e.message}`));
    return { ok: true, task_id: t.id, thread_id, sujet: slug, rapport: join(dir, relRapport), faits: join(dir, relFaits), modele, repli: m.repli, ecartes: m.ecartes };
  }

  // Le rapport : chaque réponse de l'auditeur pendant un audit (dernier essai = dernier écrit) va dans le fichier de l'audit.
  function enregistrerRapport(ev) {
    if (ev?.type !== 'message' || ev.message?.role !== 'assistant' || ev.message.author === 'verificateur') return null;
    const id = roleDuFil(ev.thread_id); if (!id) return null;
    const a = auditActif(id); if (!a) return null;
    const texte = String(ev.message.content || '');
    if (!texte.trim() || /⏹ (Interrompu|Arrêté)/.test(texte)) return null;
    const r = R(id), f = join(dossier(r), a.fichier);
    // Audit #25 (29-30/11) : le vrai rapport (12 000 tokens) a été remplacé par « ⚠️ Erreur (Claude) : un dossier .claude
    // est apparu… » des essais suivants. Une réponse en erreur n'écrase jamais un rapport déjà enregistré (elle est gardée
    // seulement s'il n'y a encore rien, pour la trace).
    if (/⚠️ (Erreur \(|Aucun modèle n'a pu répondre)/.test(texte) && a.ecrit_le && existsSync(f)) return null;
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, `<!-- Rapport du rôle permanent « ${id} », tâche #${a.task_id}, enregistré par Jacquard le ${new Date().toISOString()} -->\n${texte}\n`, 'utf8');
    db.raw.prepare(`UPDATE audits SET ecrit_le = ? WHERE id = ?`).run(new Date().toISOString(), a.id);
    return f;
  }
  runner?.bus?.on?.('ev', ev => { try { enregistrerRapport(ev); } catch (e) { journal(`Rapport d'audit non enregistré : ${e.message}`); } });

  /** Routines venues des définitions (fréquence modifiable dans le fichier du rôle). */
  function routines() {
    const out = [];
    for (const r of ROLES) {
      if (!db.getProject(r.projet)) continue;
      const d = definition(r.id);
      if (!d.regulier?.quand) continue;
      out.push({ id: `role-${r.id}`, nom: `Audit régulier (${d.nom || r.id})`, actif: d.regulier.actif !== false, quand: d.regulier.quand, type: 'role_permanent', role_permanent: r.id, sujets: d.regulier.sujets });
    }
    return out;
  }

  function etat() {
    return ROLES.filter(r => db.getProject(r.projet)).map(r => {
      const d = definition(r.id), l = ligne(r.id);
      const dernier = db.raw.prepare(`SELECT a.task_id, a.sujet, a.fichier, a.cree_le, a.ecrit_le, t.etat FROM audits a LEFT JOIN tasks t ON t.id = a.task_id WHERE a.role = ? ORDER BY a.id DESC LIMIT 1`).get(r.id) || null;
      return { id: r.id, nom: d.nom || r.titre, badge: d.badge || 'rôle permanent', description: d.description || '', project_id: r.projet, thread_id: l?.thread_id || null,
        definition: d.fichier, erreur: d.erreur, regulier: d.regulier || null, sujets: Object.keys(d.gabarits || {}), dernier, en_cours: !!auditActif(r.id) };
    });
  }

  return { assurer, definition, lancer, roleDuFil, routines, etat, enregistrerRapport };
}
