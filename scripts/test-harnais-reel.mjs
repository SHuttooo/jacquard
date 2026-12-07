// Problèmes relevés en usage réel le 01/12/2026 (chantier/harnais-reel) : un test par défaut constaté.
//   1. Schémas Mermaid sans texte dans le PNG (oral d'anglais) : étiquettes HTML que rsvg-convert ne dessine pas.
//   2. Routine Suivi : la réponse remplacée (elle citait du N3) annonçait « 0 N1 libre, 0 N2 perso » alors que 56 faits
//      avaient été rangés ; le vérificateur a relancé deux fois la tâche pour ce faux zéro.
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 600)}` : ''); } };
const titre = t => console.log(`\n== ${t}`);

titre('1. Mermaid : étiquettes en texte SVG');
{
  const { mermaidTexteSvg } = await imp('atelier-medias.mjs');
  const src = 'flowchart LR\n  A[Caméra] --> B[Marqueurs]';
  const r = mermaidTexteSvg(src);
  vrai(r.startsWith('%%{init:') && /"htmlLabels": false/.test(r) && r.endsWith(src), 'directive init ajoutée en tête, source intacte', r);
  const theme = "%%{init: {'theme':'base'}}%%\n" + src;
  vrai(mermaidTexteSvg(theme).endsWith(theme), 'le thème de l’agent est gardé (Mermaid fusionne les init)');
  const choisi = "%%{init: {'flowchart': {'htmlLabels': true}}}%%\n" + src;
  vrai(mermaidTexteSvg(choisi) === choisi, 'htmlLabels déjà choisi par l’agent : rien n’est ajouté');
  vrai(mermaidTexteSvg('') === '' && mermaidTexteSvg('   ') === '   ', 'source vide : inchangée (Kroki répond l’erreur habituelle)');
}

titre('2. Routine Suivi : compte de la réponse remplacée');
{
  const { compterNiveaux, phraseCompte, citeN3 } = await imp('prive.mjs');
  const rep = 'Journal mis à jour.\n- [N3 privé] fait masqué\n\n56 faits N1/N2 ajoutés, 4 propositions, 12 faits privés rangés dans _prive.';
  vrai(citeN3(rep), 'la réponse cite du N3 (elle sera remplacée)');
  let n = compterNiveaux(rep);
  vrai(n.N12 === 56 && n.N3 === 12, '« 56 faits N1/N2 ajoutés » lu comme 56 faits N1/N2', JSON.stringify(n));
  vrai(/56 faits N1\/N2/.test(phraseCompte(n)) && !/\b0 N1/.test(phraseCompte(n)), `phrase : « ${phraseCompte(n)} »`);
  n = compterNiveaux('Compte : N1 : 30, N2 : 9.\n12 faits privés rangés dans _prive');
  vrai(n.N1 === 30 && n.N2 === 9 && n.N3 === 12, 'forme « N1 : 30, N2 : 9 »', JSON.stringify(n));
  n = compterNiveaux('- [N1 libre] a\n- [N2 perso] b\n- [N1] c\n- [N3] d');
  vrai(n.N1 === 2 && n.N2 === 1 && n.N3 === 1 && n.annonce, 'lignes marquées : comptées comme avant', JSON.stringify(n));
  n = compterNiveaux('- [N3 privé] seul fait du jour');
  vrai(!n.annonce && /non annoncé/.test(phraseCompte(n)) && !/\b0 N1/.test(phraseCompte(n)), `rien d’annoncé : jamais « 0 N1 » (« ${phraseCompte(n)} »)`);
  n = compterNiveaux('3 faits N1, 2 faits N2 ajoutés ; 1 fait privé rangé dans _prive');
  vrai(n.N1 === 3 && n.N2 === 2 && n.N3 === 1, 'forme « 3 faits N1, 2 faits N2 »', JSON.stringify(n));
}

titre('2b. Contrôle de preuve : pas sur une réponse qui se déclare « PAS FINI »');
{
  const { doitVerifier, dernierStatut } = await imp('preuve.mjs');
  const th = { kind: 'fil', parent_thread_id: 'p' };
  const aveu = "Oui, le résultat est faible. J'ai fait générer le PowerPoint sans modèle de mise en page, ça ressemble à un brouillon.\n\nJe pars sur la 1 ?\n\nStatut : PAS FINI";
  vrai(dernierStatut(aveu) === 'pas_fini' && !doitVerifier({ thread: th, texte: aveu }), 'réponse « Statut : PAS FINI » qui raconte un essai raté : pas de contrôle ni de relance');
  const fini = "J'ai corrigé le calcul et les tests passent (12/12).\n\n**Statut : TERMINÉ**";
  vrai(dernierStatut(fini) === 'termine' && doitVerifier({ thread: th, texte: fini }), '« Statut : TERMINÉ » : toujours contrôlé');
  vrai(doitVerifier({ thread: th, texte: "J'ai corrigé le calcul et les tests passent (12/12)." }), 'sans ligne de statut : contrôlé comme avant');
}

titre('2d. Preuves des fils sans Bash : les sources lues comptent');
{
  const { collecterPreuves } = await imp('preuve.mjs');
  const p = collecterPreuves({ texte: 'Synthèse faite à partir de deux sources.', outils: [
    { name: 'WebFetch', input: { url: 'https://exemple.org/doc' }, result: 'Titre de la page : documentation du robot…' },
    { name: 'mcp__jacquard__telecharger', input: { url: 'https://exemple.org/a.pdf' }, result: '{"ok":true,"fichier":"donnees/telechargements/a.pdf"}' },
    { name: 'mcp_jacquard-fichiers_lire_fichier', input: { chemin: 'notes.md' }, result: '# Notes' },
    { name: 'WebFetch', input: { url: 'https://refuse.org' }, error: true, result: 'refusé' },
  ] });
  const p2 = collecterPreuves({ texte: 'Point 8 ajouté et confirmé au fil Jacquard.', outils: [
    { name: 'Edit', input: { file_path: 'donnees/audit.md', old_string: 'x', new_string: '8. Le coordinateur ne se réveillait pas.' } },
    { name: 'mcp__jacquard__ecrire_a_un_fil', input: { fil: 'abc', texte: 'Point 8 ajouté' }, result: '{"ok":true}' },
  ] });
  vrai(/Actions de Jacquard pendant ce tour \(1\)/.test(p2) && /ecrire_a_un_fil/.test(p2) && /Contenu écrit/.test(p2) && /8\. Le coordinateur/.test(p2), 'message à un autre fil et contenu écrit donnés au vérificateur', p2.slice(-500));
  vrai(/Sources lues pendant ce tour \(3\)/.test(p) && /exemple\.org\/doc/.test(p) && /telecharger/.test(p) && /lire_fichier « notes\.md »/.test(p) && !/refuse\.org/.test(p), 'WebFetch, telecharger et lecture de fichier (Gemini compris) donnés au vérificateur ; appels en erreur exclus', p.slice(-500));
}

titre('2e. Mémoire en arbre : carnet du fil rangé sous son parent');
{
  const { cheminCarnet, blocCarnet } = await imp('carnet.mjs');
  const { mkdtempSync, writeFileSync, mkdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const base = mkdtempSync(join(tmpdir(), 'carnet-'));
  const T = { a: { id: 'aaaaaaaa-1', project_id: 'p' }, b: { id: 'bbbbbbbb-2', project_id: 'p', parent_thread_id: 'aaaaaaaa-1' }, c: { id: 'cccccccc-3', project_id: 'q', parent_thread_id: 'bbbbbbbb-2' } };
  const db = { getThread: id => Object.values(T).find(t => t.id === id) || null };
  const ctx = { db, projectDir: p => join(base, p) };
  vrai(cheminCarnet(ctx, T.b) === join(base, 'p', 'fils', 'aaaaaaaa', 'bbbbbbbb', 'CARNET.md'), 'sous-fil : carnet rangé SOUS le dossier de son fil parent');
  vrai(cheminCarnet(ctx, T.c) === join(base, 'q', 'fils', 'cccccccc', 'CARNET.md'), 'fil lancé dans un autre projet : carnet dans SON projet');
  vrai(cheminCarnet(ctx, { ...T.a, incognito: 1 }) === null, 'incognito : pas de carnet');
  vrai(/\(vide\) Sur un travail de plus d'un tour, crée ce fichier/.test(blocCarnet(ctx, T.a)), 'carnet absent : consigne de le créer, avec son chemin');
  mkdirSync(join(base, 'p', 'fils', 'aaaaaaaa'), { recursive: true });
  writeFileSync(join(base, 'p', 'fils', 'aaaaaaaa', 'CARNET.md'), '# But\nOral d’anglais\n# État\nv5 faite');
  const bb = blocCarnet(ctx, T.b);
  vrai(/carnet_du_fil_parent lecture_seule="oui"/.test(bb) && /Oral d’anglais/.test(bb), 'sous-fil : le début du carnet du parent lui est donné, en lecture seule');
  vrai(/<carnet_du_fil chemin="[^"]*aaaaaaaa[\\/]CARNET\.md">\n# But/.test(blocCarnet(ctx, T.a)), 'carnet existant : redonné tel quel');
}

titre('2f. Sous-projets rangés dans le dossier de leur parent');
{
  const { createContexte } = await imp('contexte.mjs');
  const { mkdtempSync, mkdirSync, existsSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const base = mkdtempSync(join(tmpdir(), 'arbre-'));
  const P = { jacquard: { id: 'jacquard' }, ecoledemo: { id: 'ecoledemo', parent_id: 'jacquard' }, cours: { id: 'cours', parent_id: 'ecoledemo' }, vieux: { id: 'vieux', parent_id: 'ecoledemo' } };
  mkdirSync(join(base, 'vieux'), { recursive: true });
  const ctx = createContexte({ root: base, projetsDir: base, db: { getProject: id => P[id] || null }, getRegles: () => ({}) });
  vrai(ctx.projectDir('ecoledemo') === join(base, 'ecoledemo'), 'projet sous Jacquard : projets/<projet>');
  vrai(ctx.projectDir('cours') === join(base, 'ecoledemo', 'projets', 'cours') && existsSync(join(base, 'ecoledemo', 'projets', 'cours', 'CONTEXTE.md')), 'nouveau sous-projet : créé DANS le dossier de son parent');
  vrai(ctx.projectDir('vieux') === join(base, 'vieux'), 'ancien sous-projet à plat pas encore rangé : son dossier reste utilisé');
}

titre('2c. Banc des rôles : outils de Jacquard vus par Gemini reconnus');
{
  const { jugerRole } = await imp('roles-juge.mjs');
  const r = jugerRole('relecteur', 'x'.repeat(50), { outils: [{ name: 'mcp_jacquard-fichiers_lire_fichier' }] });
  vrai(!r.raisons.some(x => /métier non fait/.test(x)), 'relecteur sur Gemini (mcp_jacquard-fichiers_lire_fichier) : la lecture compte', JSON.stringify(r.raisons));
}

titre('3. Contexte de départ plus léger, sorties d’outils claires');
{
  const { readFileSync } = await import('node:fs');
  const c = readFileSync(join(ROOT, 'server', 'providers', 'claude-cli.mjs'), 'utf8');
  vrai(/CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: '1'/.test(c) && /JACQUARD_SKILLS_CLAUDE === '1'/.test(c), 'agents Claude : skills livrées avec Claude Code retirées (retour arrière JACQUARD_SKILLS_CLAUDE=1)');
  const { nomServeurClaudeAi } = await imp('providers/claude-cli.mjs');
  vrai(nomServeurClaudeAi('claude_ai_Google_Drive') === 'claude.ai Google Drive' && nomServeurClaudeAi('claude_ai_Higgsfield') === 'claude.ai Higgsfield', 'connecteur claude.ai non voulu : nommé comme Claude Code l’attend (deniedMcpServers)');
  vrai(/deniedMcpServers/.test(c) && /--settings', JSON.stringify\(reglages\)/.test(c), 'connecteurs non voulus refusés au chargement (leurs consignes ne remplissent plus le contexte)');
  const { descriptionOutilDocker } = await imp('docker-nas.mjs');
  vrai(/Bancs d'essai/.test(descriptionOutilDocker()) && /jacquard:local/.test(descriptionOutilDocker()), 'docker_nas : un conteneur d’essai de jacquard:local n’est pas présenté comme une alerte');
}

console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
