// Défauts de vérification du 03/12 (rapport du test réel, soucis 12 et 13), sans modèle ni réseau (faux fournisseurs,
// faux binaire Codex, dépôts git jetables) :
//  12. la vérification par Codex lançait « codex … -C undefined » (appel sans dossier) → « No such file or directory » ;
//      un moteur absent ou en échec doit se VOIR dans le fil, et le run en échec a sa fin (fini_at).
//  13. le vérificateur jugeait une branche « introuvable » (id du fil pris pour un hash) et un .credentials.json
//      « modifié » (artefact du bac à sable) : preuves git lues par le serveur, nom complet de la branche, fichiers
//      masqués par le bac ignorés, état du chantier joint.
// Usage : node --no-warnings scripts/test-verif-transition.mjs
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, chmodSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 800)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-verif-transition-'));

const { createPreuve, ligneIndisponible, ligneBadgeComplete, raisonCourte, dossierControle } = await imp('preuve.mjs');
const { createCodexCli, dossierCodex, erreurCodexClaire } = await imp('providers/codex-cli.mjs');
const { openDb } = await imp('db.mjs');

try {
  // ------------------------------------------------------------ 12. Codex : jamais « -C » sans dossier existant
  const d0 = dossierCodex(undefined);
  check('12 : sans cwd, dossierCodex crée un dossier temporaire vide qui existe', d0.temporaire && existsSync(d0.dir), JSON.stringify(d0));
  rmSync(d0.dir, { recursive: true, force: true });
  const d1 = dossierCodex(tmp);
  check('12 : cwd existant gardé tel quel', d1.dir === tmp && !d1.temporaire);
  const d2 = dossierCodex(join(tmp, 'absent'));
  check('12 : cwd inexistant → dossier temporaire (jamais un chemin absent)', d2.temporaire && existsSync(d2.dir) && d2.dir !== join(tmp, 'absent'));
  rmSync(d2.dir, { recursive: true, force: true });

  // Faux binaire Codex : écrit en JSON le dossier de travail et la valeur passée après -C.
  const fb = join(tmp, 'faux-codex'); mkdirSync(fb);
  writeFileSync(join(fb, 'codex.mjs'), `const a = process.argv.slice(2); const i = a.indexOf('-C');
let entree = ''; process.stdin.on('data', d => entree += d); process.stdin.on('end', () => {
  const vu = { cwd: process.cwd(), C: i >= 0 ? a[i + 1] : null };
  if (vu.C === 'undefined' || (vu.C && !require('fs').existsSync(vu.C))) { process.stderr.write('Error: No such file or directory (os error 2)'); process.exit(1); }
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'VU ' + JSON.stringify(vu) } }));
  console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }));
});`.replace('require(\'fs\')', 'process.getBuiltinModule(\'fs\')'));
  let bin;
  if (process.platform === 'win32') { bin = join(fb, 'codex.cmd'); writeFileSync(bin, `@"${process.execPath}" "%~dp0codex.mjs" %*\r\n`); }
  else { bin = join(fb, 'codex'); writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/codex.mjs" "$@"\n`); chmodSync(bin, 0o755); }
  const codex = createCodexCli({ id: 'codex', type: 'codex-cli', commande: bin, modele_defaut: 'faux-modele' });
  let texte = '', err = null;
  try { for await (const ev of codex.chat({ prompt: 'contrôle', systemPrompt: 'sys', model: 'faux-modele', agent: {} })) if (ev.type === 'text') texte += ev.text; } catch (e) { err = e; }
  const vu = (() => { try { return JSON.parse(texte.replace(/^VU /, '')); } catch { return null; } })();
  check('12 : codex.chat SANS cwd ne passe plus « -C undefined » (dossier réel)', !err && vu && vu.C && vu.C !== 'undefined', err?.message || texte);
  check('12 : le dossier temporaire du repli est supprimé après l\'appel', vu && !existsSync(vu.C), vu?.C);
  texte = ''; err = null;
  try { for await (const ev of codex.chat({ prompt: 'contrôle', systemPrompt: 'sys', model: 'faux-modele', cwd: tmp, agent: {} })) if (ev.type === 'text') texte += ev.text; } catch (e) { err = e; }
  check('12 : codex.chat avec un cwd existant le garde (-C <cwd>)', !err && texte.includes(JSON.stringify(tmp).slice(1, -1)), err?.message || texte);
  check('12 : le cwd donné n\'est jamais supprimé', existsSync(tmp));

  const absent = createCodexCli({ id: 'codex', type: 'codex-cli', commande: join(tmp, 'pas-de-codex', 'codex') });
  err = null; try { for await (const _ of absent.chat({ prompt: 'x', systemPrompt: 's', agent: {} })) {} } catch (e) { err = e; }
  check('12 : binaire absent → message clair « Codex CLI introuvable »', /Codex CLI introuvable/.test(err?.message || ''), err?.message);
  check('12 : erreur ENOENT au lancement → message clair', /introuvable/.test(erreurCodexClaire(new Error('/usr/local/bin/codex a quitté avec le code -1 : Error: spawn /usr/local/bin/codex ENOENT'), '/usr/local/bin/codex')));
  check('12 : raisonCourte(ENOENT) = « binaire introuvable »', raisonCourte(new Error('spawn codex ENOENT')) === 'binaire introuvable (ENOENT)');

  // ------------------------------------------------------------ 12. verifier : moteurs en échec visibles, cwd sûr
  const db = openDb(join(tmp, 'v.db'));
  const projet = db.raw.prepare(`SELECT id FROM projects LIMIT 1`).get()?.id || 'jacquard';
  const thread = { id: 't-verif', project_id: projet, parent_thread_id: null, incognito: 0 };
  db.getProject = db.getProject || (() => ({ id: projet }));
  const recus = [];
  const faux = (id, { statut = { ok: true }, chat }) => ({ id, type: `${id}-cli`, supportsHistory: false, status: async () => statut, chat: async function* (o) { recus.push({ id, cwd: o.cwd }); yield* chat(o); } });
  const enPanne = faux('codex', { chat: async function* () { throw new Error('/usr/local/bin/codex a quitté avec le code 1 : Error: No such file or directory (os error 2)'); } });
  const absentP = faux('antigravity', { statut: { ok: false, detail: 'agy introuvable' }, chat: async function* () {} });
  const bon = faux('claude', { chat: async function* () { yield { type: 'text', text: 'VÉRIFIÉ\nManque : rien' }; yield { type: 'done', usage: {} }; } });
  const fabrique = byId => createPreuve({ db, getProviders: () => ({ byId }), resolveChain: s => { const [id, model = ''] = s.split(':'); return [{ provider: byId[id], model }]; }, disponible: p => p.status() });
  const P1 = fabrique({ codex: enPanne, antigravity: absentP });
  const v1 = await P1.verifier({ thread, consigne: 'demande', reponse: 'C\'est fait.', preuves: '## Git', modeles: ['antigravity:flash', 'codex:'] });
  check('12 : aucun moteur n\'a pu conclure → { indisponible } (plus de null silencieux)', Array.isArray(v1?.indisponible) && v1.indisponible.length === 2, JSON.stringify(v1));
  check('12 : raisons courtes par moteur (agy introuvable, codex en erreur)', /introuvable/.test(v1?.indisponible?.[0]?.raison) && /No such file/.test(v1?.indisponible?.[1]?.raison || ''), JSON.stringify(v1));
  const l = ligneIndisponible(v1.indisponible);
  check('12 : ligne du fil « Vérification codex indisponible : … »', /Vérification codex indisponible : /.test(l) && /Vérification antigravity flash indisponible/.test(l), l);
  check('12 : le contrôleur reçoit TOUJOURS un dossier de travail existant', recus.length && recus.every(r => r.cwd && existsSync(r.cwd)) && recus[0].cwd === dossierControle(), JSON.stringify(recus));
  const run = db.raw.prepare(`SELECT ok, fini_at, erreur FROM runs WHERE kind = 'verification' AND provider = 'codex' ORDER BY id DESC LIMIT 1`).get();
  check('12 : run de vérification en échec : ok 0 et fini_at rempli', run && run.ok === 0 && !!run.fini_at, JSON.stringify(run));
  db.addRun({ thread_id: thread.id, project_id: projet, kind: 'verification', provider: 'x', model: 'm', ok: false, erreur: 'e', duree_ms: 1000, started_at: '2026-12-03T13:42:59.000Z' });
  const run2 = db.raw.prepare(`SELECT fini_at FROM runs ORDER BY id DESC LIMIT 1`).get();
  check('12 : db.addRun sans fini_at → début + durée', run2?.fini_at === '2026-12-03T13:43:00.000Z', JSON.stringify(run2));

  const P2 = fabrique({ codex: enPanne, claude: bon });
  const v2 = await P2.verifier({ thread, consigne: 'demande', reponse: 'C\'est fait.', preuves: '## Git', modeles: ['codex:', 'claude:sonnet'] });
  check('12 : verdict rendu après un échec : verdict + echecs', v2?.verifie === true && v2.echecs?.[0]?.moteur === 'codex', JSON.stringify(v2));
  check('12 : badge complet signale la contre-vérification indisponible', /Vérifié/.test(ligneBadgeComplete(v2)) && /vérification codex indisponible/.test(ligneBadgeComplete(v2)), ligneBadgeComplete(v2));
  const P3 = fabrique({ claude: bon });
  const v3 = await P3.verifier({ thread, consigne: 'demande', reponse: 'C\'est fait.', preuves: '## Git', modeles: ['claude:haiku'] });
  check('12 : sans échec, rien de plus (pas de champ echecs)', v3?.verifie === true && !v3.echecs, JSON.stringify(v3));
  const P4 = fabrique({});
  check('12 : chaîne vide (aucun moteur) → null, pas de fausse ligne', (await P4.verifier({ thread, reponse: 'x', preuves: '', modeles: ['rien:'] })) === null);
  // Consigne du contrôleur : il juge git sur la section du serveur seulement.
  let systeme = '';
  const espion = { id: 'claude', type: 'claude-cli', supportsHistory: false, status: async () => ({ ok: true }), chat: async function* (o) { systeme = o.systemPrompt; yield { type: 'text', text: 'VÉRIFIÉ\nManque : rien' }; } };
  await fabrique({ claude: espion }).verifier({ thread, reponse: 'x', preuves: '', modeles: ['claude:haiku'] });
  check('13 : la consigne du contrôleur dit de juger git sur les preuves du serveur seulement', /UNIQUEMENT sur les sections git des preuves/.test(systeme) && /credentials/.test(systeme), systeme.slice(-600));
  try { db.raw.close?.(); } catch {}

  // ------------------------------------------------------------ 13. Preuves git : branche, artefacts du bac, état du chantier
  const { collecterPreuves, statutSansBac, brancheExistante } = await imp('preuve.mjs');
  const { empreinteGit } = await imp('fin-fiable.mjs');
  const { createChantiers } = await imp('chantiers.mjs');
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
  const g = (args, cwd) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const racine = join(tmp, 'depot'); mkdirSync(racine);
  g(['init', '-q', '-b', 'master'], racine);
  writeFileSync(join(racine, 'a.txt'), 'a\n'); g(['add', '.'], racine); g(['commit', '-q', '-m', 'départ'], racine);
  g(['branch', 'next'], racine);
  const fil = 'acead7c5-0000-4000-8000-000000000000';
  const ch = join(racine, 'data', 'chantiers', 'acead7c5');
  g(['worktree', 'add', '-q', '-b', 'chantier/acead7c5', ch, 'next'], racine);
  writeFileSync(join(ch, 'b.txt'), 'b\n'); g(['add', 'b.txt'], ch); g(['commit', '-q', '-m', 'travail du fil'], ch);
  const hash = g(['rev-parse', '--short', 'HEAD'], ch);
  // Artefacts du bac (point de montage vide, fichiers de réglages) + un vrai changement de l'agent.
  writeFileSync(join(ch, '.credentials.json'), '');
  mkdirSync(join(ch, '.claude'), { recursive: true }); writeFileSync(join(ch, '.claude', 'settings.json'), '{}');
  writeFileSync(join(ch, '.env.local'), '');
  writeFileSync(join(ch, 'a.txt'), 'a modifié\n');
  const S = statutSansBac(['?? .credentials.json', '?? .claude/settings.json', ' M a.txt', '?? .env.local', '?? config/my-credentials.yaml']);
  check('13 : statutSansBac garde a.txt, écarte credentials / .claude / .env*', S.gardees.join('|') === ' M a.txt' && S.masquees.length === 4, JSON.stringify(S));
  check('13 : brancheExistante(id court) → refs/heads/chantier/<id>', brancheExistante(racine, 'acead7c5') === 'refs/heads/chantier/acead7c5' && brancheExistante(ch, 'chantier/acead7c5') === 'refs/heads/chantier/acead7c5' && brancheExistante(racine, 'deadbeef1') === null);
  const C = createChantiers({ root: racine });
  const etatCh = C.tonChantier(fil);
  check('13 : etat_chantiers (ton_chantier) ignore les artefacts du bac, voit a.txt', etatCh && etatCh.git_status.fichiers.length === 1 && /a\.txt/.test(etatCh.git_status.fichiers[0]) && etatCh.git_status.ignores_bac?.includes('.credentials.json'), JSON.stringify(etatCh?.git_status));
  const texteAgent = `C'est livré : commit ${hash} sur la branche chantier/acead7c5 (fil acead7c5). Le fichier .credentials.json n'est pas à moi.`;
  const p = collecterPreuves({ texte: texteAgent, dossierGit: ch, racine, etatChantier: etatCh, max: 20000 });
  check('13 : la branche du fil est dite EXISTANTE avec son nom complet', /chantier\/acead7c5 : EXISTE \(refs\/heads\/chantier\/acead7c5/.test(p), p);
  check('13 : l\'id du fil n\'est plus pris pour un commit INTROUVABLE', !/acead7c5 : INTROUVABLE/.test(p), p);
  check('13 : le commit cité est vérifié (existe)', new RegExp(`- ${hash} « travail du fil » : existe`).test(p), p);
  check('13 : section git marquée « lu par le serveur hors du bac à sable » + refs/heads', /lu par le serveur hors du bac à sable/.test(p) && /branche chantier\/acead7c5 \(refs\/heads\/chantier\/acead7c5, existe\)/.test(p), p);
  check('13 : non commités = a.txt seulement ; .credentials.json listé comme ignoré', /Fichiers modifiés non commités : 1 \( ?M a\.txt\)/.test(p) && /Ignorés \(fichiers masqués ou créés par le bac[^\n]*\.credentials\.json/.test(p), p);
  check('13 : état du chantier (etat_chantiers) joint aux preuves', /## État du chantier \(etat_chantiers, calculé par le serveur\)/.test(p) && /"branche":"chantier\/acead7c5"/.test(p), p);
  const p2 = collecterPreuves({ texte: 'Fait dans acead7c5, tout est commité.', dossierGit: ch, racine, max: 20000 });
  check('13 : id seul cité (sans « chantier/ ») → « c\'est la BRANCHE chantier/acead7c5 »', /acead7c5 : pas un commit, c'est la BRANCHE chantier\/acead7c5/.test(p2), p2);
  const p3 = collecterPreuves({ texte: 'Commit deadbee1 poussé.', dossierGit: ch, racine, max: 20000 });
  check('13 : hash vraiment absent → toujours INTROUVABLE (ni commit ni branche)', /deadbee1 : INTROUVABLE \(ni commit ni branche\)/.test(p3), p3);
  const e = empreinteGit(ch);
  check('13 : empreinteGit (contrôle de fin) ne compte pas les artefacts du bac', e?.sales === 1, JSON.stringify(e));
  g(['checkout', '-q', '--', 'a.txt'], ch);
  check('13 : chantier sans vrai changement → propre malgré .credentials.json', C.tonChantier(fil)?.git_status.propre === true && empreinteGit(ch)?.sales === 0);
  check('13 : preuves « Fichiers modifiés non commités : aucun » malgré le bac', /non commités : aucun/.test(collecterPreuves({ texte: 'ok', dossierGit: ch, racine })));
  // Second audit du 03/12 (défaut 17) : une vraie modification d'un fichier SUIVI au nom du bac reste visible.
  const S2 = statutSansBac([' M .env.example', 'M  server/x-credentials.mjs', ' M .claude/settings.json', '?? .env.local', ' D .env.example']);
  check('17 : fichiers suivis .env.example, x-credentials.mjs, .claude/settings.json modifiés : gardés ; non suivi : écarté', S2.gardees.length === 4 && S2.masquees.join('|') === '?? .env.local', JSON.stringify(S2));
  mkdirSync(join(ch, 'server'), { recursive: true });
  writeFileSync(join(ch, '.env.example'), 'A=1\n'); writeFileSync(join(ch, 'server', 'x-credentials.mjs'), 'export default 1;\n');
  g(['add', '-f', '.env.example', 'server/x-credentials.mjs'], ch); g(['commit', '-q', '-m', 'fichiers suivis au nom du bac'], ch);
  writeFileSync(join(ch, '.env.example'), 'A=2\n'); writeFileSync(join(ch, 'server', 'x-credentials.mjs'), 'export default 2;\n');
  const etat17 = C.tonChantier(fil)?.git_status;
  check('17 : chantier avec .env.example et x-credentials.mjs suivis et modifiés → PAS propre', etat17 && etat17.propre === false && etat17.fichiers.length === 2, JSON.stringify(etat17));
  check('17 : empreinteGit et preuves voient ces 2 vraies modifications', empreinteGit(ch)?.sales === 2 && /non commités : 2 /.test(collecterPreuves({ texte: 'ok', dossierGit: ch, racine })));
} catch (e) {
  ko++; console.log('ÉCHEC exception', e.stack);
} finally {
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
}
console.log(`${ok} OK, ${ko} ÉCHEC`);
process.exit(ko ? 1 : 0);
