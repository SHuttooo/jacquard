// Lenteurs relevées dans le fil « imprimante » (audit du 02/12/2026, _audit-imprimante/releve.md) : un contrôle par correctif.
//  1. tour coupé par un redémarrage : un début de réponse ou un message lu en route n'empêchent plus la reprise ;
//  2. Bilan de fin : jamais pour des notes seules (CARNET.md) ni après une vraie réponse hors fil de code ;
//  3. schémas d'outils agy illisibles : indice « chercher_outil » (refus et indice en cours de tour) ;
//  4. alias ecraser / description ;  5. update_steps relié au plan du fil, plan_du_fil gagne ;
//  6. indices search_web (URL, reformulations) ;  7. la reprise garde l'effort ;  8. contexte d'ouvrir_fil facultatif.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { analyserSuiteTour } from '../server/suite-tour.mjs';
import { bilanUtile } from '../server/fin-fiable.mjs';
import { createIndices, noteSchemaOutil, INDICE_SCHEMAS, INDICE_URL, INDICE_REFORMULE } from '../server/indices-outils.mjs';
import { validerArguments } from '../server/valider-args.mjs';
import { createPlanFil } from '../server/plan-fil.mjs';
import { createFiabilite } from '../server/fiabilite.mjs';
import { consigneOutilsAgy, CATALOGUE_AGY } from '../server/consigne-agy.mjs';
import { texteContexteFil, DESCRIPTION_CONTEXTE } from '../server/contexte-fil-ouvert.mjs';

let ok = 0, ko = 0;
const check = (nom, c, info = '') => { if (c) { ok++; console.log('OK   ', nom); } else { ko++; console.log('ÉCHEC', nom, String(info).slice(0, 300)); } };
const lire = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

// ---------- 1. Reprise d'un tour coupé ----------
{
  // Tour 637 : après la demande, des événements, un début de réponse vide (outils seulement), le message de l’utilisateur lu en route.
  const t637 = [
    { role: 'evenement', author: 'jacquard', content: '🔧 Là ça cloche…' },
    { role: 'assistant', author: 'antigravity', content: '', meta: JSON.stringify({ tools: [{ name: 'search_web' }], debut_de_reponse: true }) },
    { role: 'user', author: 'proprio', content: 'ok fait sans le navigateur', meta: JSON.stringify({ lu_en_route: true }) },
    { role: 'evenement', author: 'jacquard', content: '🔧 Signalé à Évolution…' },
  ];
  const s = analyserSuiteTour(t637);
  check('tour 637 : ni réponse ni nouvelle demande → repris', !s.reponse && !s.nouvelleDemande, JSON.stringify(s));
  check('vraie réponse après la demande → pas de reprise', analyserSuiteTour([{ role: 'assistant', content: 'Voici les prix…', meta: '{}' }]).reponse);
  check('nouvelle demande de l’utilisateur → pas de reprise silencieuse', analyserSuiteTour([{ role: 'user', author: 'proprio', content: 'autre chose', meta: null }]).nouvelleDemande);
  check('message joint à une reprise : pas une nouvelle demande', !analyserSuiteTour([{ role: 'user', content: 'x', meta: { avec_reprise: true } }]).nouvelleDemande);
  const src = lire('server/runner.mjs');
  check('recupererTours utilise analyserSuiteTour (plus « dernier === message_id »)', /const suite = etatApresTour\(t\)/.test(src) && !/dernier === t\.message_id/.test(src));
}

