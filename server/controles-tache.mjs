import { resolve } from 'node:path';
import { empreinteGit } from './fin-fiable.mjs';

// Déduire uniquement des contrôles identifiés dans la consigne et des résultats d'outils du serveur.
const COMMANDE_CONTROLE = /^(?:node(?: --[\w=-]+)* (?:[\w./-]*test[\w./-]*\.[cm]?js)|node --test(?: [\w./*-]+)*|node --check [\w./-]+|npm (?:run )?test(?: --silent)?|npm run (?:test:[\w:-]+|lint|typecheck|check)(?: --silent)?|npx (?:vitest|jest)(?: [\w./-]+)*|(?:python3? -m )?pytest(?: [\w./-]+)*|go test(?: [\w./-]+)*|cargo test(?: [\w./-]+)*|make test|(?:ba)?sh [\w./-]*test[\w./-]*\.sh)$/;
const OUTIL_COMMANDE = /^(?:bash|powershell|shell|execute_command|run_command|commande|mcp__[\w-]+__commande)$/i;
const OUTIL_ECRITURE = /(?:^|__)(?:Write|Edit|MultiEdit|NotebookEdit|apply_patch|fileChange|file_change|ecrire_fichier|modifier_fichier)$/i;
const CORRECTION = /(?:^|[.!?;]\s+|\b(?:puis|ensuite|then)\s+)(?:corrige[rz]?|répare[rz]?|fix|rends? les tests verts)\b/im;
const ROUGE_ATTENDU = /(?:échec attendu|rouge attendu|doit échouer|expected failure|should fail)/i;
const CONTROLE_EXPLICITE = /(?:exécute[rz]?|lance[rz]?|relance[rz]?|rerun|run|execute|rejoue[rz]?|fais tourner|faites tourner|doivent (?:être lancés|être exécutés)|obligatoires?)\b/i;
const NEGATION = /\b(?:sans|ne|n['’]|non|no|not|never|avoid|évite[rz]?)\b|n['’](?=\p{L})/iu;

export function commandeControleTache(valeur) {
  let commande = String(valeur ?? '').trim();
  if (commande.length > 240) return null;
  // Les événements Codex peuvent inclure le lanceur du shell autour de la commande réellement passée.
  const enveloppe = commande.match(/^(?:[\w/.-]*\/(?:ba)?sh|(?:ba)?sh)\s+-lc\s+(['"])(.+)\1$/);
  const powershell = commande.match(/^(?:"[^"]*[\\/](?:pwsh|powershell)\.exe"|[\w/\\.:-]*(?:pwsh|powershell)(?:\.exe)?)(?:\s+-(?:NoLogo|NoProfile|NonInteractive))*\s+-Command\s+(['"])(.+)\1$/i);
  if (enveloppe || powershell) commande = (enveloppe || powershell)[2];
  commande = commande.replace(/\s+2>&1$/, '').replace(/[ \t]+/g, ' ');
  if (!COMMANDE_CONTROLE.test(commande)) return null;
  return commande.replace(/^npm run test\b/, 'npm test').replace(/^npm test --silent$/, 'npm test');
}

export function controlesDemandes(consigne) {
  const origine = String(consigne ?? '').split(/\n## Résultat de l'étape précédente \(/, 1)[0];
  const commandes = new Set();
  let generique = false;
  const rougesAttendus = new Set();
  let diagnostic = false;
  for (const phrase of origine.split(/\r?\n|(?<=[.!?;])\s+/)) {
    const action = CONTROLE_EXPLICITE.exec(phrase);
    if (!action || NEGATION.test(phrase.slice(0, action.index))) continue;
    const identifies = Array.from(phrase.matchAll(/\x60([^\x60]+)\x60/g), m => commandeControleTache(m[1])).filter(Boolean);
    const simple = phrase.match(/\b(?:exécute[rz]?|lance[rz]?|relance[rz]?|run|execute|rejoue[rz]?)\s+(.+?)(?:\s+:\s+.*|[.!]?)\s*$/i);
    const sansCode = simple && commandeControleTache(simple[1]);
    if (sansCode) identifies.push(sansCode);
    for (const commande of identifies) commandes.add(commande);
    if (ROUGE_ATTENDU.test(phrase) && !CORRECTION.test(origine)) {
      for (const commande of identifies) rougesAttendus.add(commande);
      if (!identifies.length) diagnostic = true;
    }
    if (!identifies.length && /\b(?:tests?|pytest|vitest|jest)\b/i.test(phrase)) generique = true;
  }
  return { commandes: [...commandes].sort(), generique, rougesAttendus, diagnostic };
}

function dossierNormalise(dossier) {
  const absolu = resolve(dossier);
  return process.platform === 'win32' ? absolu.toLowerCase() : absolu;
}

function versionTravail(dossier) {
  const git = empreinteGit(dossier);
  return git ? git.head + ':' + git.etat : null;
}

export function bilanControlesTache(consigne, traces, dossier, version = null) {
  const demandes = controlesDemandes(consigne);
  const local = traces.filter(t => t.dossier === dossier);
  const diagnosticUnique = demandes.diagnostic && local.length === 1;
  const rouges = local.filter(t => t.ok === 0 && !diagnosticUnique && !demandes.rougesAttendus.has(t.commande))
    .map(t => t.commande).sort();
  const attendus = local.filter(t => t.ok === 0 && !rouges.includes(t.commande))
    .map(t => t.commande).sort();
  const observees = new Set(local.filter(t => t.ok === 0 || (t.ok === 1 && t.version === version)).map(t => t.commande));
  const manquants = demandes.commandes.filter(commande => !observees.has(commande));
  const nonExecute = demandes.generique && !observees.size;
  const manque = [
    ...rouges.map(commande => 'Corrige puis relance le test en échec : ' + commande),
    ...manquants.map(commande => 'Exécute le contrôle obligatoire sur la version actuelle : ' + commande),
    ...(nonExecute ? ['Exécute les tests explicitement demandés sur la version actuelle et relève leur résultat.'] : []),
  ];
  return { rouges, attendus, manquants, nonExecute, manque };
}

export function createControlesTache(raw) {
  raw.exec('CREATE TABLE IF NOT EXISTS task_test_results (' +
    ' task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, dossier TEXT NOT NULL,' +
    ' commande TEXT NOT NULL, ok INTEGER NOT NULL, version TEXT, PRIMARY KEY (task_id, dossier, commande))');
  const noter = raw.prepare('INSERT INTO task_test_results (task_id, dossier, commande, ok, version) VALUES (?, ?, ?, ?, ?)' +
    ' ON CONFLICT (task_id, dossier, commande) DO UPDATE SET ok = excluded.ok, version = excluded.version');
  const lire = raw.prepare('SELECT dossier, commande, ok, version FROM task_test_results WHERE task_id = ? AND dossier = ?');
  const invalider = raw.prepare('UPDATE task_test_results SET ok = 2 WHERE task_id = ? AND dossier = ? AND ok = 1');
  return {
    noter({ tache, dossier, dirOutil, consigne, outil, commande, resultat }) {
      if (!tache || !dossier || typeof resultat.error !== 'boolean') return;
      if (resultat.error && /Garde Jacquard|requires approval|bac à sable indisponible/i.test(resultat.text ?? '')) return;
      const cwd = dossierNormalise(dossier);
      if (dirOutil != null && (typeof dirOutil !== 'string' || dossierNormalise(resolve(dossier, dirOutil)) !== cwd)) return;
      if (OUTIL_ECRITURE.test(outil ?? '')) {
        invalider.run(tache, cwd);
        return;
      }
      if (!OUTIL_COMMANDE.test(outil ?? '')) return;
      const cle = commandeControleTache(commande);
      if (!cle) return;
      const demandes = resultat.error ? null : controlesDemandes(consigne);
      const empreinteNecessaire = demandes && (demandes.generique || demandes.commandes.includes(cle));
      noter.run(tache, cwd, cle, Number(!resultat.error), empreinteNecessaire ? versionTravail(cwd) : null);
    },
    bilan(tache, dossier) {
      const cwd = dossierNormalise(dossier);
      const traces = lire.all(tache.id, cwd);
      const version = traces.some(t => t.ok === 1 && t.version != null) ? versionTravail(cwd) : null;
      return bilanControlesTache(tache.consigne, traces, cwd, version);
    },
  };
}
