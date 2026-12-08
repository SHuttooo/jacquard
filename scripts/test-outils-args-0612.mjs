// Zone « arguments et messages des outils » (06/12, fiches P3 de taille S, hors noyau) :
//  7fac9e9654de chercher_conversations { mot } → requete ;
//  8e1886964c3b convertir_document verifier « oui » refusé (le message lui-même disait « oui/non ») ;
//  9920ab970e02 convertir_document vers « classeur » (source .classeur.yaml) ;
//  7d8ea62d636f telecharger : text/markdown refusé ;
//  af311f68d564 nom d'outil inventé (utiliser_outil_placeholder) compté comme panne de Jacquard ;
//  8e2297efd639 « domaine interdit » (sites marchands) classé « à examiner » au lieu de refus voulu ;
//  bea3a1497aab carte d'accord « Lance une commande » lue comme une consigne à l’utilisateur ;
//  fdb4a75f8792 demande avec un gabarit « tp<n> » (déjà refusée par validerDemande : contrôlé ici).
// Usage : node --no-warnings scripts/test-outils-args-0612.mjs
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as VA from '../server/valider-args.mjs';
import * as TE from '../server/telechargement.mjs';
import * as FE from '../server/feedback-erreurs.mjs';
import * as AC from '../server/activite.mjs';
import { validerDemande } from '../server/attente.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const J = x => JSON.stringify(x);
const { validerArguments } = VA, { TYPES_PERMIS } = TE, { classerErreurOutil, classerRefus } = FE, { decrire } = AC;
const phraseCarte = AC.phraseCarte || ((n, p) => p);

// ---------- 1. Arguments ----------
const schemaConv = { type: 'object', properties: { source: { type: 'string' }, vers: { type: 'string', enum: ['xlsx', 'ods', 'csv', 'pdf', 'classeur.json', 'docx', 'odt', 'md', 'pptx', 'odp', 'diapos.md', 'png', 'page.html', 'mp3', 'm4a', 'wav', 'mp4'] }, cible: { type: 'string' }, verifier: { type: 'boolean' } }, required: ['source', 'vers'] };
const c1 = validerArguments(schemaConv, { source: 'comptes.classeur.yaml', vers: 'classeur', cible: 'comptes.xlsx', verifier: 'oui' }, { outil: 'convertir_document' });
check('convertir_document : vers « classeur » → xlsx, verifier « oui » → vrai (appel réel du 04/12)', c1.ok && c1.args.vers === 'xlsx' && c1.args.verifier === true, J(c1));
for (const [v, b] of [['non', false], ['Oui', true], ['yes', true], ['faux', false], ['1', true], ['0', false], ['true', true]])
  check(`booléen « ${v} » → ${b}`, validerArguments(schemaConv, { source: 'a.md', vers: 'pdf', verifier: v }, { outil: 'convertir_document' }).args?.verifier === b);
const c2 = validerArguments(schemaConv, { source: 'a.md', vers: 'pdf', verifier: 'peut-être' }, { outil: 'convertir_document' });
check('booléen inconnu (« peut-être ») : toujours refusé, message « oui/non »', !c2.ok && /oui\/non/.test(c2.erreur), J(c2));
check('vers « .PDF » → pdf ; « word » → docx', validerArguments(schemaConv, { source: 'a.md', vers: '.PDF' }, { outil: 'convertir_document' }).args?.vers === 'pdf' && validerArguments(schemaConv, { source: 'a.md', vers: 'word' }, { outil: 'convertir_document' }).args?.vers === 'docx');
const c3 = validerArguments(schemaConv, { source: 'a.md', vers: 'epub' }, { outil: 'convertir_document' });
check('vers sans correspondance (« epub ») : toujours refusé avec la liste', !c3.ok && /doit valoir/.test(c3.erreur) && /classeur\.json/.test(c3.erreur), J(c3));
check('classeur.json demandé par son nom : inchangé', validerArguments(schemaConv, { source: 'a.classeur.yaml', vers: 'classeur.json' }, { outil: 'convertir_document' }).args?.vers === 'classeur.json');
const schemaCherche = { type: 'object', properties: { requete: { type: 'string' }, mode: { type: 'string' }, limite: { type: 'number' } } };
const c4 = validerArguments(schemaCherche, { mot: 'imprimante', limite: '5' }, { outil: 'mcp__jacquard__chercher_conversations' });
check('chercher_conversations { mot } → requete (appel réel du 04/12)', c4.ok && c4.args.requete === 'imprimante' && c4.args.limite === 5, J(c4));
const c5 = validerArguments(schemaCherche, { requete: 'vraie', mot: 'autre' }, { outil: 'chercher_conversations' });
check('chercher_conversations : le vrai nom gagne', c5.ok && c5.args.requete === 'vraie', J(c5));
check('autre outil : « mot » reste un paramètre inconnu', !validerArguments(schemaCherche, { mot: 'x' }, { outil: 'lire_fil' }).ok);