// ---------- 7. La reprise garde l'effort ----------
{
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE tours (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL, project_id TEXT, message_id INTEGER, kind TEXT,
    etat TEXT NOT NULL DEFAULT 'en_cours', cause TEXT, erreur TEXT, essais INTEGER NOT NULL DEFAULT 1, reprises INTEGER NOT NULL DEFAULT 0,
    provider TEXT, model TEXT, session_id TEXT, instance TEXT, started_at TEXT NOT NULL, ended_at TEXT)`); // ancienne base, sans « effort »
  const fia = createFiabilite({ db: { raw } });
  const id = fia.tours.debut({ thread_id: 'f', message_id: 1, kind: 'chat' });
  fia.tours.essai(id, { provider: 'antigravity', model: 'gemini-4-carbon', effort: 'medium', essais: 1 });
  check('colonne effort ajoutée et remplie (gemini-4-carbon medium)', fia.tours.get(id).effort === 'medium', JSON.stringify(fia.tours.get(id)));
  check('reprise lancée avec effort du tour coupé', /runTurn\(\{ thread, [^\n]*effort: t\.effort \|\| options\.tour_effort/.test(lire('server/runner.mjs')));
}

// ---------- 2. Bilan de fin ----------
{
  const w = chemin => ({ name: 'mcp__jacquard-fichiers__ecrire_fichier', input: { chemin }, result: 'écrit' });
  const longue = 'Ses deux trouvailles Canon sont excellentes… '.repeat(10);
  check('CARNET.md seul → pas de Bilan de fin (tour 626)', !bilanUtile({ out: longue, outils: [w('/mnt/nas/Projets/jacquard/projets/jacquard/fils/0fb3d9a3/CARNET.md')] }));
  check('vraie réponse hors fil de code → pas de Bilan de fin', !bilanUtile({ out: longue, outils: [w('/x/page.html')] }));
  check('fichier écrit + réponse très courte → bilan demandé', bilanUtile({ out: 'Fait.', outils: [w('/x/page.html')] }));
  check('fil de code → bilan demandé même après une longue réponse', bilanUtile({ out: longue, outils: [w('/x/a.mjs')], filCode: true }));
  check('aucun outil à effet → pas de bilan', !bilanUtile({ out: 'x', outils: [{ name: 'search_web', input: {} }] }));
}

// ---------- 3. Schémas d'outils d'Antigravity ----------
{
  check('refus lire_fichier sur ~/.gemini/antigravity-cli/mcp/… → piste chercher_outil', /chercher_outil/.test(noteSchemaOutil('/home/node/.gemini/antigravity-cli/mcp/jacquard/plan_du_fil.json')));
  check('autre chemin : refus inchangé', noteSchemaOutil('/home/node/.ssh/id_rsa') === '');
  const I = createIndices();
  const r1 = I.apresResultat({ name: 'read_file', input: { Path: '/home/node/.gemini/antigravity-cli/mcp/jacquard/telecharger.json' } }, { error: true, text: 'permission check failed for read_file' });
  const r2 = I.apresResultat({ name: 'read_file', input: { Path: '/home/node/.gemini/antigravity-cli/mcp/jacquard/x.json' } }, { error: true, text: 'permission check failed' });
  check('indice en cours de tour, une seule fois', r1 === INDICE_SCHEMAS && r2 === null);
  check('mcp-fichiers ajoute la piste au motif du refus', /noteSchemaOutil\(i\.chemin/.test(lire('server/mcp-fichiers.mjs')));
  const c = consigneOutilsAgy();
  check('consigne agy : ne pas lire les schémas, plan_du_fil seul, catalogue', /Ne lis jamais les fichiers de ~\/\.gemini\/antigravity-cli\/mcp/.test(c) && /seulement plan_du_fil/.test(c) && /ecrire_fichier : chemin\*, contenu\*/.test(c));
  check('consigne agy ajoutée au début de session avec les outils de Jacquard', /outilsJacquard \? `\\n\\n\$\{consigneOutilsAgy\(agent\.tools\)\}`/.test(lire('server/providers/agy-cli.mjs')));
  // Chaque paramètre du catalogue existe dans le schéma de son outil (texte de server/mcp.mjs et server/mcp-fichiers.mjs).
  const sources = ['server/mcp.mjs', 'server/mcp-fichiers.mjs', 'server/mcp-socle.mjs', 'server/mcp-skills.mjs'].map(lire).join('\n');
  for (const [nom, params] of CATALOGUE_AGY) {
    const i = sources.indexOf(`name: '${nom}'`);
    if (i < 0) { check(`catalogue : ${nom} existe`, false); continue; }
    const bloc = sources.slice(i, i + 4000).split(/\n\s*(?:\{ natif: '\w+', )?name: '/)[0];
    const mots = params.split(/—|\(/)[0].split(/[,;]|\bou\b/).map(x => x.replace(/[*[\]{}]/g, '').trim().split(/\s+/)[0]).filter(m => /^[a-z_]+$/.test(m) && m !== 'aucun');
    const absents = mots.filter(m => !new RegExp(`\\b${m}\\s*:`).test(bloc));
    check(`catalogue : paramètres de ${nom} (${mots.join(', ') || 'aucun'})`, !absents.length, `absents : ${absents.join(', ')}`);
  }
}

// ---------- 4. Alias de paramètres ----------
{
  const S1 = { type: 'object', properties: { chemin: { type: 'string' }, contenu: { type: 'string' } }, required: ['chemin', 'contenu'] };
  const v1 = validerArguments(S1, { chemin: 'a.html', contenu: '<p>', ecraser: true }, { outil: 'mcp__jacquard-fichiers__ecrire_fichier' });
  check('ecrire_fichier accepte « ecraser » (sans effet)', v1.ok && !('ecraser' in v1.args), v1.erreur);
  const S2 = { type: 'object', properties: { outil: { type: 'string' }, erreur: { type: 'string' }, contexte: { type: 'string' } }, required: ['outil', 'erreur'] };
  const v2 = validerArguments(S2, { outil: 'navigateur_aller', description: 'pas prêt', contexte: 'Canon' }, { outil: 'signaler_bug_harnais' });
  check('signaler_bug_harnais : description → erreur', v2.ok && v2.args.erreur === 'pas prêt', v2.erreur);
  check('vrai paramètre inconnu toujours refusé', !validerArguments(S2, { outil: 'x', erreur: 'y', zzz: 1 }, { outil: 'signaler_bug_harnais' }).ok);
  // Fiche 1211a36aea81 : chercher_archive appelé avec « requete », « query » ou « recherche » au lieu de « question ».
  const S3 = { type: 'object', properties: { question: { type: 'string' }, projet: { type: 'string' } }, required: ['question'] };
  for (const nom of ['requete', 'query', 'recherche']) {
    const v3 = validerArguments(S3, { [nom]: 'mères' }, { outil: 'mcp__jacquard__chercher_archive' });
    check(`chercher_archive : ${nom} → question`, v3.ok && v3.args.question === 'mères' && !(nom in v3.args), v3.erreur);
  }
  check('chercher_archive : question gagne sur requete', validerArguments(S3, { question: 'a', requete: 'b' }, { outil: 'chercher_archive' }).args?.question === 'a');
  // Fiche 101d286e9854 : lire_fil appelé avec « limite » ou « lignes » (et « limit ») au lieu de « par_page ».
  const S4 = { type: 'object', properties: { fil: { type: 'string' }, page: { type: 'number' }, par_page: { type: 'number' }, message: { type: 'string' }, depuis: { type: 'number' } }, required: ['fil'] };
  for (const nom of ['limite', 'limit', 'lignes']) {
    const v4 = validerArguments(S4, { fil: 'abc12345', [nom]: 12 }, { outil: 'mcp__jacquard__lire_fil' });
    check(`lire_fil : ${nom} → par_page`, v4.ok && v4.args.par_page === 12 && !(nom in v4.args), v4.erreur);
  }
  check('lire_fil : par_page gagne sur limite et lignes', validerArguments(S4, { fil: 'abc12345', par_page: 10, limite: 30, lignes: 50 }, { outil: 'lire_fil' }).args?.par_page === 10);
  check('lire_fil : valeur non numérique refusée même via alias', !validerArguments(S4, { fil: 'abc12345', limite: 'beaucoup' }, { outil: 'lire_fil' }).ok);
  check('lire_fil : vrai paramètre inconnu toujours refusé', !validerArguments(S4, { fil: 'abc12345', inconnu: 1 }, { outil: 'lire_fil' }).ok);
  check('catalogue agy cite lire_fil et par_page', CATALOGUE_AGY.some(([n, p]) => n === 'lire_fil' && /\bpar_page\b/.test(p)));
  check('alias limité à son outil', !validerArguments(S1, { chemin: 'a', contenu: 'b', ecraser: true }, { outil: 'autre_outil' }).ok);
}

// ---------- 5. Un seul plan ----------
{
  const raw = new DatabaseSync(':memory:');
  const db = { raw, getThread: id => ({ id, title: 'Fil' }) };
  const P = createPlanFil({ db });
  const steps = [{ status: 'done', title: 'Chercher les modèles' }, { status: 'in_progress', title: 'Comparer les prix' }];
  check('update_steps relié au plan du fil', P.depuisOutil('f1', 'update_steps', { steps }) && P.lire('f1')?.items?.[1]?.etat === 'en_cours', JSON.stringify(P.lire('f1')));
  P.agir ? P.agir('f1', { action: 'definir', etapes: [{ texte: 'Plan de plan_du_fil' }] }) : P.remplacer('f1', [{ texte: 'Plan de plan_du_fil' }], 'plan_du_fil');
  check('plan_du_fil gagne : update_steps ne l’écrase plus', !P.depuisOutil('f1', 'update_steps', { steps }) && P.lire('f1').items[0].texte === 'Plan de plan_du_fil', JSON.stringify(P.lire('f1')));
}

// ---------- 6. Recherche d'achat ----------
{
  const I = createIndices();
  const q = query => I.apresResultat({ name: 'search_web', input: { query } }, {});
  check('1re recherche normale : rien', q('Canon i-SENSYS MF461dw II prix France') === null);
  check('requête « URL exacte / site: » → indice telecharger', q('URL exacte "https://www.printabout.fr/" "mf461dw"') === INDICE_URL);
  check('3e requête quasi identique → indice', q('"printabout.fr" "MF461dw II" prix TTC en stock') === INDICE_REFORMULE);
  check('consigne d’achat dans prompts/jacquard.md', /Shopping or price research.*6 web searches at most.*telecharger.*403 or 404/.test(lire('prompts/jacquard-procedures.md')) && /shopping research/.test(lire('prompts/jacquard.md')));
}

// ---------- 8. ouvrir_fil ----------
{
  const t = texteContexteFil('Budget non précisé. (facultatif) comparer un scanner seul');
  check('contexte : la demande de l’utilisateur prime, ajouts facultatifs', /La demande de l’utilisateur est le message suivant/.test(t) && /facultatif/.test(t));
  check('description du paramètre contexte : ne pas élargir', /N'élargis pas la demande/.test(DESCRIPTION_CONTEXTE) && /DESCRIPTION_CONTEXTE/.test(lire('server/mcp.mjs')));
  check('route ouvrir_fil utilise texteContexteFil', /content: texteContexteFil\(ctx\)/.test(lire('server/routes-agents.mjs')));
}

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
