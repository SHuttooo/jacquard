// Routage de la mémoire (02/12/2026, fix/memoire-routage) : le harnais range les faits, pas le modèle.
// Classement (sans modèle), refus (secret, N3), écriture au bon fichier, doublons, garde-fou après Edit, consignes.
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classerFait, refusFait, dejaConnu, ajouterAuProfil, ajouterAuProjet, texteProfilAvec, fichierGlobal, lignesMalRangees, NOTE_MAL_RANGE } from '../server/memoire-routage.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 600)}` : ''); } };
const ROOT = join(import.meta.dirname, '..');

console.log('Classement');
const G = 'globale', P = 'projet';
const cas = [
  // matériel
  ['PC fixe de l’utilisateur : carte graphique AMD Radeon RX 6800 XT (24 Go de VRAM). Pour les modèles locaux (LM Studio), compter 24 Go ; AMD = ROCm/Vulkan, pas CUDA.', G],
  ["j'ai une RX 6800 XT", G],
  ['L’utilisateur a un Ryzen 5 5600 et 32 Go de RAM', G],
  ['Son téléphone est un Samsung Galaxy S23', G],
  // préférences
  ['L’utilisateur préfère des réponses courtes, sans titres', G],
  ['Il déteste qu’on lui redemande « oui » pour chaque fusion', G],
  // identité / comptes
  ['L’utilisateur est étudiant en 5e année à Ecole Université (M2)', G],
  ['Son compte GitHub perso est utilisateur', G],
  // horaires / habitudes
  ['L’utilisateur joue aux jeux vidéo le soir sur le PC fixe', G],
  ['L’utilisateur a cours le lundi et le mardi matin', G],
  // règle générale
  ['Pour tous les projets : ne jamais lui demander de lancer une commande que le NAS peut faire', G],
  // décisions de code / projet
  ['On a décidé de garder SQLite pour la base des fils (décision du 01/12)', P],
  ['La route /api/sante/profonde rend « degrade » si un fournisseur manque', P],
  ['Le correctif est sur la branche fix/premier-mot, commit efb67a3', P],
  ['Les tests de ce projet passent par scripts/lourd.sh', P],
  ['Piège : `git log` dans le projet montre l’historique du dépôt parent', P],
  ['Le livrable final est donnees/rapport-tp4.docx', P],
  ['Dans ce projet, l’utilisateur préfère des commits en français', P],
  // ambigus
  ['L’utilisateur veut tout en français', G],
  ['Le rapport doit faire 10 pages au maximum', P],
  ['Il faut relancer le serveur après chaque modification du prompt', P],
];
for (const [f, attendu] of cas) { const c = classerFait(f); vrai(c.cible === attendu, `${attendu.padEnd(7)} ← ${f.slice(0, 70)}`, JSON.stringify(c)); }

console.log('Portée explicite');
vrai(classerFait('Le rapport doit faire 10 pages', { portee: 'globale' }).cible === G, 'portée globale suivie');
const cor = classerFait("PC fixe de l’utilisateur : RX 6800 XT", { portee: 'projet' });
vrai(cor.cible === G && cor.corrige, '« projet » demandé pour le matériel de l’utilisateur : corrigé en global (et dit)', JSON.stringify(cor));
vrai(classerFait('Dans ce projet on code en TypeScript', { portee: 'projet' }).cible === P, 'portée projet suivie pour un fait du projet');
vrai(classerFait('PC fixe de l’utilisateur : RX 6800 XT').categorie === 'materiel', 'catégorie matériel');

console.log('Refus');
vrai(/Vaultwarden/.test(refusFait('Le mot de passe du NAS est hunter2') || ''), 'mot de passe refusé');
vrai(/Vaultwarden/.test(refusFait('Sa carte : 4970 1234 5678 9012') || ''), 'numéro de carte refusé');
vrai(/ranger_fait_prive/.test(refusFait('L’utilisateur voit un psychologue le jeudi') || ''), 'N3 → ranger_fait_prive');
vrai(refusFait('La route /api/sante/profonde rend degrade') === null, 'la route « sante » n’est pas prise pour du N3');
vrai(refusFait('Qwen tourne à 14 tokens par seconde') === null, '« tokens » n’est pas un secret');

