// Base SQLite de Jacquard.
// Hiérarchie : Jacquard (projet racine) -> projets (et sous-projets) -> fils -> messages.
// Plus : tâches (avec relance et vérification), boîte aux lettres entre projets, journal des exécutions.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { depuisModelUsage, deltaParModele, sommer, repartirCout } from './comptage.mjs';
import { migrerSchema } from './schema-version.mjs';

const now = () => new Date().toISOString();

export function slug(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
}

export function openDb(path, { migrations } = {}) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  const titreRecherche = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  db.function('titre_recherche', { deterministic: true }, titreRecherche);
  // Les anciens sous-projets et sous-fils peuvent conserver leurs drapeaux individuels après un changement de leur parent.
  const porteeRecherche = inclureSensible => `
    t.id NOT IN (
      WITH RECURSIVE prives(id) AS (
        SELECT id FROM threads WHERE incognito <> 0
        UNION SELECT f.id FROM threads f JOIN prives p ON f.parent_thread_id = p.id
      ) SELECT id FROM prives
    )
    ${inclureSensible ? '' : `AND t.project_id NOT IN (
      WITH RECURSIVE sensibles(id) AS (
        SELECT id FROM projects WHERE sensible <> 0
        UNION SELECT p.id FROM projects p JOIN sensibles s ON p.parent_id = s.id
      ) SELECT id FROM sensibles
    )`}`;
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      parent_id TEXT REFERENCES projects(id),
      kind TEXT NOT NULL DEFAULT 'general',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS threads (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id),
      title TEXT NOT NULL,
      provider TEXT,
      model TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uid TEXT NOT NULL UNIQUE,
      thread_id TEXT NOT NULL REFERENCES threads(id),
      role TEXT NOT NULL,
      author TEXT NOT NULL,
      model TEXT,
      content TEXT NOT NULL,
      thinking TEXT,
      meta TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS messages_thread ON messages(thread_id, id);
    CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(content, content='messages', content_rowid='id');
    CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
      INSERT INTO messages_fts(rowid, content) VALUES (new.id, new.content);
    END;
    CREATE TABLE IF NOT EXISTS provider_sessions (
      thread_id TEXT NOT NULL REFERENCES threads(id),
      provider TEXT NOT NULL,
      session_id TEXT NOT NULL,
      last_message_id INTEGER NOT NULL,
      PRIMARY KEY (thread_id, provider)
    );

    -- Tâches : « todo d'abord », états honnêtes, relance automatique bornée.
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL REFERENCES projects(id),
      thread_id TEXT REFERENCES threads(id),
      titre TEXT NOT NULL,
      consigne TEXT NOT NULL,
      etat TEXT NOT NULL DEFAULT 'a_faire',  -- a_faire | en_cours | verification | verifie | fait | bloque | alerte | annule
      essais INTEGER NOT NULL DEFAULT 0,
      max_essais INTEGER NOT NULL DEFAULT 3,
      verdict TEXT,
      origine TEXT,                           -- proprio | agent:<projet>
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- Boîte aux lettres : messages entre projets / agents, tous tracés.
    CREATE TABLE IF NOT EXISTS mailbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_project TEXT NOT NULL,
      from_thread TEXT,
      to_project TEXT NOT NULL,
      texte TEXT NOT NULL,
      lu INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    -- Journal d'audit : chaque exécution d'un modèle (qui, quoi, où, combien).
    CREATE TABLE IF NOT EXISTS runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id TEXT,
      project_id TEXT,
      task_id INTEGER,
      kind TEXT NOT NULL,                     -- chat | tache | verification | redaction
      provider TEXT NOT NULL,
      model TEXT,
      niveau TEXT,
      incognito INTEGER NOT NULL DEFAULT 0,
      input_tokens INTEGER,
      output_tokens INTEGER,
      cost_equiv_usd REAL,
      duree_ms INTEGER,
      ok INTEGER NOT NULL DEFAULT 1,
      erreur TEXT,
      started_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS runs_provider ON runs(provider, started_at);

    -- Instantanés de quota lus chez chaque fournisseur.
    CREATE TABLE IF NOT EXISTS quota_snapshots (
      provider TEXT NOT NULL,
      data TEXT NOT NULL,
      at TEXT NOT NULL
    );
  `);

  // Colonnes ajoutées après la v0.1 (migrations douces).
  const addCol = (table, col, def) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
    if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
  };
  addCol('projects', 'but', 'TEXT');
  addCol('projects', 'description', 'TEXT');
  addCol('projects', 'niveau', "TEXT NOT NULL DEFAULT 'lecture'");
  addCol('projects', 'sensible', 'INTEGER NOT NULL DEFAULT 0');
  addCol('projects', 'archive', 'INTEGER NOT NULL DEFAULT 0');
  addCol('projects', 'dossier', 'TEXT');
  addCol('projects', 'owner_id', 'TEXT');
  addCol('projects', 'modele_pilote', 'TEXT');                 // ex. claude:opus (vide = règles)
  addCol('projects', 'modele_fils', 'TEXT');                      // compte propriétaire
  addCol('projects', 'couleur', 'TEXT');                          // teinte choisie (web/teintes.js), vide = automatique
  addCol('projects', 'connecteurs', "TEXT NOT NULL DEFAULT '[]'");   // connecteurs claude.ai activés (JSON)
  addCol('projects', 'connecteurs_off', "TEXT NOT NULL DEFAULT '[]'"); // connecteurs Google désactivés sur ce projet (JSON, 08/12 : server/google-partout.mjs)
  addCol('projects', 'dossiers', "TEXT NOT NULL DEFAULT '[]'");     // dossiers donnés au projet (JSON : chemin, ecriture, base)
  addCol('projects', 'architecture', "TEXT NOT NULL DEFAULT 'pilote'");
  addCol('projects', 'epingle', 'INTEGER NOT NULL DEFAULT 0');      // 0 = non épinglé, sinon rang (config/projets-epingles.yaml)
  addCol('tasks', 'role', 'TEXT');                            // spécialiste (architecture Équipe)
  addCol('tasks', 'depend_de', 'INTEGER');                    // étape précédente (architecture Pipeline)                      // dossier de travail particulier (ex. copie de Jacquard)
  addCol('threads', 'kind', "TEXT NOT NULL DEFAULT 'fil'"); // coordinateur | fil | tache
  addCol('threads', 'niveau', 'TEXT');                        // null = celui du projet
  addCol('threads', 'incognito', 'INTEGER NOT NULL DEFAULT 0');
  addCol('threads', 'permissions', 'TEXT');
  addCol('runs', 'cache_tokens', 'INTEGER');
  addCol('runs', 'cache_ecrit', 'INTEGER');                    // tokens écrits en cache (séparés du cache relu)
  addCol('runs', 'modele_exact', 'TEXT');                      // ex. claude-opus-5-5 (model = alias demandé)
  addCol('runs', 'modele_demande', 'TEXT');                    // trace (02/12) : ce qui a été passé au moteur (--model…)
  addCol('runs', 'modele_preuve', 'TEXT');                     // trace (02/12) : JSON { source, verifie, fichier?, etapes?, modeles_vus?, ecart? }
  addCol('runs', 'parent_thread_id', 'TEXT');
  addCol('runs', 'session_id', 'TEXT');                        // session CLI (le coût rapporté par Claude est cumulé par session)
  addCol('runs', 'cout_session', 'REAL');                      // cumul brut ; cost_equiv_usd = delta du tour                  // fil qui a lancé celui-ci (lancer_fil / creer_tache)
  db.exec(`CREATE TABLE IF NOT EXISTS appels_api (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL, rang INTEGER, modele TEXT, neufs INTEGER, cache_lu INTEGER, cache_ecrit INTEGER, sortie INTEGER, outils TEXT, at TEXT)`);
  db.exec(`CREATE INDEX IF NOT EXISTS appels_api_run ON appels_api(run_id)`);
  // Contexte et coût (A7 / A11, 25/11) : quatre catégories de tokens par tour et par appel, lien parent/enfant.
  addCol('runs', 'neufs', 'INTEGER');                          // entrée hors cache
  addCol('runs', 'contexte_tokens', 'INTEGER');                // entrée du dernier appel principal = taille du contexte
  addCol('runs', 'model_usage_session', 'TEXT');               // cumul par modèle (JSON) rapporté par Claude, pour le delta
  addCol('runs', 'arret', 'TEXT');                             // budget | passation | delai : arrêt propre
  // Mesure de la vitesse (audit des conversations, 27/11) : started_at = lancement réel du CLI (et non plus la fin du run),
  // ttft_ms = délai jusqu'au premier signe de vie (texte, réflexion ou outil), fini_at = fin réelle.
  addCol('runs', 'ttft_ms', 'INTEGER');
  addCol('runs', 'premier_evt', 'TEXT');                       // text | thinking | tool
  addCol('runs', 'fini_at', 'TEXT');
  addCol('runs', 'difficulte', 'TEXT');                        // simple | courant | difficile (server/difficulte.mjs), tous moteurs (06/12)
  for (const [c, d] of [['thread_id', 'TEXT'], ['task_id', 'INTEGER'], ['parent_thread_id', 'TEXT'], ['agent', 'TEXT'], ['parent_tool_use_id', 'TEXT'], ['message_api', 'TEXT'], ['cout_usd', 'REAL'], ['cache_ecrit_1h', 'INTEGER']]) addCol('appels_api', c, d);
  db.exec(`CREATE INDEX IF NOT EXISTS appels_api_fil ON appels_api(thread_id)`);
  addCol('threads', 'contexte_tokens', 'INTEGER');             // taille du contexte au dernier appel (jauge)
  addCol('threads', 'budget_usd', 'REAL');                     // budget du fil (équivalent API), null = défaut des règles
  addCol('threads', 'budget_tokens', 'INTEGER');               // budget du fil en tokens comptés (neufs + cache écrit + sortie)
  addCol('threads', 'etat', 'TEXT');                           // null | budget_atteint
  addCol('threads', 'budget_bonus', 'TEXT');                   // « continuer avec +X » d'un budget par jour (JSON usd, tokens, jusqua)
  addCol('tasks', 'budget_usd', 'REAL');
  addCol('tasks', 'budget_tokens', 'INTEGER');
  addCol('tasks', 'parent_thread_id', 'TEXT');                 // fil qui l'a créée (budget du parent)
  addCol('tasks', 'suite', 'TEXT');                            // ce que le coordinateur doit faire à la fin (sinon : pas de réveil)
  addCol('threads', 'suite', 'TEXT');                          // idem pour un fil lancé par un agent
  addCol('threads', 'suite_faite', 'INTEGER');                 // la suite a déjà réveillé le parent
  addCol('messages', 'masque', 'INTEGER');                     // id du retour arrière qui l'a masqué (rien n'est supprimé)
  db.exec(`CREATE TABLE IF NOT EXISTS compactions (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL, de_message INTEGER NOT NULL, a_message INTEGER NOT NULL,
      resume TEXT NOT NULL, consigne TEXT, declencheur TEXT NOT NULL, tokens_avant INTEGER, modele TEXT, actif INTEGER NOT NULL DEFAULT 1, message_id INTEGER, cree_le TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS compactions_fil ON compactions(thread_id, id);
    CREATE TABLE IF NOT EXISTS passations (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL, task_id INTEGER, raison TEXT NOT NULL, fiche TEXT NOT NULL,
      tokens INTEGER, cout_usd REAL, message_id INTEGER, cree_le TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS retours (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL, apres_message INTEGER NOT NULL, nb_masques INTEGER NOT NULL,
      fichiers TEXT, actif INTEGER NOT NULL DEFAULT 1, message_id INTEGER, cree_le TEXT NOT NULL);`);
  addCol('threads', 'archive', 'INTEGER NOT NULL DEFAULT 0');
  addCol('threads', 'titre_manuel', 'INTEGER'); // NULL : provenance inconnue pour un titre historique
  addCol('threads', 'parent_thread_id', 'TEXT');
  addCol('threads', 'hors_pilote', 'INTEGER NOT NULL DEFAULT 0');
  addCol('threads', 'resume', 'TEXT');                        // résumé glissant (compaction)
  addCol('threads', 'resume_jusqua', 'INTEGER');
  // Modèle choisi pour le fil (« auto » ou « fournisseur:modèle ») et effort : mémorisés côté serveur, valables sur tous
  // les appareils ; changés par l’utilisateur (sélecteur) ou par l'agent sur sa demande (outil changer_modele).
  addCol('threads', 'choix_modele', 'TEXT');
  addCol('threads', 'moteur_retenu', 'TEXT'); // constance du moteur en Auto (08/12, server/constance-moteur.mjs)
  addCol('threads', 'choix_effort', 'TEXT');
  // Bibliothèque d'images générées (Gemini / Nano Banana via Antigravity, ChatGPT via Codex) : le fichier vit sur le NAS
  // (dossier images), la base garde le prompt, le fournisseur et l'origine. Rien n'est supprimé : « retirer » masque.
  db.exec(`CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, owner TEXT, project_id TEXT, thread_id TEXT, prompt TEXT NOT NULL,
      fournisseur TEXT, modele TEXT, fichier TEXT, references_ TEXT, parent_id TEXT, statut TEXT NOT NULL DEFAULT 'en_cours', erreur TEXT,
      favori INTEGER NOT NULL DEFAULT 0, masque INTEGER NOT NULL DEFAULT 0, duree_ms INTEGER, cree_le TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS images_owner ON images(owner, cree_le);`);               // dernier message couvert par le résumé           // fil qui l'a lancé (lancer_fil)

  db.prepare(`INSERT OR IGNORE INTO projects(id, name, parent_id, kind, but, created_at) VALUES ('jacquard', 'Jacquard', NULL, 'racine', 'Assistant personnel multi-agents : reçoit toutes les demandes et les range dans le bon projet.', ?)`).run(now());

  // Version du schéma (server/schema-version.mjs) : migrations numérotées, sauvegarde avant, vérifiée à chaque démarrage.
  const schema = migrerSchema(db, { chemin: path, ...(migrations ? { migrations } : {}) });

  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);

  const api = {
    raw: db,
    schema,

    // ---------- Projets ----------
    listProjects(owner = null) { return owner ? all(`SELECT * FROM projects WHERE archive = 0 AND owner_id = ? ORDER BY parent_id IS NOT NULL, name`, owner) : all(`SELECT * FROM projects WHERE archive = 0 ORDER BY parent_id IS NOT NULL, name`); },
    getProject(id) { return one(`SELECT * FROM projects WHERE id = ?`, id); },
    createProject({ id: wanted = null, name, parent_id = 'jacquard', kind = 'general', but = '', description = '', niveau = 'lecture', sensible = 0, dossier = null, architecture = 'pilote', owner_id = undefined }) {
      let id = wanted || slug(name) || randomUUID().slice(0, 8);
      if (api.getProject(id)) id = `${id}-${randomUUID().slice(0, 4)}`;
      run(`INSERT INTO projects(id, name, parent_id, kind, but, description, niveau, sensible, dossier, architecture, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, name, parent_id, kind, but, description, niveau, sensible ? 1 : 0, dossier, architecture || 'pilote', now());
      // Le propriétaire est celui du parent (ou celui donné pour une racine).
      const owner = owner_id !== undefined ? owner_id : (parent_id ? api.getProject(parent_id)?.owner_id : null);
      run(`UPDATE projects SET owner_id = ? WHERE id = ?`, owner ?? null, id);
      return api.getProject(id);
    },
    updateProject(id, f) {
      for (const k of ['name', 'but', 'description', 'niveau', 'sensible', 'archive', 'parent_id', 'kind', 'dossier', 'architecture', 'connecteurs', 'connecteurs_off', 'dossiers', 'modele_pilote', 'modele_fils', 'couleur'])
        if (k in f) run(`UPDATE projects SET ${k} = ? WHERE id = ?`, typeof f[k] === 'boolean' ? (f[k] ? 1 : 0) : Array.isArray(f[k]) ? JSON.stringify(f[k]) : f[k], id);
      return api.getProject(id);
    },
    ancestors(id) {
      const out = [];
      let p = api.getProject(id);
      while (p) { out.unshift(p); p = p.parent_id ? api.getProject(p.parent_id) : null; }
      return out;
    },
    children(id) { return all(`SELECT * FROM projects WHERE parent_id = ? AND archive = 0 ORDER BY name`, id); },

    // ---------- Fils ----------
    listThreads(project_id) {
      return project_id
        ? all(`SELECT * FROM threads WHERE project_id = ? AND archive = 0 ORDER BY kind = 'coordinateur' DESC, updated_at DESC`, project_id)
        : all(`SELECT * FROM threads ORDER BY updated_at DESC`);
    },
    getThread(id) {
      if (id == null || id === '') throw new Error('getThread : identifiant de fil requis (paramètre fil manquant)');
      return one(`SELECT * FROM threads WHERE id = ?`, id);
    },
    // La supervision suit le projet courant, y compris pour les fils créés avant son Pilote.
    // Le parent de délégation reste la source des droits, budgets et commandes d'arrêt.
    filDeLigneePrivee(t) {
      if (!t) return false;
      if (t.incognito) return true;
      return !!t.parent_thread_id && !!one(`WITH RECURSIVE ascendants(id, parent, prive) AS (
        SELECT id, parent_thread_id, incognito FROM threads WHERE id = ?
        UNION SELECT f.id, f.parent_thread_id, f.incognito FROM threads f JOIN ascendants a ON f.id = a.parent
      ) SELECT 1 FROM ascendants WHERE prive = 1 LIMIT 1`, t.parent_thread_id);
    },
    piloteDuFil(t) {
      if (!t || !['fil', 'tache'].includes(t.kind) || t.archive || t.hors_pilote || api.filDeLigneePrivee(t)) return null;
      return one(`SELECT c.id FROM threads c JOIN projects p ON p.id = c.project_id
        WHERE c.project_id = ? AND c.kind = 'coordinateur' AND c.archive = 0 AND c.incognito = 0
          AND p.parent_id IS NOT NULL AND p.archive = 0 AND p.architecture != 'solo'
        ORDER BY c.created_at, c.id LIMIT 1`, t.project_id)?.id || null;
    },
    coordinatorThread(project_id) {
      // Même Pilote canonique que piloteDuFil : un ancien fil archivé ou privé reste
      // conservé, mais ne peut pas redevenir la conversation publique du projet.
      let t = one(`SELECT * FROM threads WHERE project_id = ? AND kind = 'coordinateur'
        AND archive = 0 AND incognito = 0 ORDER BY created_at, id LIMIT 1`, project_id);
      if (!t) {
        const p = api.getProject(project_id);
        t = api.createThread({ project_id, title: !p?.parent_id ? 'Jacquard' : `Pilote · ${p?.name}`, kind: 'coordinateur' });
      }
      return t;
    },
    createThread({ project_id = 'jacquard', title = 'Nouveau fil', provider = null, model = null, kind = 'fil', niveau = null, incognito = 0, hors_pilote = false }) {
      const id = randomUUID();
      const t = now();
      run(`INSERT INTO threads(id, project_id, title, provider, model, kind, niveau, incognito, created_at, updated_at, permissions, hors_pilote, titre_manuel) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'auto', ?, 0)`,
        id, project_id, title, provider, model, kind, niveau, incognito ? 1 : 0, t, t, hors_pilote ? 1 : 0);
      return api.getThread(id);
    },
    updateThread(id, f) {
      // Un seul UPDATE (un seul commit) : avant, un UPDATE par champ + un pour updated_at = 2 commits ou plus par clic.
      const cles = ['title', 'titre_manuel', 'provider', 'model', 'project_id', 'niveau', 'incognito', 'archive', 'permissions', 'choix_modele', 'choix_effort', 'moteur_retenu', 'hors_pilote'].filter(k => k in f);
      run(`UPDATE threads SET ${[...cles.map(k => `${k} = ?`), 'updated_at = ?'].join(', ')} WHERE id = ?`,
        ...cles.map(k => (typeof f[k] === 'boolean' ? (f[k] ? 1 : 0) : f[k])), now(), id);
      return api.getThread(id);
    },

    // Fil vide (07/12, demande de l’utilisateur) : un « Nouveau fil » ouvert puis quitté sans rien écrire ne doit pas exister.
    // Seulement un fil ordinaire, au titre d'origine, sans AUCUN message (même masqué). Effacé ; s'il est référencé
    // ailleurs (clé étrangère), simplement archivé.
    filVide(id) {
      const t = id ? one(`SELECT * FROM threads WHERE id = ?`, id) : null;
      return t && t.kind === 'fil' && t.title === 'Nouveau fil' && !t.titre_manuel && !one(`SELECT 1 FROM messages WHERE thread_id = ? LIMIT 1`, id) ? t : null;
    },
    effacerFilVide(id) {
      if (!api.filVide(id)) return false;
      try { run(`DELETE FROM threads WHERE id = ?`, id); } catch { run(`UPDATE threads SET archive = 1 WHERE id = ?`, id); }
      return true;
    },
    filsVidesAvant(avant) {
      return all(`SELECT t.id FROM threads t WHERE t.kind = 'fil' AND t.title = 'Nouveau fil' AND t.archive = 0 AND t.updated_at < ? AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = t.id)`, avant).map(r => r.id);
    },

    // ---------- Messages ----------
    listMessages(thread_id, afterId = 0, { masques = false } = {}) { return all(`SELECT * FROM messages WHERE thread_id = ? AND id > ? ${masques ? '' : 'AND masque IS NULL'} ORDER BY id`, thread_id, afterId); },
    addMessage({ thread_id, role, author, model = null, content, thinking = null, meta = null }) {
      const uid = randomUUID();
      const r = run(`INSERT INTO messages(uid, thread_id, role, author, model, content, thinking, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        uid, thread_id, role, author, model, content, thinking, meta ? JSON.stringify(meta) : null, now());
      run(`UPDATE threads SET updated_at = ? WHERE id = ?`, now(), thread_id);
      return one(`SELECT * FROM messages WHERE id = ?`, r.lastInsertRowid);
    },
    search(query, { project_id = null, limit = 30, inclureSensible = true, owner = null } = {}) {
      return all(`
        SELECT m.id, m.uid, m.thread_id, m.role, m.author, m.created_at, t.title, t.project_id,
               snippet(messages_fts, 0, '[', ']', '…', 14) AS extrait
        FROM messages_fts JOIN messages m ON m.id = messages_fts.rowid JOIN threads t ON t.id = m.thread_id
        JOIN projects p ON p.id = t.project_id
        WHERE messages_fts MATCH ? AND (? IS NULL OR t.project_id = ?) AND (? IS NULL OR p.owner_id = ?)
          AND ${porteeRecherche(inclureSensible)}
        ORDER BY rank LIMIT ?`, query, project_id, project_id, owner, owner, limit);
    },

    searchArchive(texte, { project_id = null, limit = 30, inclureSensible = true, owner = null } = {}) {
      const brut = typeof texte === 'string' ? texte.trim().slice(0, 300) : '';
      const normalise = titreRecherche(brut);
      if (!normalise) return [];
      const mots = normalise.split(' ').slice(0, 16);
      const titres = all(`
        SELECT NULL AS id, NULL AS uid, t.id AS thread_id, NULL AS role, NULL AS author,
               t.updated_at AS created_at, t.title, t.project_id, t.title AS extrait, t.archive, 'titre' AS correspondance
        FROM threads t JOIN projects p ON p.id = t.project_id
        WHERE (? IS NULL OR t.project_id = ?) AND (? IS NULL OR p.owner_id = ?)
          AND ${porteeRecherche(inclureSensible)}
          AND ${mots.map(() => 'instr(titre_recherche(t.title), ?) > 0').join(' AND ')}
        ORDER BY titre_recherche(t.title) = ? DESC, t.updated_at DESC, t.id LIMIT ?`,
      project_id, project_id, owner, owner, ...mots, normalise, limit);
      const vus = new Set(titres.map(t => t.thread_id));
      const requete = brut.split(/\s+/).map(w => `"${w.replace(/"/g, '')}"`).join(' ');
      const messages = api.search(requete, { project_id, limit, inclureSensible, owner }).filter(m => !vus.has(m.thread_id));
      return [...titres, ...messages].slice(0, limit);
    },

    clearProviderSession(thread_id, provider) { db.prepare(`DELETE FROM provider_sessions WHERE thread_id = ? AND provider = ?`).run(thread_id, provider); },
    getProviderSession(thread_id, provider) { return one(`SELECT * FROM provider_sessions WHERE thread_id = ? AND provider = ?`, thread_id, provider); },
    setProviderSession(thread_id, provider, session_id, last_message_id) {
      run(`INSERT INTO provider_sessions(thread_id, provider, session_id, last_message_id) VALUES (?, ?, ?, ?)
           ON CONFLICT(thread_id, provider) DO UPDATE SET session_id = excluded.session_id, last_message_id = excluded.last_message_id`,
        thread_id, provider, session_id, last_message_id);
    },

    // ---------- Tâches ----------
    listTasks(project_id) {
      return project_id
        ? all(`SELECT * FROM tasks WHERE project_id = ? ORDER BY etat IN ('fait','annule'), id DESC`, project_id)
        : all(`SELECT * FROM tasks ORDER BY id DESC LIMIT 200`);
    },
    getTask(id) { return one(`SELECT * FROM tasks WHERE id = ?`, id); },
    createTask({ project_id, titre, consigne, origine = 'proprio', max_essais = 3, thread_id = null, role = null, depend_de = null }) {
      const t = now();
      const r = run(`INSERT INTO tasks(project_id, thread_id, titre, consigne, origine, max_essais, role, depend_de, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        project_id, thread_id, titre, consigne, origine, max_essais, role, depend_de, t, t);
      return api.getTask(r.lastInsertRowid);
    },
    updateTask(id, f) {
      for (const k of ['etat', 'essais', 'verdict', 'thread_id', 'titre', 'consigne', 'max_essais'])
        if (k in f) run(`UPDATE tasks SET ${k} = ? WHERE id = ?`, k === 'verdict' && f[k] && typeof f[k] !== 'string' ? JSON.stringify(f[k]) : f[k], id);
      run(`UPDATE tasks SET updated_at = ? WHERE id = ?`, now(), id);
      return api.getTask(id);
    },

    // ---------- Boîte aux lettres ----------
    sendMail({ from_project, from_thread = null, to_project, texte }) {
      const r = run(`INSERT INTO mailbox(from_project, from_thread, to_project, texte, created_at) VALUES (?, ?, ?, ?, ?)`, from_project, from_thread, to_project, texte, now());
      return one(`SELECT * FROM mailbox WHERE id = ?`, r.lastInsertRowid);
    },
    inbox(project_id, { onlyUnread = false } = {}) {
      return all(`SELECT * FROM mailbox WHERE to_project = ? ${onlyUnread ? 'AND lu = 0' : ''} ORDER BY id DESC LIMIT 100`, project_id);
    },
    markRead(project_id) { run(`UPDATE mailbox SET lu = 1 WHERE to_project = ?`, project_id); },
    unreadCounts() { return Object.fromEntries(all(`SELECT to_project, COUNT(*) n FROM mailbox WHERE lu = 0 GROUP BY to_project`).map(r => [r.to_project, r.n])); },

    // ---------- Journal des exécutions ----------
    addRun(r) {
      // Claude rapporte des cumuls sur la session reprise (coût et tokens par modèle, sous-agents compris) : on enregistre
      // ce TOUR, par différence avec le tour précédent de la même session.
      let deltaModeles = null;
      if (r.session_id && (r.cost_equiv_usd != null || r.model_usage_session)) {
        const prec = one(`SELECT cout_session, model_usage_session FROM runs WHERE session_id = ? AND (cout_session IS NOT NULL OR model_usage_session IS NOT NULL) ORDER BY id DESC LIMIT 1`, r.session_id);
        if (r.cost_equiv_usd != null) r = { ...r, cout_session: r.cost_equiv_usd, cost_equiv_usd: prec?.cout_session != null && r.cost_equiv_usd >= prec.cout_session ? +(r.cost_equiv_usd - prec.cout_session).toFixed(6) : r.cost_equiv_usd };
        if (r.model_usage_session) {
          let p = null; try { p = prec?.model_usage_session ? JSON.parse(prec.model_usage_session) : null; } catch {}
          deltaModeles = deltaParModele(p ? depuisModelUsage(p) : null, depuisModelUsage(r.model_usage_session));
          const t = sommer(deltaModeles);
          if (t.neufs + t.cache_lu + t.cache_ecrit + t.sortie > 0) r = { ...r, neufs: t.neufs, input_tokens: t.neufs + t.cache_lu + t.cache_ecrit, cache_tokens: t.cache_lu, cache_ecrit: t.cache_ecrit, output_tokens: t.sortie };
        }
      }
      if (r.neufs == null && r.input_tokens != null) r = { ...r, neufs: Math.max(0, r.input_tokens - (r.cache_tokens || 0) - (r.cache_ecrit || 0)) };
      const res = run(`INSERT INTO runs(thread_id, project_id, task_id, kind, provider, model, niveau, incognito, input_tokens, output_tokens, cost_equiv_usd, duree_ms, ok, erreur, started_at, cache_tokens)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        r.thread_id ?? null, r.project_id ?? null, r.task_id ?? null, r.kind, r.provider, r.model ?? null, r.niveau ?? null, r.incognito ? 1 : 0,
        r.input_tokens ?? null, r.output_tokens ?? null, r.cost_equiv_usd ?? null, r.duree_ms ?? null, r.ok === false ? 0 : 1, r.erreur ?? null, r.started_at || now(), r.cache_tokens ?? null);
      const id = res.lastInsertRowid;
      run(`UPDATE runs SET cache_ecrit = ?, modele_exact = ?, parent_thread_id = ?, session_id = ?, cout_session = ?, neufs = ?, contexte_tokens = ?, model_usage_session = ?, arret = ? WHERE id = ?`,
        r.cache_ecrit ?? null, r.modele_exact ?? null, r.parent_thread_id ?? null, r.session_id ?? null, r.cout_session ?? null, r.neufs ?? null, r.contexte_tokens ?? null,
        r.model_usage_session ? JSON.stringify(r.model_usage_session) : null, r.arret ?? null, id);
      if (r.difficulte) run(`UPDATE runs SET difficulte = ? WHERE id = ?`, String(r.difficulte).slice(0, 20), id);
      if (r.modele_demande != null || r.modele_preuve != null) run(`UPDATE runs SET modele_demande = ?, modele_preuve = ? WHERE id = ?`, r.modele_demande ?? null, r.modele_preuve ? JSON.stringify(r.modele_preuve) : null, id);
      // fini_at toujours rempli (03/12, souci 12 : les runs de vérification en échec restaient « fini_at null », comme en
      // cours) : la fin donnée, sinon début + durée, sinon maintenant (addRun est appelé à la fin du run).
      const debutMs = Date.parse(r.started_at || '');
      const fini = r.fini_at || (Number.isFinite(debutMs) && r.duree_ms != null && Number.isFinite(Number(r.duree_ms)) ? new Date(debutMs + Number(r.duree_ms)).toISOString() : now());
      run(`UPDATE runs SET ttft_ms = ?, premier_evt = ?, fini_at = ? WHERE id = ?`, r.ttft_ms ?? null, r.premier_evt ?? null, fini, id);
      // Une ligne par appel d'API (principal et sous-agents), avec le fil, la tâche et le fil parent ; coût réparti.
      const appels = repartirCout((r.appels || []).map(a => ({ ...a })), deltaModeles);
      for (const a of appels) run(`INSERT INTO appels_api(run_id, rang, modele, neufs, cache_lu, cache_ecrit, sortie, outils, at, thread_id, task_id, parent_thread_id, agent, parent_tool_use_id, message_api, cout_usd, cache_ecrit_1h) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, a.rang, a.modele, a.neufs, a.cache_lu, a.cache_ecrit, a.sortie, (a.outils || []).join(','), a.at, r.thread_id ?? null, r.task_id ?? null, r.parent_thread_id ?? null, a.agent || 'principal', a.parent_tool_use_id ?? null, a.id ?? null, a.cout_usd ?? null, a.cache_ecrit_1h ?? null);
      return id;
    },
    listRuns({ project_id = null, limit = 100 } = {}) {
      return project_id ? all(`SELECT * FROM runs WHERE project_id = ? ORDER BY id DESC LIMIT ?`, project_id, limit) : all(`SELECT * FROM runs ORDER BY id DESC LIMIT ?`, limit);
    },
    usageSince(provider, sinceIso) {
      return one(`SELECT COUNT(*) runs, COALESCE(SUM(input_tokens),0) input_tokens, COALESCE(SUM(output_tokens),0) output_tokens, COALESCE(SUM(cost_equiv_usd),0) cost
                  FROM runs WHERE provider = ? AND started_at >= ?`, provider, sinceIso);
    },
    addQuotaSnapshot(provider, data) { run(`INSERT INTO quota_snapshots(provider, data, at) VALUES (?, ?, ?)`, provider, JSON.stringify(data), now()); },
    lastQuotaSnapshot(provider) {
      const r = one(`SELECT * FROM quota_snapshots WHERE provider = ? ORDER BY at DESC LIMIT 1`, provider);
      return r ? { ...JSON.parse(r.data), at: r.at } : null;
    },
  };
  return api;
}
