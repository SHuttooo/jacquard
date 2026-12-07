// Titres de fil, dossiers de livrable, rôles et consignes (06/12, fiches 74106fa64912, d7d62d6e6e75, 50a918e9132d,
// f43072bdc4e8, a9cc8260379c, 627afc9408ed, b2c92277b23e). Sans appel de modèle.
//   node --no-warnings scripts/test-titres-roles-0612.mjs
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { titreParBut, titreValide } from '../server/cycle-fil.mjs';
import { motsCles, slugSujet, blocCadrage, lireConfigCadrage } from '../server/cadrage.mjs';
import * as R from '../server/roles.mjs';
import { validerArguments } from '../server/valider-args.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (nom, c, i = '') => { if (c) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, String(i).slice(0, 400)); } };

// ---------- 1. Titre de fil (74106fa64912) ----------
const demande = 'fais si on renforce un peu ma position, un audit de la situation actuelle concernant la crypto';
const t1 = titreParBut(demande);
check('« fais si on renforce… » ne donne plus « Faire si on renforce un peu »', !/^Fai\w* si on/i.test(t1) && titreValide(t1), t1);
check('… mais le travail nommé : « Faire un audit de la situation »', /^Faire un audit/.test(t1), t1);
check('demande sans verbe : « je voudrais un audit de mes abonnements »', titreParBut('je voudrais un audit de mes abonnements') === 'Faire un audit de mes abonnements', titreParBut('je voudrais un audit de mes abonnements'));
check('verbe « fais gaffe » sauté, but trouvé ensuite', titreParBut("ok jacquard fais gaffe au quota et refais la présentation d'anglais") === "Faire la présentation d'anglais", titreParBut("ok jacquard fais gaffe au quota et refais la présentation d'anglais"));
check('une question garde ses premiers mots', titreParBut('Où en est le rapport TP4 ?') === 'Où en est le rapport TP4');
check('cas ordinaire inchangé : « crée la page Réglages »', titreParBut('crée la page Réglages') === 'Créer la page Réglages');
check('cas ordinaire inchangé : « fais-moi le rapport du TP4 »', titreParBut('fais-moi le rapport du TP4') === 'Faire le rapport du TP4');

// ---------- 2. Dossier du livrable (d7d62d6e6e75) ----------
const m = motsCles(demande);
check('mots-clés sans « situation actuelle concernant »', !m.some(w => /^(situation|actuelle|concernant|renforce)$/.test(w)), m.join(','));
const slug = slugSujet(m, new Set(['audit']), 'recherche');
check('dossier = sujet réel, sans mots de liaison', /^audit-/.test(slug) && /crypto/.test(slug) && !/situation|actuelle|concernant/.test(slug), slug);

// ---------- 3. Outils coupés annoncés au rôle (50a918e9132d) ----------
const { roles } = R.chargerRoles(ROOT);
const liste = Array.isArray(roles) ? roles : roles instanceof Map ? [...roles.values()] : Object.values(roles || {});
const designer = liste.find(r => r.id === 'designer');
check('rôle designer chargé, Bash retiré', !!designer && (designer.droits?.outils_natifs_retires || []).includes('Bash'));
check('ligneOutilsCoupes exportée', typeof R.ligneOutilsCoupes === 'function');
if (designer) {
  check('consigne d\'un fil designer : « Outils coupés pour ce rôle : Bash, PowerShell »', /Outils coupés pour ce rôle : Bash, PowerShell/.test(R.consigneAvecRole(designer, 'fais le visuel')));
  check('bloc système du rôle : même ligne', /Outils coupés pour ce rôle/.test(R.blocRoleSysteme(designer)));
}
const sansRetrait = liste.find(r => !(r.droits?.outils_natifs_retires || []).length && r.droits?.reseau !== 'aucun');
if (sansRetrait) check(`rôle sans retrait (${sansRetrait.id}) : pas de ligne`, !/Outils coupés/.test(R.consigneAvecRole(sansRetrait, 'x')));

// ---------- 4. Phrases d'étape en français (f43072bdc4e8) ----------
const socle = readFileSync(join(ROOT, 'prompts', 'jacquard.md'), 'utf8');
check('socle : les phrases entre deux outils aussi dans la langue de l’utilisateur', /in the user's language, directly and simply, including the short sentences you write between two tools/.test(socle));

// ---------- 5. Délégation écartée pour le quota (a9cc8260379c, 627afc9408ed) ----------
const conf = lireConfigCadrage(ROOT);
const [type, def] = Object.entries(conf.types || {}).find(([, d]) => d.deleguer === 'obligatoire' && d.roles && Object.keys(d.roles).length) || [];
check('un type à délégation obligatoire existe', !!type);
if (type) {
  const bloc = blocCadrage({ det: { type, def, score: 2, motifs: [] } });
  check('quota Claude bas → autre moteur (Gemini, Codex hors confidentiel)', /quota Claude manque/.test(bloc) && /Gemini/.test(bloc) && /confidentiel/.test(bloc), bloc.slice(0, 200));
  check('sinon le dire AVANT de commencer, avec le choix', /AVANT de commencer et laisse-lui le choix/.test(bloc));
}

// ---------- 6. Erreur d'outil explicite (b2c92277b23e) ----------
const schema = { type: 'object', properties: { id: { type: 'string' }, max: { type: 'number' } }, required: ['id'] };
const e = validerArguments(schema, { idd: 'x' }, { outil: 'lire_fil' });
check('erreur d\'arguments : nomme les paramètres attendus', !!e && e.ok === false && /attendus : id\*/.test(e.erreur || ''), JSON.stringify(e));

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