console.log('Écriture et doublons');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-memoire-routage-'));
try {
  const prof = join(dir, 'profil.md');
  writeFileSync(prof, "# Profil\n\n## 7. Compétences\nMatériel : PC fixe AMD Radeon RX 6800 XT (24 Go), Ryzen 5 5600, 32 Go ; pas de NVIDIA.\n\n## 8. Comment il travaille\nVite.\n");
  const r1 = ajouterAuProfil(prof, "j'ai une RX 6800 XT", { categorie: 'materiel' });
  vrai(r1.deja && /6800 XT/.test(r1.ligne), 'la 6800 XT déjà au profil : rien ajouté (pas de doublon)', JSON.stringify(r1));
  const r2 = ajouterAuProfil(prof, 'L’utilisateur a un écran Samsung Odyssey G7 de 27 pouces', { categorie: 'materiel', source: 'fil x', date: '2026-12-02' });
  const t2 = readFileSync(prof, 'utf8');
  vrai(!r2.deja && /## Retenu par Jacquard/.test(t2) && /- 2026-12-02 \[matériel\] l’utilisateur a un écran Samsung Odyssey G7/.test(t2), 'nouveau fait : section « Retenu par Jacquard » créée, ligne datée et étiquetée', t2);
  ajouterAuProfil(prof, 'L’utilisateur préfère des réponses courtes', { categorie: 'preferences', date: '2026-12-02' });
  const t3 = readFileSync(prof, 'utf8');
  vrai(t3.match(/## Retenu par Jacquard/g).length === 1 && /Odyssey[^\n]*\n- 2026-12-02 \[préférence\]/.test(t3), 'deuxième fait : même section, à la suite', t3);
  vrai(/## 7\. Compétences\nMatériel : PC fixe/.test(t3) && /## 8\. Comment il travaille\nVite\./.test(t3), 'le reste du profil est intact');
  vrai(ajouterAuProfil(prof, 'L’utilisateur préfère des réponses courtes').deja, 'même fait redit : pas de doublon');
  const t4 = texteProfilAvec('# P\n## Retenu par Jacquard\n- a\n\n## Après\nx\n', '- b');
  vrai(/- a\n- b\n\n## Après/.test(t4), 'section au milieu : ligne ajoutée à la fin de la section, avant la suivante', t4);
  const mem = join(dir, 'memoire.md');
  const p1 = ajouterAuProjet(mem, 'On garde SQLite pour la base des fils', { date: '2026-12-02' });
  const tm = readFileSync(mem, 'utf8');
  vrai(/^# Mémoire du projet/.test(tm) && /- 2026-12-02 : On garde SQLite/.test(tm) && p1.fichier === mem, 'fait de projet : en bas de memoire.md (créé si absent)', tm);
  vrai(ajouterAuProjet(mem, 'On garde SQLite pour la base des fils').deja, 'fait de projet redit : pas de doublon');
  vrai(dejaConnu('RX 6800 XT', 'RX 6800 XT : ROCm 6.2 installé') === null, 'même carte mais fait nouveau (ROCm 6.2) : pas pris pour un doublon');
  vrai(fichierGlobal(['/mnt/nas/Suivi/CLAUDE.md', '/mnt/nas/Suivi/profil.md']) === '/mnt/nas/Suivi/profil.md', 'mémoire globale = Suivi/profil.md');
} finally { rmSync(dir, { recursive: true, force: true }); }

console.log('Garde-fou après Edit de memoire.md');
const l1 = lignesMalRangees('/mnt/nas/Projets/jacquard/projets/jacquard/memoire.md', '- 2026-12-02 : PC fixe de l’utilisateur : carte graphique AMD Radeon RX 6800 XT (24 Go de VRAM).');
vrai(l1.length === 1 && /Retire-la/.test(NOTE_MAL_RANGE(l1)) && /memoriser/.test(NOTE_MAL_RANGE(l1)), 'ligne de matériel dans memoire.md : signalée, avec la marche à suivre', JSON.stringify(l1));
vrai(lignesMalRangees('/x/projets/a/memoire.md', '- 2026-12-02 : on garde la branche next pour les tests').length === 0, 'fait de projet dans memoire.md : rien à signaler');
vrai(lignesMalRangees('/x/projets/a/notes.md', '- PC fixe de l’utilisateur : RX 6800 XT').length === 0, 'autre fichier : non concerné');

{
  const { spawnSync } = await import('node:child_process');
  const h = (ev) => spawnSync(process.execPath, [join(ROOT, 'server', 'apres-outil.mjs')], { input: JSON.stringify(ev), encoding: 'utf8', timeout: 8000 });
  const r1 = h({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: '/x/projets/jacquard/memoire.md', old_string: '- a', new_string: '- a\n- 2026-12-02 : PC fixe de l’utilisateur : carte graphique AMD Radeon RX 6800 XT (24 Go de VRAM).' } });
  let j = null; try { j = JSON.parse(r1.stdout); } catch {}
  vrai(r1.status === 0 && /mémoire GLOBALE/.test(j?.hookSpecificOutput?.additionalContext || '') && /6800/.test(j.hookSpecificOutput.additionalContext), 'crochet réel : Edit de memoire.md avec un fait sur l’utilisateur → note à l’agent', r1.stdout + r1.stderr);
  const r2 = h({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: '/x/projets/jacquard/memoire.md', old_string: '- a', new_string: '- a\n- 2026-12-02 : la branche next sert aux tests' } });
  vrai(r2.status === 0 && r2.stdout === '', 'crochet réel : fait de projet → rien', r2.stdout);
}
console.log('Câblage et consignes');
const src = f => readFileSync(join(ROOT, f), 'utf8');
vrai(/name: 'memoriser'/.test(src('server/mcp.mjs')) && (src('server/mcp.mjs').match(/'memoriser'/g) || []).length >= 3, 'outil memoriser déclaré (MCP) et donné aux fils et au coordinateur');
vrai(/case 'memoriser':/.test(src('server/routes-agents.mjs')) && /classerFait\(fait/.test(src('server/routes-agents.mjs')), 'route memoriser : classement par le serveur');
vrai(/CONSIGNE_MEMORISER/.test(src('server/contexte.mjs')) && !/ajoute-le en bas de memoire\.md/.test(src('server/contexte.mjs')), 'consigne des agents : memoriser, plus « ajoute en bas de memoire.md »');
vrai(/memoriser/.test(src('prompts/jacquard.md')), 'consigne du coordinateur : memoriser');
vrai(/memoriser/.test(src('prompts/roles/documentaliste/consigne.md')) && /memoriser/.test(src('prompts/roles/documentaliste/role.yaml')), 'rôle documentaliste : consigne et outil');
vrai(/Edit\|MultiEdit\|Write/.test(src('server/runner.mjs').match(/MATCHER_APRES_OUTIL = '[^']+'/)?.[0] || ''), 'crochet après outil branché sur Edit/Write');
vrai(/ memoriser /.test(src('server/garde.mjs')), 'garde : memoriser connu (noyau)');

console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
