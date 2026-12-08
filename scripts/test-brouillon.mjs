// Test du brouillon de gros projet (01/12) : format brouillon.md (lecture, écriture, aller-retour), différences, ordre de
// validation, fusion d'une écriture de l'agent, stockage dans le dossier du fil (server/brouillon.mjs), outil « brouillon »,
// garde-fous (version, retouches non lues), routes de l'interface et fichiers d'Excalidraw servis sans sortir de node_modules.
// Sans réseau ni modèle : node scripts/test-brouillon.mjs
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lireMd, ecrireMd, differences, ordreValidation, numeros, fusionAgent, resume, createBrouillon } from '../server/brouillon.mjs';
import { outilsBrouillon } from '../server/mcp-brouillon.mjs';

let ok = 0, ko = 0;
const vrai = (c, nom, detail = '') => { if (c) { ok++; console.log('OK    ' + nom); } else { ko++; console.log('ÉCHEC ' + nom + (detail ? ' — ' + detail : '')); } };

const EX = `# Refaire la messagerie de Jacquard
> But : lire et trier Gmail perso et pro dans Jacquard.

## Lire Gmail perso et pro {#lire décidé}
Pourquoi : c'est la base.

### Brancher le compte pro {#pro décidé @40,200}
Pourquoi : seul le perso est branché.

## Trier et résumer chaque matin {#tri à trancher}
Pourquoi : voir l'essentiel en 2 minutes.
Dépend de : #lire
> Jacquard : résumé dans le fil du matin ? Je conseille le fil.
> je préfère une vue à part

## Ajouter Discord {#discord à trancher}
Dépend de : #tri, #inconnu
## Sans identifiant
## Sans identifiant
`;

// ---------- Format ----------
const br = lireMd(EX);
vrai(br.titre === 'Refaire la messagerie de Jacquard' && br.but.startsWith('lire et trier'), 'titre et but lus');
vrai(br.blocs.length === 6, '6 blocs lus', br.blocs.length);
vrai(br.blocs[1].niveau === 3 && br.blocs[1].x === 40 && br.blocs[1].y === 200, 'sous-bloc ### et position @x,y');
vrai(br.blocs[2].etat === 'trancher' && br.blocs[0].etat === 'decide', 'états décidé / à trancher');
vrai(br.blocs[2].commentaires.length === 2 && br.blocs[2].commentaires[0].de === 'jacquard' && br.blocs[2].commentaires[1].de === 'moi', 'commentaires Jacquard et l’utilisateur');
vrai(JSON.stringify(br.blocs[3].depend) === '["tri"]', 'dépendance inconnue retirée', JSON.stringify(br.blocs[3].depend));
vrai(br.blocs[4].id === 'sans-identifiant' && br.blocs[5].id === 'sans-identifiant-2', 'id tirés du titre, uniques', br.blocs[4].id + ' ' + br.blocs[5].id);
const md2 = ecrireMd(br), br2 = lireMd(md2);
vrai(JSON.stringify(br2) === JSON.stringify(br), 'aller-retour lireMd(ecrireMd(x)) identique');
vrai(ecrireMd(br2) === md2, 'écriture stable (forme canonique)');
vrai(md2.includes('## Trier et résumer chaque matin {#tri à trancher}') && md2.includes('Dépend de : #lire') && md2.includes('> Jacquard : résumé'), 'format écrit conforme');
// Renommage Jacquard → Jacquard (07/12) : un ancien brouillon « > Jacquard : … » se relit toujours comme un commentaire de l'assistant.
vrai(lireMd('## A {#a}\n> Jacquard : ancien\n').blocs?.[0]?.commentaires?.[0]?.de === 'jacquard' || JSON.stringify(lireMd('## A {#a}\n> Jacquard : ancien\n')).includes('"de":"jacquard"'), 'ancien format « > Jacquard : » relu');
vrai(lireMd('#### trop profond {#x idée}').blocs[0].niveau === 2, 'niveaux bornés (pas de saut de niveau)');
vrai(lireMd('').blocs.length === 0 && lireMd(null).titre === 'Brouillon', 'texte vide sans erreur');
vrai(resume(br) === '6 blocs · 2 à trancher', 'résumé', resume(br));
vrai(numeros(br).pro === '1.1' && numeros(br).tri === '2', 'numéros 1, 1.1, 2', JSON.stringify(numeros(br)));

