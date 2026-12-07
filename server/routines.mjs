// Routines planifiées : Jacquard lance des tâches à heure fixe (veille hebdo, résumé du soir…).
// Une seule boucle légère (vérification chaque minute), aucune relance en rafale.
import { readFileSync, existsSync, readdirSync, statSync, mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
import { join, relative, dirname, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { spawn } from 'node:child_process';
import YAML from 'yaml';
import { lireHistorique, tendance, texteTendance } from './banc-classes.mjs';
import { elaguerCorbeilleGarde } from './corbeille.mjs';
import { backoffRoutine } from './gaspillage.mjs'; // routine en échec deux fois de suite avec la même erreur (06/12)
import { createPreuvesRoutines } from './preuves-routines.mjs'; // preuves des routines suivi / extraire-faits (03/12)

const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

function parisNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(new Date()).map(x => [x.type, x.value]));
  return { jour: p.weekday, date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}`, heure: p.hour, jourMois: Number(p.day) };
}

// Clé d'un passage (table routine_runs) selon la fréquence : le jour (« tous les jours HH:MM », « lundi HH:MM »),
// l'heure (« toutes les heures » ou « toutes les heures :MM ») ou le mois (« le 1 HH:MM », un jour du mois).
// null = pas encore l'heure.
export function cleRoutine(quand, now) {
  const q = String(quand || '').toLowerCase().trim();
  let m = q.match(/^toutes les heures(?:\s*(?:à\s*)?:?(\d{2}))?$/);
  if (m) return now.hm.slice(3) >= (m[1] || '00') ? `${now.date}T${now.heure}` : null;
  m = q.match(/^le\s+(\d{1,2})(?:er)?(?:\s+du\s+mois)?\s+(\d{1,2}):(\d{2})$/);
  if (m) { const hm = `${m[2].padStart(2, '0')}:${m[3]}`; return now.jourMois > Number(m[1]) || (now.jourMois === Number(m[1]) && now.hm >= hm) ? now.date.slice(0, 7) : null; }
  m = q.match(/^(tous les jours|[a-zé]+)\s+(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  if (m[1] !== 'tous les jours' && m[1] !== now.jour) return null;
  return now.hm >= `${m[2].padStart(2, '0')}:${m[3]}` ? now.date : null;
}

// Retard (minutes) d'un passage lancé maintenant par rapport à l'heure prévue de sa période (null si inconnu).
const enMin = hm => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
export function retardMinutes(quand, now) {
  const q = String(quand || '').toLowerCase().trim();
  let m = q.match(/^toutes les heures(?:\s*(?:à\s*)?:?(\d{2}))?$/);
  if (m) return Number(now.hm.slice(3)) - Number(m[1] || 0);
  m = q.match(/^le\s+(\d{1,2})(?:er)?(?:\s+du\s+mois)?\s+(\d{1,2}):(\d{2})$/);
  if (m) return (now.jourMois - Number(m[1])) * 1440 + enMin(now.hm) - (Number(m[2]) * 60 + Number(m[3]));
  m = q.match(/^(tous les jours|[a-zé]+)\s+(\d{1,2}):(\d{2})$/);
  if (m) return enMin(now.hm) - (Number(m[2]) * 60 + Number(m[3]));
  return null;
}
const JOURS_SEMAINE = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
// Passages quotidiens ou hebdomadaires sautés entre le dernier passage (date AAAA-MM-JJ) et aujourd'hui (exclus) :
// Jacquard était arrêté. Les routines horaires et mensuelles ne sont pas comptées (rattrapées par le passage suivant).
export function passagesManques(quand, dernierJour, now, max = 60) {
  const m = String(quand || '').toLowerCase().trim().match(/^(tous les jours|[a-zé]+)\s+(\d{1,2}):(\d{2})$/);
  if (!m || !dernierJour || !/^\d{4}-\d{2}-\d{2}$/.test(dernierJour)) return [];
  const out = [];
  for (let d = new Date(`${dernierJour}T12:00:00Z`).getTime() + 86400e3, n = 0; n < max; d += 86400e3, n++) {
    const jour = new Date(d).toISOString().slice(0, 10);
    if (jour >= now.date) break;
    if (m[1] === 'tous les jours' || JOURS_SEMAINE[new Date(d).getUTCDay()] === m[1]) out.push(jour);
  }
  return out;
}
// Routines dont le passage confie le travail à un agent (tâche, rôle permanent) : espacées pour ne pas lancer cinq
// agents dans la même minute (après un redémarrage, toutes les routines en retard partaient ensemble).
const SANS_AGENT = new Set(['capter_conversations', 'sante_archives', 'rappel_exports', 'point_du_matin', 'archiver', 'importer_depot', 'veille_harnais', 'ranger_memoires']);
export const confieeAAgent = r => !SANS_AGENT.has(r.type);

// Copie incrémentale d'un dossier (rien n'est jamais effacé) : un fichier absent ou qui a grandi est recopié ; un fichier
// devenu plus petit (réécrit) garde son ancienne copie à côté (<nom>.<AAAA-MM-JJ>) avant d'être recopié.
export function copieIncrementale(src, dst, jour = new Date().toISOString().slice(0, 10), filtre = null) {
  let copies = 0, vus = 0;
  if (!existsSync(src)) return { copies, vus };
  const parcourir = d => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const a = join(d, e.name);
      if (e.isDirectory()) { parcourir(a); continue; }
      if (!e.isFile() || (filtre && !filtre.test(relative(src, a)))) continue;
      vus++;
      const b = join(dst, relative(src, a));
      const sa = statSync(a);
      let sb = null; try { sb = statSync(b); } catch {}
      if (sb && sb.size === sa.size && sb.mtimeMs >= sa.mtimeMs) continue;
      mkdirSync(dirname(b), { recursive: true });
      if (sb && sa.size < sb.size) { try { copyFileSync(b, `${b}.${jour}`); } catch {} }
      copyFileSync(a, b);
      copies++;
    }
  };
  parcourir(src);
  return { copies, vus };
}

// enPlus : routines venues d'ailleurs que config/routines.yaml (ex. l'audit régulier d'un rôle permanent, dont la fréquence
// est dans la définition du rôle) ; lancerRolePermanent(role, { sujet, origine }) lance leur passage.
export function createRoutines({ root, db, runner, contexte, createProject, journaux = join(root, 'data'), brut = null, suivi = null, notifier = () => {}, actif = () => true, enPlus = () => [], lancerRolePermanent = null, heureParis = parisNow, enTeteMatin = () => [], veilleHarnais = null, rangerMemoires = null, langue = () => 'fr' }) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS routine_runs (routine TEXT NOT NULL, jour TEXT NOT NULL, task_id INTEGER, at TEXT NOT NULL, PRIMARY KEY (routine, jour))`);
  // Statut du passage (29/11) : un échec n'est plus noté comme fait ; retard au lancement (minutes).
  { const cols = db.raw.prepare(`PRAGMA table_info(routine_runs)`).all().map(c => c.name);
    for (const [c, def] of [['statut', 'TEXT'], ['erreur', 'TEXT'], ['retard_min', 'INTEGER']]) if (!cols.includes(c)) db.raw.exec(`ALTER TABLE routine_runs ADD COLUMN ${c} ${def}`); }
  const log = (texte, niveau = 'info') => { try { runner.logActivity?.({ project_id: 'jacquard', agent: 'jacquard', texte, niveau }); } catch {} };
  const file = join(root, 'config', 'routines.yaml');
  const preuves = createPreuvesRoutines({ dataDir: process.env.JACQUARD_TEST_DIR || join(root, 'data') });
  const instantaneSuivi = id => { try { if (suivi) preuves.instantane(id, [join(suivi, 'journal'), join(suivi, '_propositions')]); } catch {} };
  const autres = () => { try { return enPlus() || []; } catch (e) { console.error('routines en plus :', e.message); return []; } };
  const list = () => [...(existsSync(file) ? YAML.parse(readFileSync(file, 'utf8'))?.routines || [] : []), ...autres()];

  function due(r, now) {
    if (r.actif === false || !r.quand) return false;
    const cle = cleRoutine(r.quand, now);
    if (!cle) return false;
    return !db.raw.prepare(`SELECT 1 FROM routine_runs WHERE routine = ? AND jour = ?`).get(r.id, cle);
  }

  // Point du matin : aucun modèle appelé (zéro token). Jacquard écrit dans sa conversation principale ce qui t'attend.
  function pointDuMatin(r, now) {
    const bloquees = db.raw.prepare(`SELECT t.id, t.titre, p.name FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.etat IN ('bloque', 'alerte') AND p.archive = 0`).all();
    const enCours = db.raw.prepare(`SELECT COUNT(*) n FROM tasks WHERE etat IN ('a_faire', 'en_cours', 'verification')`).get().n;
    let envois = []; try { envois = db.raw.prepare(`SELECT destinataires, objet FROM envois WHERE statut = 'en_attente'`).all(); } catch {}
    const hier = new Date(Date.now() - 86400e3).toISOString();
    const faites = db.raw.prepare(`SELECT COUNT(*) n FROM tasks WHERE etat = 'fait' AND updated_at >= ?`).get(hier).n;
    // Routines en retard ou manquées depuis hier (lignes écrites dans l'activité par tick et au démarrage).
    let retards = []; try { retards = db.raw.prepare(`SELECT texte FROM activity WHERE at >= ? AND agent = 'jacquard' AND (texte LIKE 'Routine « %» lancée avec %de retard%' OR texte LIKE 'Routine « %» : % passage(s) manqué(s)%' OR texte LIKE 'Routine « %» en échec%') ORDER BY id`).all(hier).map(x => x.texte); } catch {}
    const en = (() => { try { return langue() === 'en'; } catch { return false; } })();
    const lignes = [
      en ? `☀️ Morning briefing (${now.date})` : `☀️ Point du matin (${now.date})`,
      // En tête : erreurs et refus évitables (server/feedback-erreurs.mjs), avec le résultat du passage de nuit.
      ...((() => { try { return enTeteMatin() || []; } catch { return []; } })()),
      retards.length ? `Routines${en ? ':' : ' :'} ${retards.slice(-8).join(' ; ')}` : '',
      bloquees.length ? `${en ? 'Waiting for your opinion:' : 'Attend ton avis :'} ${bloquees.map(b => `#${b.id} ${b.titre} (${b.name})`).join(' ; ')}` : (en ? 'Nothing is waiting for your opinion.' : 'Rien n’attend ton avis.'),
      envois.length ? `${en ? 'Messages ready to send, waiting for your approval:' : 'Messages prêts à envoyer, en attente de ton accord :'} ${envois.map(e => `${e.destinataires} — ${e.objet || 'sans objet'}`).join(' ; ')}` : '',
      en ? `${faites} task(s) finished since yesterday · ${enCours} in progress.` : `${faites} tâche(s) terminée(s) depuis hier · ${enCours} en cours.`,
      // Banc réel de la nuit : réussite par classe et tendance (etat/banc-nuit/historique.jsonl, écrit par lancer.sh).
      ...((() => { try { return texteTendance(tendance(lireHistorique(join(root, 'data', 'banc-nuit', 'historique.jsonl')))) || []; } catch { return []; } })()),
    ].filter(Boolean);
    const coord = db.coordinatorThread('jacquard');
    const m = db.addMessage({ thread_id: coord.id, role: 'user', author: 'jacquard', content: lignes.join('\n') });
    runner.emit({ type: 'message', thread_id: coord.id, project_id: 'jacquard', message: m });
    marquer(r, now.date);
    return { ok: true, message_id: m.id }; // « Lancer » depuis l'interface : avant, rien n'était rendu → erreur 500
  }
  // Passage noté (sans effacer statut ni retard déjà écrits pour ce passage).
  const marquer = (r, date, task_id = null) => db.raw.prepare(`INSERT INTO routine_runs(routine, jour, task_id, at) VALUES (?, ?, ?, ?)
    ON CONFLICT(routine, jour) DO UPDATE SET task_id = COALESCE(excluded.task_id, routine_runs.task_id), at = excluded.at`).run(r.id, cleRoutine(r.quand, heureParis()) || date, task_id, new Date().toISOString());

  // Archiver (aucun modèle) : recopie dans Brut ce qui n'est pas déjà écrit par Jacquard lui-même. Le journal du serveur
  // (docker logs) est déjà recopié au fil de l'eau dans Brut/logs/jacquard/serveur (journal_serveur).
  function archiver(r, now) {
    // Garde v2 (30/11) : la corbeille du garde (data/versions/_corbeille-garde) est élaguée ici : 14 jours, 2 Go au plus.
    try { const e = elaguerCorbeilleGarde(join(root, "data", "versions", "_corbeille-garde")); if (e.retires) console.log(`routine archiver : corbeille du garde, ${e.retires} copie(s) retirée(s), ${Math.round(e.octets / 1048576)} Mo`); } catch (e) { console.error("corbeille du garde", e.message); }
    if (!brut) throw new Error('« brut » absent de la configuration');
    const a = copieIncrementale(join(homedir(), '.claude', 'projects'), join(brut, 'conversations', 'claude-code', 'nas'), now.date);
    // Instantanés : seulement l'index (qui a modifié quoi, quand) ; les copies .bak restent dans l'état de Jacquard.
    const b = copieIncrementale(join(root, 'data', 'instantanes'), join(brut, 'logs', 'jacquard', 'instantanes'), now.date, /^index\.jsonl$/);
    console.log(`routine archiver : sessions Claude Code ${a.copies}/${a.vus} recopiées, instantanés ${b.copies}/${b.vus}`);
    marquer(r, now.date);
  }

  // Suivi : liste les lignes nouvelles de Brut depuis le dernier passage (curseur dans data/suivi-curseur.json) et confie
  // à un agent l'ajout de faits courts et sourcés au journal de Suivi. Rien de nouveau = aucun modèle appelé.
  function nouveautesBrut(now) {
    const fCurseur = join(root, 'data', 'suivi-curseur.json');
    let curseur = {}; try { curseur = JSON.parse(readFileSync(fCurseur, 'utf8')); } catch {}
    // Fils normalisés seulement (pas les copies brutes ni les copies d'export), et pas les conversations sans l’utilisateur :
    // sessions lancées par Jacquard, bancs d'essai, sous-agents, doublons (le 26/11, un banc avait donné un faux fait).
    const CONV = join(brut, 'conversations');
    const sources = ['jacquard', join('claude-code', 'pc', 'fils'), join('codex', 'fils'), join('antigravity', 'fils'), 'vocal'].map(x => join(CONV, x));
    const exclus = new Set();
    try {
      for (const l of readFileSync(join(CONV, '_index', 'conversations.jsonl'), 'utf8').split('\n')) {
        if (!l) continue;
        let x; try { x = JSON.parse(l); } catch { continue; }
        const f = join(CONV, x.chemin);
        if (x.doublon_de || ['jacquard', 'sous-agent', 'banc'].includes(x.lance_depuis) || x.projet === 'jacquard-bancs' || !(x.nb_messages_proprio > 0)) exclus.add(f); else exclus.delete(f);
      }
    } catch {}
    const depuis = Date.now() - 26 * 3600e3, lignes = [];
    const parcourir = d => { if (!existsSync(d)) return; for (const e of readdirSync(d, { withFileTypes: true })) {
      const a = join(d, e.name);
      if (e.isDirectory()) { if (!['_prive', 'fils', 'exports'].includes(e.name)) parcourir(a); continue; }
      if (!/\.(jsonl|md|txt)$/i.test(e.name) || /\.md$/i.test(e.name) && existsSync(a.replace(/\.md$/i, '.jsonl')) || exclus.has(a)) continue;
      const st = statSync(a); if (st.mtimeMs < depuis && curseur[a] !== undefined) continue;
      const n = readFileSync(a, 'utf8').split('\n').filter(Boolean).length;
      // Fichier ancien jamais vu (premier passage) : on part de son état actuel, seules les lignes à venir compteront.
      if (st.mtimeMs < depuis) { curseur[a] = n; continue; }
      const deja = curseur[a] || 0;
      if (n > deja) lignes.push({ chemin: a, de: deja + 1, a: n });
    } };
    for (const s of sources) parcourir(s);
    // 60 fichiers au plus par nuit : le curseur n'avance que pour ceux-là, le reste passera la nuit suivante.
    const retenues = lignes.slice(0, 60);
    for (const l of retenues) curseur[l.chemin] = l.a;
    return { lignes: retenues, enregistrer: () => { mkdirSync(dirname(fCurseur), { recursive: true }); writeFileSync(fCurseur, JSON.stringify(curseur, null, 1)); } };
  }

  // Import des exports déposés dans Brut/_depot : aucun modèle appelé. Le serveur importe, range dans _depot/_traites
  // (déplacé, jamais effacé) et le dit dans la conversation principale s'il y a du nouveau.
  async function importerDepotRoutine(r, now) {
    marquer(r, now.date);
    const { importerDepot } = await import('./archives-conversations.mjs');
    const res = await importerDepot(root);
    if (!res.ok || (!res.imports?.length && !res.restes?.length)) return res;
    const nouv = res.imports.filter(x => ['nouveau', 'mis-a-jour'].includes(x.statut));
    const lignes = [
      `📥 Exports de conversations déposés (${now.date})`,
      ...res.imports.map(x => `- ${x.chemin.split(/[\\/]/).pop()} : ${x.statut}${x.source ? ` (${x.source})` : ''}, ${x.conversations?.nouvelles || 0} conversation(s) nouvelle(s), ${x.messages?.nouveaux || 0} message(s) nouveau(x)${x.original_contient_secrets ? ' — secrets masqués dans la copie' : ''}`),
      ...(res.restes.length ? [`Restés dans _depot : ${res.restes.map(x => `${x.nom} (${x.raison})`).join(' ; ')}`] : []),
      nouv.length ? 'Pour en tirer des propositions pour Suivi : skill « extraire-faits-conversation » (rien n’est appliqué sans ton accord).' : '',
    ].filter(Boolean);
    const coord = db.coordinatorThread('jacquard');
    const m = db.addMessage({ thread_id: coord.id, role: 'user', author: 'jacquard', content: lignes.join('\n') });
    runner.emit({ type: 'message', thread_id: coord.id, project_id: 'jacquard', message: m });
    return res;
  }
  // ---- Suivi des conversations (docs/archives-conversations.md › Capture continue) ----
  const dire = (lignes) => {
    const coord = db.coordinatorThread('jacquard');
    const m = db.addMessage({ thread_id: coord.id, role: 'user', author: 'jacquard', content: lignes.filter(Boolean).join('\n') });
    runner.emit({ type: 'message', thread_id: coord.id, project_id: 'jacquard', message: m });
    return coord;
  };
  // Capture horaire des sources du NAS (sessions Claude Code et Codex du conteneur, archive de Jacquard), enrichissement
  // de l'index, index de recherche. Aucun modèle appelé. Processus enfant : le serveur n'est jamais bloqué.
  let captureEnCours = false;
  function capterConversations(r, now) {
    if (captureEnCours) { console.log('routine capter-conversations : passage précédent encore en cours'); return null; }
    if (!brut) throw new Error('« brut » absent de la configuration');
    marquer(r, now.date);
    const args = [join(root, 'scripts', 'synchro-conversations.mjs'), '--brut', brut, '--machine', r.machine || 'nas', '--etat', join(root, 'data', 'synchro-conversations-nas.json'),
      '--sans-titres', '--recherche', join(root, 'data', 'conversations-recherche.db'), ...(r.sens === false ? [] : ['--sens', join(root, 'data', 'conversations-sens.db')]), '--json', ...(r.copies_brutes === false ? [] : ['--copies-brutes'])];
    captureEnCours = true;
    return new Promise(ok => {
      const p = spawn(process.execPath, ['--no-warnings', ...args], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, JACQUARD_MACHINE: r.machine || 'nas' } });
      let out = '', err = '';
      const t = setTimeout(() => p.kill(), 20 * 60e3);
      p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { err += d; });
      p.on('close', code => {
        clearTimeout(t); captureEnCours = false;
        let res = null; try { res = JSON.parse(out); } catch {}
        const resume = res ? res.sources.map(s => `${s.source} ${s.statut} (${s.messages_nouveaux} msg)`).join(', ') : `échec (code ${code}) ${err.slice(-300)}`;
        console.log(`routine capter-conversations : ${resume}`);
        ok(res);
      });
    });
  }
  // Santé quotidienne : Brut/logs/archives/sante-AAAA-MM-JJ.json ; alerte (conversation principale + notification) si une
  // source active n'a rien capté depuis plus de 48 h.
  async function santeArchives(r, now) {
    if (!brut) throw new Error('« brut » absent de la configuration');
    marquer(r, now.date);
    const { bilanSante, ecrireSante } = await import('./importeurs/sante.mjs');
    const b = bilanSante(brut, { seuilH: r.seuil_heures || 48 });
    const f = ecrireSante(brut, b, now.date);
    console.log(`routine sante-archives : ${b.alertes.length} alerte(s), ${f}`);
    if (b.alertes.length) {
      dire([`🩺 Archive des conversations : ${b.alertes.length} source(s) à vérifier (${now.date})`, ...b.alertes.map(a => `- ${a.dossier} : ${a.raison}`), `Détail : ${f}`]);
      notifier({ type: 'attente', titre: 'Archive des conversations : capture en retard', corps: b.alertes.map(a => a.dossier).join(', '), tag: 'sante-archives' });
    }
    return b;
  }
  // Rappel mensuel : les exports qui ne se font pas tout seuls (ChatGPT, claude.ai, Gemini, Discord).
  function rappelExports(r, now) {
    marquer(r, now.date);
    let derniers = {};
    try { for (const l of readFileSync(join(brut, 'conversations', '_index', 'exports.jsonl'), 'utf8').split('\n')) { if (!l) continue; const x = JSON.parse(l); if (x.type !== 'synchro') derniers[x.source] = x.date_import; } } catch {}
    const age = s => derniers[s] ? `dernier import le ${derniers[s].slice(0, 10)}` : 'jamais importé';
    dire([`📦 Rappel du mois (${now.date}) : exporte tes conversations qui ne se captent pas toutes seules, puis dépose les fichiers dans Brut/_depot (importés la nuit suivante).`,
      `- ChatGPT : Paramètres › Contrôles des données › Exporter (${age('chatgpt')})`,
      `- Claude.ai (y compris les fils de projet) : Settings › Privacy › Export data (${age('claude-ai')})`,
      `- Gemini : takeout.google.com › Mon activité › Gemini Apps, en JSON (${age('gemini')})`,
      `- Discord : Paramètres › Données et vie privée › Demander mes données (${age('discord')})`]);
    notifier({ type: 'rappel', titre: 'Rappel : exports de conversations', corps: 'ChatGPT, Claude.ai, Gemini, Discord → Brut/_depot', tag: 'rappel-exports' });
  }
  // Extraction au fil de l'eau : les conversations pas encore lues (ou qui ont reçu des messages depuis leur lecture),
  // jamais selon la date de mise à jour de l'index ; plafond par nuit, le reste la nuit suivante. Exclus : les fils déjà
  // traités par l'extraction de l'historique (r.exclusions.etats : faites ET sautees) et la liste r.exclusions.fils, sauf
  // s'ils ont reçu des messages après r.exclusions.sauf_messages_apres. Une tâche (modèle) applique la skill
  // extraire-faits-conversation : des PROPOSITIONS, rien n'est appliqué.
  async function extraireFaits(r, now) {
    if (!brut || !suivi) throw new Error('« brut » ou « suivi » absent de la configuration');
    const { conversationsAExtraire, filsDejaTraites } = await import('./importeurs/sante.mjs');
    const fEtat = join(root, 'data', 'extraction-faits-curseur.json');
    let etat = { vues: {} };
    try { etat = { ...etat, ...JSON.parse(readFileSync(fEtat, 'utf8')) }; } catch {}
    const ex = r.exclusions || {};
    const etats = (ex.etats || ['data/extraction-nuit/etat.json']).map(f => (isAbsolute(f) ? f : join(root, f)));
    const exclus = filsDejaTraites(etats, ex.fils || []);
    const plafond = r.plafond || 15;
    const liste = conversationsAExtraire(brut, { plafond, dejaVues: etat.vues, exclus, saufApres: ex.sauf_messages_apres || null });
    console.log(`routine extraire-faits : ${liste.length} conversation(s) (${exclus.size} fils exclus car déjà traités)`);
    if (!liste.length) { marquer(r, now.date); return null; }
    // Fil déjà lu à un passage précédent : seulement ses messages plus récents que la fin vue alors (1/12 : un fil Codex de
    // 3 358 messages revenait en entier pour quelques messages nouveaux, et la tâche finissait « lecture partielle »).
    etat.fins = etat.fins || {};
    const depuis = new Map(liste.map(x => [`${x.dossier}|${x.id}`, etat.vues[`${x.dossier}|${x.id}`] != null ? etat.fins[`${x.dossier}|${x.id}`] || null : null]));
    for (const x of liste) { etat.vues[`${x.dossier}|${x.id}`] = x.nb_messages || 0; if (x.fin) etat.fins[`${x.dossier}|${x.id}`] = x.fin; }
    mkdirSync(dirname(fEtat), { recursive: true }); writeFileSync(fEtat, JSON.stringify(etat));
    const consigne = `${String(r.consigne || '').replace(/AAAA-MM-JJ/g, now.date)}\n\n## Conversations à lire (${liste.length}, au plus ${plafond} par nuit)\n` +
      liste.map(x => { const k = `${x.dossier}|${x.id}`, d = depuis.get(k); return `- ${x.titre} · ${x.dossier} · fil « ${k} » · ${d ? `nouveaux messages après ${d} seulement` : `${x.nb_messages_proprio} messages de l’utilisateur`} · ${join(brut, 'conversations', x.chemin)}`; }).join('\n') +
      `\n\nLire un fil (Brut/conversations est verrouillé, c'est voulu) : chercher_conversations({ fil: "<clé>", auteur: "proprio", tout_voir: true }) ; ` +
      `ajoute apres: "<date>" quand la liste le dit, et reprends avec decalage = suite.decalage tant qu'il en reste. Chaque message porte sa ligne : source = chemin#L<ligne>.` +
      `\n\nPropositions : ${join(suivi, '_propositions', `fil-de-l-eau-${now.date}.md`)} · journal : ${join(suivi, 'journal', `${now.date.slice(0, 7)}.md`)}` +
      `\nFaits N3 (privés) : l'outil ranger_fait_prive, un appel par fait (une phrase, avec sa source chemin#Ln) ; il les range lui-même dans Suivi/_prive (ajout seul). Jamais d'Edit ni de Write dans _prive. ` +
        `Le serveur note tes lectures (chercher_conversations) et tes faits privés : ce relevé est la preuve donnée au vérificateur ; une lecture par script ou par Read ne compte pas.`;
    const pid = r.projet || 'jacquard';
    const t = db.createTask({ project_id: db.getProject(pid) ? pid : 'jacquard', titre: `${r.nom} — ${now.date}`, consigne, origine: `routine:${r.id}`, role: r.role || null });
    instantaneSuivi(t.id);
    marquer(r, now.date, t.id);
    runner.emit({ type: 'task', task: t });
    contexte.journal(pid, `Routine « ${r.nom} » : tâche #${t.id} (${liste.length} conversations)`);
    runner.runTask(t.id);
    return t;
  }

  // Passage régulier d'un rôle permanent (ex. audit hebdomadaire de l'Auditeur) : le sujet tourne d'une semaine à l'autre.
  async function rolePermanent(r, now) {
    if (!lancerRolePermanent) throw new Error('rôles permanents indisponibles');
    marquer(r, now.date);
    const { sujetDuPassage } = await import('./roles-permanents.mjs');
    const res = await lancerRolePermanent(r.role_permanent, { sujet: sujetDuPassage(r.sujets), origine: `routine:${r.id}` });
    marquer(r, now.date, res?.task_id || null);
    return res;
  }

  // Veille des harnais (#127, server/veille-harnais.mjs) : aucun modèle, aucun agent ; idées → boîte Retours de Jacquard Évolution.
  async function veilleHarnaisRoutine(r, now) {
    if (!veilleHarnais) throw new Error('veille des harnais indisponible');
    marquer(r, now.date);
    return veilleHarnais(r, now);
  }

  // Rangement de nuit des mémoires de projets (M3, 01/12, server/memoire-rangement.mjs) : petit modèle sans outil, jamais
  // d'écrasement d'un fichier protégé (proposition), copie de l'ancienne version, projets sensibles exclus.
  async function rangerMemoiresRoutine(r, now) {
    if (!rangerMemoires) throw new Error('rangement des mémoires indisponible');
    marquer(r, now.date);
    return rangerMemoires(r, now);
  }

  async function lancer(r, { manuel = false } = {}) {
    if (r.type === 'ranger_memoires') return rangerMemoiresRoutine(r, heureParis());
    if (r.type === 'role_permanent') return rolePermanent(r, heureParis());
    if (r.type === 'capter_conversations') return capterConversations(r, heureParis());
    if (r.type === 'sante_archives') return santeArchives(r, heureParis());
    if (r.type === 'rappel_exports') return rappelExports(r, heureParis());
    if (r.type === 'extraire_faits') return extraireFaits(r, heureParis());
    if (r.type === 'point_du_matin') return pointDuMatin(r, heureParis());
    if (r.type === 'archiver') return archiver(r, heureParis());
    if (r.type === 'importer_depot') return importerDepotRoutine(r, heureParis());
    if (r.type === 'veille_harnais') return veilleHarnaisRoutine(r, heureParis());
    const now = heureParis();
    let extraSuivi = '';
    if (r.type === 'suivi') {
      if (!brut || !suivi) throw new Error('« brut » ou « suivi » absent de la configuration');
      const nv = nouveautesBrut(now);
      if (!nv.lignes.length) { nv.enregistrer(); marquer(r, now.date); return null; }
      extraSuivi = `\n\n## Nouveautés de Brut depuis le dernier passage\n${nv.lignes.map(l => `- ${l.chemin} lignes ${l.de} à ${l.a}`).join('\n')}` +
        `\n\nLire ces lignes : chercher_conversations({ fichier: "<chemin exact ci-dessus>", de_ligne, a_ligne, tout_voir: true }) ; reprends avec suite.de_ligne s'il en reste. ` +
        `Pas de script ni de commande pour lire Brut (le garde ne sait pas les lire : chaque script devient une carte d'accord pour l’utilisateur, la nuit).` + `\n\nJournal du mois : ${join(suivi, 'journal', `${now.date.slice(0, 7)}.md`)} · propositions : ${join(suivi, '_propositions', `${now.date}.md`)}` +
        `\nFaits N3 (privés) : l'outil ranger_fait_prive, un appel par fait (une phrase, avec sa source chemin#Ln) ; il les range lui-même dans Suivi/_prive (ajout seul). Jamais d'Edit ni de Write dans _prive. ` +
        `Le serveur note tes lectures (chercher_conversations) et tes faits privés : ce relevé est la preuve donnée au vérificateur ; une lecture par script ou par Read ne compte pas.`;
      nv.enregistrer();
    }
    if (!r.consigne) throw new Error(`routine « ${r.id} » sans consigne ni type connu (${r.type || 'aucun'})`);
    // Backoff (06/12, audit tokens : 18 M tokens de ré-exécutions de routines) : deux passages d'affilée en échec avec la
    // même erreur → la routine attend (6 h, puis 24 h) au lieu de repartir ; le passage est noté « échec » une fois.
    // Un lancement par l’utilisateur passe toujours.
    if (!manuel) {
      let passes = [];
      try {
        passes = db.raw.prepare(`SELECT t.id, t.etat, t.updated_at at, (SELECT erreur FROM runs WHERE task_id = t.id AND ok = 0 ORDER BY id DESC LIMIT 1) erreur
          FROM tasks t WHERE t.origine = ? AND t.etat IN ('fait', 'verifie', 'bloque', 'alerte') ORDER BY t.id DESC LIMIT 4`).all(`routine:${r.id}`)
          .map(x => ({ at: x.at, ok: ['fait', 'verifie'].includes(x.etat), erreur: x.erreur || `tâche ${x.etat}` }));
      } catch {}
      const bo = backoffRoutine(passes);
      if (bo) throw new Error(`en attente après ${bo.n} échecs de suite avec la même erreur (« ${bo.signature} ») ; prochain essai automatique après ${new Date(bo.jusqua).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' })} (ou « Lancer » à la main)`);
    }
    let pid = r.projet || 'jacquard';
    if (!db.getProject(pid)) createProject({ name: pid === 'veille' ? 'Veille' : pid, but: `Projet des routines « ${r.nom} »`, parent_id: 'jacquard', niveau: 'edition', rediger: false, architecture: 'solo' });
    if (!db.getProject(pid)) pid = 'jacquard';
    let consigne = String(r.consigne).replace(/AAAA-MM-JJ/g, now.date) + extraSuivi;
    if (r.activite_du_jour) {
      const depuis = new Date(Date.now() - 24 * 3600e3).toISOString();
      const act = db.raw.prepare(`SELECT at, project_id, agent, texte FROM activity WHERE at >= ? AND (project_id IS NULL OR project_id NOT IN (SELECT id FROM projects WHERE sensible = 1)) ORDER BY id`).all(depuis);
      const taches = db.raw.prepare(`SELECT id, project_id, titre, etat FROM tasks WHERE updated_at >= ? AND project_id NOT IN (SELECT id FROM projects WHERE sensible = 1)`).all(depuis);
      consigne += `\n\n## Activité des dernières 24 h (${act.length} lignes)\n` + act.slice(-300).map(a => `- ${a.at.slice(11, 16)} [${a.project_id || '-'}] ${a.agent || ''} : ${a.texte}`).join('\n') +
        `\n\n## Tâches touchées\n` + taches.map(t => `- #${t.id} [${t.project_id}] ${t.titre} : ${t.etat}`).join('\n');
    }
    if (r.donnees_securite) {
      // L'agent d'audit n'a pas accès à la base ni au journal du garde : Jacquard lui donne les faits.
      const depuis = new Date(Date.now() - 7 * 86400e3).toISOString();
      const projets = db.raw.prepare(`SELECT id, name, niveau, sensible, connecteurs, kind, architecture FROM projects WHERE archive = 0`).all();
      const filsExec = db.raw.prepare(`SELECT id, project_id, title, niveau, incognito FROM threads WHERE niveau IS NOT NULL`).all();
      const tachesAgents = db.raw.prepare(`SELECT id, project_id, titre, etat, origine FROM tasks WHERE origine LIKE 'agent:%' AND created_at >= ?`).all(depuis);
      const courrier = db.raw.prepare(`SELECT from_project, to_project, substr(texte, 1, 200) texte, created_at FROM mailbox WHERE created_at >= ?`).all(depuis);
      let refus = [];
      try { refus = readFileSync(join(journaux, 'garde-refus.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(x => x.at >= depuis).slice(-200); } catch {}
      consigne += `\n\n## Faits de la semaine (fournis par Jacquard)\n### Projets\n${projets.map(p => `- ${p.id} : niveau ${p.niveau}, sensible ${p.sensible ? 'oui' : 'non'}, connecteurs ${p.connecteurs}, type ${p.kind}`).join('\n')}` +
        `\n### Fils avec un niveau particulier\n${filsExec.map(t => `- ${t.project_id} / ${t.title} : ${t.niveau}${t.incognito ? ' (incognito)' : ''}`).join('\n') || '- aucun'}` +
        `\n### Refus du garde (${refus.length})\n${refus.map(x => `- ${x.at.slice(0, 16)} ${x.tool} : ${String(x.reason).slice(0, 160)}`).join('\n') || '- aucun'}` +
        `\n### Tâches créées par des agents (${tachesAgents.length})\n${tachesAgents.map(t => `- #${t.id} [${t.project_id}] ${t.titre} (${t.etat}, ${t.origine})`).join('\n') || '- aucune'}` +
        `\n### Messages entre projets (${courrier.length})\n${courrier.map(m => `- ${m.created_at.slice(0, 16)} ${m.from_project} → ${m.to_project} : ${m.texte}`).join('\n') || '- aucun'}`;
    }
    // Les dossiers de sortie doivent exister pour un agent en Édition.
    const t = db.createTask({ project_id: pid, titre: `${r.nom} — ${now.date}`, consigne, origine: `routine:${r.id}`, role: r.role || null });
    if (r.type === 'suivi') instantaneSuivi(t.id);
    marquer(r, now.date, t.id);
    runner.emit({ type: 'task', task: t });
    contexte.journal(pid, `Routine « ${r.nom} » : tâche #${t.id} lancée`);
    runner.runTask(t.id);
    return t;
  }

  // Échec : le passage est noté (une erreur par période au plus, pas une par minute) mais avec le statut « echec »,
  // jamais comme fait ; l’utilisateur est prévenu.
  function echec(r, now, e) {
    console.error('routine', r.id, e.message);
    try { marquer(r, now.date); db.raw.prepare(`UPDATE routine_runs SET statut = 'echec', erreur = ? WHERE routine = ? AND jour = ?`).run(String(e.message).slice(0, 500), r.id, cleRoutine(r.quand, now) || now.date); } catch {}
    log(`Routine « ${r.nom || r.id} » en échec : ${String(e.message).slice(0, 200)}`, 'alerte');
    try { notifier({ type: 'alerte', titre: `Routine en échec : ${r.nom || r.id}`, corps: String(e.message).slice(0, 200), tag: `routine-${r.id}` }); } catch {}
  }
  let dernierAgent = 0;
  const ESPACE_AGENTS_MS = 2 * 60e3;
  function tick(maintenant = Date.now(), now = heureParis()) {
    if (!actif()) return []; // instance importée : routines désactivées tant que l’utilisateur ne les active pas
    const lances = [];
    for (const r of list()) {
      if (!due(r, now)) continue;
      // Une seule routine confiée à un agent toutes les 2 min : les autres restent dues et partent aux minutes suivantes.
      if (confieeAAgent(r)) { if (maintenant - dernierAgent < ESPACE_AGENTS_MS) continue; dernierAgent = maintenant; }
      const retard = retardMinutes(r.quand, now), cle = cleRoutine(r.quand, now);
      if (retard > 15) log(`Routine « ${r.nom || r.id} » lancée avec ${retard >= 90 ? `${Math.round(retard / 6) / 10} h` : `${retard} min`} de retard (prévue : ${r.quand})`, 'alerte');
      lances.push(r.id);
      Promise.resolve().then(() => lancer(r))
        .then(res => { try { db.raw.prepare(`UPDATE routine_runs SET statut = COALESCE(statut, 'ok'), retard_min = ? WHERE routine = ? AND jour = ?`).run(retard ?? null, r.id, cle); } catch {} return res; })
        .catch(e => echec(r, now, e));
    }
    return lances;
  }
  // Au démarrage : passages sautés pendant que Jacquard était arrêté (depuis le dernier routine_runs.at), signalés une fois.
  function signalerManques(now = heureParis()) {
    const out = [];
    for (const r of list()) {
      if (r.actif === false || !r.quand) continue;
      const d = db.raw.prepare(`SELECT jour, at FROM routine_runs WHERE routine = ? ORDER BY at DESC LIMIT 1`).get(r.id);
      if (!d) continue;
      const manques = passagesManques(r.quand, String(d.jour).slice(0, 10), now);
      if (!manques.length) continue;
      out.push({ routine: r.id, manques });
      log(`Routine « ${r.nom || r.id} » : ${manques.length} passage(s) manqué(s) pendant un arrêt de Jacquard (${manques.slice(0, 5).join(', ')}${manques.length > 5 ? '…' : ''}) ; dernier passage le ${String(d.at).slice(0, 16)}`, 'alerte');
    }
    return out;
  }
  // Première installation (aucun passage noté) : les routines dont l'heure est déjà passée aujourd'hui ne partent pas
  // toutes d'un coup au premier lancement ; elles commencent à leur prochaine heure prévue (07/12, essai d'install de zéro).
  function premierDemarrage(now = heureParis()) {
    if (db.raw.prepare(`SELECT 1 FROM routine_runs LIMIT 1`).get()) return 0;
    let n = 0;
    for (const r of list()) {
      const cle = r.quand ? cleRoutine(r.quand, now) : null;
      if (!cle) continue;
      db.raw.prepare(`INSERT OR IGNORE INTO routine_runs(routine, jour, at, statut) VALUES (?, ?, ?, 'premier-demarrage')`).run(r.id, cle, new Date().toISOString());
      n++;
    }
    return n;
  }
  if (!process.env.JACQUARD_TEST_DIR) try { premierDemarrage(); } catch (e) { console.error('routines premier démarrage', e.message); }
  if (!process.env.JACQUARD_TEST_DIR) setTimeout(() => { try { if (actif()) signalerManques(); } catch (e) { console.error('routines manquées', e.message); } tick(); }, 20000);
  if (!process.env.JACQUARD_TEST_DIR) setInterval(() => tick(), 60000);

  return {
    tick, signalerManques, premierDemarrage,
    list: () => list().map(r => ({ ...r, dernier: db.raw.prepare(`SELECT jour, task_id, statut, erreur, retard_min FROM routine_runs WHERE routine = ? ORDER BY jour DESC LIMIT 1`).get(r.id) || null })),
    lancer: id => { const r = list().find(x => x.id === id); if (!r) throw new Error('routine inconnue'); return lancer(r, { manuel: true }); },
  };
}