// ---------- 2. Téléchargement ----------
const permis = t => TYPES_PERMIS.some(rx => rx.test(t));
check('telecharger : text/markdown et text/x-markdown permis', permis('text/markdown') && permis('text/x-markdown'));
check('telecharger : toujours refusés (exécutable, archive, javascript)', !permis('application/octet-stream') && !permis('application/zip') && !permis('application/x-msdownload') && !permis('text/javascript'));
const srcT = readFileSync(join(ROOT, 'server', 'telechargement.mjs'), 'utf8');
check('telecharger : rangé en .md, message à jour', /'text\/markdown': '\.md'/.test(srcT) && /images, PDF, texte, Markdown, CSV, JSON et flux RSS\/Atom seulement/.test(srcT));

// ---------- 3. Classement des erreurs ----------
check('nom d\'outil inventé (utiliser_outil_placeholder) : pas un défaut de Jacquard', classerErreurOutil('utiliser_outil_placeholder', '<tool_use_error>Error: No such tool available: utiliser_outil_placeholder</tool_use_error>') === null);
const reel = classerErreurOutil('mcp__jacquard__pc_deplacer', '<tool_use_error>error: no such tool available: mcp__jacquard__pc_deplacer</tool_use_error>');
check('vrai outil de Jacquard absent (pc_deplacer, 01/12) : reste un défaut', reel?.categorie === 'outil_jacquard' && reel.classe === 'defaut', J(reel));
const dom = classerRefus({ outil: 'WebFetch', raison: 'domaine interdit (www.fnac.com)', commande: 'https://www.fnac.com/SearchResult/ResultList.aspx?Search=vase' });
check('« domaine interdit » : refus voulu (normal), plus « à examiner »', dom.categorie === 'domaine_interdit' && dom.classe === 'normal', J(dom));
check('un vrai refus à examiner le reste', classerRefus({ outil: 'Bash', raison: 'règle inconnue zzz', commande: 'make deploy' }).categorie === 'a_examiner');

// ---------- 4. Carte d'accord d'une commande ----------
const ph = decrire('Bash', { command: 'python3 faire_zip.py', description: 'Refait les zips' });
check('journal : « Lance une commande » inchangé', /^Lance une commande : Refait les zips/.test(ph), ph);
check('carte : Jacquard lancera la commande après l\'accord', phraseCarte('Bash', ph) === 'Commande que Jacquard lancera après ton accord : Refait les zips', phraseCarte('Bash', ph));
check('carte d\'un autre outil : inchangée', phraseCarte('Write', 'Écrit a.txt') === 'Écrit a.txt');
const ra = readFileSync(join(ROOT, 'server', 'routes-agents.mjs'), 'utf8');
check('route des cartes : phrase par phraseCarte', /phrase: `\$\{prefixeExterieur\(raisons\?\.raisons\)\}\$\{phraseCarte\(b\.tool_name, decrire\(b\.tool_name, input\)\)\}`/.test(ra));

// ---------- 5. Gabarit non rempli (fdb4a75f8792) ----------
const g = validerDemande({ type: 'geste', titre: 'Relancer le script du TP', commande: 'cat tp<n>/tp<n>.py' });
check('demande avec « tp<n> » : refusée, l\'agent doit trouver la vraie valeur', /gabarit non rempli/.test(g || ''), g);

console.log(`\n[outils-args-0612] ${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