// ---------- Différences ----------
const apres = lireMd(md2);
apres.blocs[2].etat = 'decide'; apres.blocs[0].titre = 'Lire Gmail'; apres.blocs[2].commentaires.push({ de: 'moi', texte: 'vue à part' });
apres.blocs.splice(4, 1); apres.blocs.push({ id: 'nv', titre: 'Archiver', niveau: 2, etat: 'idee', pourquoi: '', depend: ['lire'], commentaires: [] });
const d = differences(br, apres);
vrai(d.some(x => x.startsWith('Renommé : « Refaire') === false && x.includes('Renommé : « Lire Gmail perso et pro » → « Lire Gmail »')), 'renommage vu', d.join(' | '));
vrai(d.some(x => x.includes('à trancher → décidé')), 'changement d’état vu');
vrai(d.some(x => x === 'Commentaire sur « Trier et résumer chaque matin » : vue à part'), 'nouveau commentaire vu');
vrai(d.some(x => x.startsWith('Ajouté : « Archiver »')) && d.some(x => x === 'Supprimé : « Sans identifiant »'), 'ajout et suppression vus');
vrai(differences(br, lireMd(md2)).length === 0, 'aucune différence sur un brouillon identique');

// ---------- Ordre de validation ----------
const v = lireMd(`# P
## C {#c décidé}
Dépend de : #b
## A {#a décidé}
## B {#b à trancher}
Dépend de : #a
### B1 {#b1 idée}
## D {#d idée}
`);
const o = ordreValidation(v);
vrai(o.map(x => x.id).join(',') === 'a,b,c,b1,d', 'ordre topologique (dépendances d’abord)', o.map(x => x.id).join(','));
vrai(o.find(x => x.id === 'b').bloque && o.find(x => x.id === 'c').bloque && o.find(x => x.id === 'b1').bloque, 'à trancher bloque ses dépendants et ses sous-blocs');
vrai(!o.find(x => x.id === 'a').bloque && !o.find(x => x.id === 'd').bloque, 'le reste avance');
const cyc = lireMd('# P\n## A {#a idée}\nDépend de : #b\n## B {#b idée}\nDépend de : #a\n');
vrai(ordreValidation(cyc).length === 2, 'dépendances en boucle : pas de boucle infinie');

// ---------- Fusion d'une écriture de l'agent ----------
const ancien = lireMd(md2), neuf = lireMd(md2.replace('> je préfère une vue à part\n', '').replace(' @40,200', ''));
const f = fusionAgent(ancien, neuf);
vrai(f.blocs[1].x === 40 && f.blocs[2].commentaires.some(c => c.de === 'moi' && c.texte === 'je préfère une vue à part'), 'l’agent garde les positions et les commentaires de l’utilisateur');

// ---------- Stockage dans le dossier du fil ----------
const racine = mkdtempSync(join(tmpdir(), 'jacquard-brouillon-'));
const fils = { f1: { id: 'f1aaaaaaaaaa', project_id: 'p', parent_thread_id: null }, f2: { id: 'f2bbbbbbbbbb', project_id: 'p', parent_thread_id: 'f1aaaaaaaaaa' }, inc: { id: 'incognito1', project_id: 'p', incognito: 1 } };
const parId = Object.fromEntries(Object.values(fils).map(t => [t.id, t]));
const db = { getThread: id => parId[id] || null };
const contexte = { projectDir: pid => join(racine, 'projets', pid) };
const evs = [], plans = [];
const planFil = { remplacer: (tid, items, source) => { plans.push({ tid, items, source }); return { items }; } };
const B = createBrouillon({ db, contexte, emit: e => evs.push(e), planFil, root: racine });
vrai(B.dossier('f2bbbbbbbbbb') === join(racine, 'projets', 'p', 'fils', 'f1aaaaaa', 'f2bbbbbb'), 'dossier du sous-fil rangé sous son parent', B.dossier('f2bbbbbbbbbb'));
vrai(B.dossier('incognito1') === null && B.etat('inconnu') === null, 'fil incognito ou inconnu : pas de dossier');
vrai(B.etat('f1aaaaaaaaaa').existe === false, 'pas de brouillon au départ');
let r = B.agir('f1aaaaaaaaaa', { action: 'lire' });
vrai(r.ok && r.existe === false, 'lire sans brouillon : dit qu’il n’y en a pas');
r = B.agir('f1aaaaaaaaaa', { action: 'ecrire', md: '# Rien\nsans bloc' });
vrai(!r.ok && r.code === 400, 'écriture sans bloc refusée');
r = B.agir('f1aaaaaaaaaa', { action: 'ecrire', md: EX });
const dos = B.dossier('f1aaaaaaaaaa');
vrai(r.ok && /6 blocs/.test(r.resume) && existsSync(join(dos, 'brouillon.md')) && existsSync(join(dos, '.brouillon-lu.md')), 'l’agent écrit brouillon.md (et sa lecture)', JSON.stringify(r));
vrai(evs.at(-1)?.type === 'brouillon' && evs.at(-1).par === 'agent' && evs.at(-1).thread_id === 'f1aaaaaaaaaa', 'événement « brouillon » émis');
let e = B.etat('f1aaaaaaaaaa');
vrai(e.changements.length === 0 && e.meta.agent_le && e.meta.cree_le, 'aucune retouche juste après l’écriture de l’agent');
// l’utilisateur retouche (version exacte) puis l'agent tente d'écrire sans lire : refusé.
const m1 = e.brouillon; m1.blocs[2].etat = 'decide'; m1.blocs[2].commentaires.push({ de: 'moi', texte: 'ok pour le fil' });
r = B.ecrire('f1aaaaaaaaaa', ecrireMd(m1), { par: 'proprio', version: 'perimee00000' });
vrai(!r.ok && r.code === 409, 'version périmée : retouche refusée (pas d’écrasement)');
r = B.ecrire('f1aaaaaaaaaa', ecrireMd(m1), { par: 'proprio', version: e.version });
vrai(r.ok && r.etat.changements.length === 2, 'retouche de l’utilisateur enregistrée, 2 retouches à lire', JSON.stringify(r.etat?.changements));
r = B.agir('f1aaaaaaaaaa', { action: 'diff' });
vrai(r.ok && r.changements.length === 2, 'diff : les retouches sans marquer la lecture');
r = B.agir('f1aaaaaaaaaa', { action: 'ecrire', md: EX });
vrai(!r.ok && r.code === 409 && /lire/.test(r.erreur), 'l’agent ne peut pas écraser des retouches non lues');
r = B.agir('f1aaaaaaaaaa', { action: 'lire' });
vrai(r.ok && r.changements.length === 2 && r.md.includes('ok pour le fil'), 'lire : brouillon et retouches');
vrai(B.etat('f1aaaaaaaaaa').changements.length === 0, 'après lecture : plus rien à lire');
r = B.agir('f1aaaaaaaaaa', { action: 'ecrire', md: EX.replace('> je préfère une vue à part\n', '') });
vrai(r.ok && B.etat('f1aaaaaaaaaa').md.includes('> je préfère une vue à part'), 'après lecture, l’agent écrit ; les commentaires de l’utilisateur restent');
vrai(!B.agir('f1aaaaaaaaaa', { action: 'supprimer' }).ok, 'action inconnue refusée');
// Validation → plan du fil
r = B.valider('f1aaaaaaaaaa');
vrai(r.ok && plans.length === 1 && plans[0].source === 'brouillon' && plans[0].items.length === 6, 'valider : le plan du fil est remplacé', JSON.stringify(r));
vrai(plans[0].items.some(i => /attend ton choix/.test(i.texte)) && plans[0].items.every(i => i.etat === 'a_faire'), 'étapes bloquées marquées « attend ton choix »');
vrai(!!B.etat('f1aaaaaaaaaa').meta.valide_le, 'date de validation notée');
// Dessin
vrai(B.dessinLire('f1aaaaaaaaaa') === null, 'pas de dessin au départ');
vrai(B.dessinEcrire('f1aaaaaaaaaa', [{ id: 'r-lire', type: 'rectangle' }]).ok && B.dessinLire('f1aaaaaaaaaa').elements.length === 1, 'dessin gardé avec le fil');
vrai(!B.dessinEcrire('f1aaaaaaaaaa', { pas: 'une liste' }).ok, 'dessin invalide refusé');
vrai(!B.ecrire('f1aaaaaaaaaa', 'x'.repeat(100_001)).ok, 'brouillon trop long refusé');

// ---------- Routes de l'interface ----------
function faux(method, p, body = null) {
  const res = { code: 0, corps: null, entetes: {}, headersSent: false, writeHead(c, h) { this.code = c; this.entetes = h || {}; this.headersSent = true; }, end(x) { this.corps = x; } };
  const json = (r, c, o) => { r.code = c; r.corps = o; r.headersSent = true; };
  return { req: { method }, res, json, readBody: async () => body, p };
}
const U = { id: 'proprio' }, owns = (u, pid) => u?.id === 'proprio' && pid === 'p';
async function route(method, p, body, user = U) { const x = faux(method, p, body); const fait = await B.routes(x.req, x.res, { p, U: user, owns, json: x.json, readBody: x.readBody }); return { fait, ...x.res }; }
let q = await route('GET', '/api/fils/f1aaaaaaaaaa/brouillon');
vrai(q.fait && q.code === 200 && q.corps.existe && q.corps.brouillon.blocs.length === 6 && !('dossier' in q.corps) && typeof q.corps.lu === 'string', 'GET brouillon (sans chemin du serveur)');
q = await route('GET', '/api/fils/f1aaaaaaaaaa/brouillon', null, { id: 'autre' });
vrai(q.code === 404, 'fil d’un autre compte : introuvable');
q = await route('PUT', '/api/fils/f1aaaaaaaaaa/brouillon', { md: EX.replace('Ajouter Discord', 'Ajouter Discord plus tard'), version: 'mauvaise0000' });
vrai(q.code === 409 && q.corps.etat?.existe && !('dossier' in q.corps.etat), 'PUT avec version périmée : 409 et état à jour');
q = await route('PUT', '/api/fils/f1aaaaaaaaaa/brouillon', { md: EX.replace('Ajouter Discord', 'Ajouter Discord plus tard'), version: q.corps.etat.version });
vrai(q.code === 200 && q.corps.changements.some(c => c.includes('Ajouter Discord plus tard')), 'PUT enregistre et rend les retouches', JSON.stringify(q.corps?.changements));
q = await route('PUT', '/api/fils/f1aaaaaaaaaa/brouillon/dessin', { elements: [] });
vrai(q.code === 200, 'PUT dessin');
q = await route('POST', '/api/fils/f1aaaaaaaaaa/brouillon/valider');
vrai(q.code === 200 && q.corps.etapes === 6, 'POST valider');
q = await route('GET', '/api/fils/f1aaaaaaaaaa/autre');
vrai(q.fait === false, 'autre route : pas prise');
// Fichiers d'Excalidraw et de React : servis depuis node_modules, jamais en dehors.
mkdirSync(join(racine, 'node_modules', '@excalidraw', 'excalidraw', 'dist', 'excalidraw-assets'), { recursive: true });
writeFileSync(join(racine, 'node_modules', '@excalidraw', 'excalidraw', 'dist', 'excalidraw.production.min.js'), 'window.ExcalidrawLib={}');
writeFileSync(join(racine, 'secret.txt'), 'secret');
q = await route('GET', '/vendor/excalidraw/excalidraw.production.min.js');
vrai(q.fait && q.code === 200 && String(q.corps) === 'window.ExcalidrawLib={}' && /javascript/.test(q.entetes['content-type']), 'Excalidraw servi depuis node_modules');
q = await route('GET', '/vendor/excalidraw/..%2F..%2F..%2F..%2Fsecret.txt');
vrai(q.code === 404 && String(q.corps) !== 'secret', 'chemin qui sort de node_modules refusé');
q = await route('GET', '/vendor/react/react.production.min.js');
vrai(q.code === 404, 'fichier absent : 404 (npm ci)');

// ---------- Outil des agents ----------
const garde = "const OUTILS_JACQUARD = new Set(('plan_du_fil brouillon').split(' '));";
const outils = outilsBrouillon(() => {}, { source: garde });
vrai(outils.length === 1 && outils[0].name === 'brouillon' && outils[0].description.length < 1200, 'outil « brouillon » proposé quand le garde le connaît (description courte)', outils[0]?.description.length);
vrai(outilsBrouillon(() => {}, { source: "const OUTILS_JACQUARD = new Set(('plan_du_fil').split(' '));" }).length === 0, 'outil caché tant que le garde ne le connaît pas');
const routesAg = readFileSync(new URL('../server/routes-agents.mjs', import.meta.url), 'utf8');
vrai(/case 'brouillon':/.test(routesAg), 'route /api/agent/brouillon déclarée');
// Lot 2 tokens (06/12) : procédure du gros projet dans prompts/jacquard-procedures.md (lire_skill « consignes-jacquard »), citée par le cœur de prompts/jacquard.md.
const prompt = readFileSync(new URL('../prompts/jacquard.md', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../prompts/jacquard-procedures.md', import.meta.url), 'utf8');
vrai(/Large project/.test(prompt) && /brouillon tool/.test(prompt) && /Small work: no draft/.test(prompt), 'règle du brouillon dans prompts/jacquard.md');

rmSync(racine, { recursive: true, force: true });
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
