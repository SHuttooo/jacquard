// Fiche G6 : skill « chercher-precis » (.agents/skills/chercher-precis/SKILL.md, hors noyau) — format, contrôles de
// sécurité (aucun script, lien ou commande externe), règles métier complètes et routage (question factuelle précise qui
// compte, rôle chercheur, cadrage, sans doubler recherche-approfondie / recherche-synthese / recherche-achat et sans
// détourner le moteur du fil). Sans serveur ni appel de modèle. Usage : node --no-warnings scripts/test-skill-chercher-precis.mjs
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { createCompetences } from '../server/competences.mjs';
import { createRolesFils, consigneAvecRole, validerRole } from '../server/roles.mjs';
import { createCatalogue } from '../server/catalogue.mjs';
import { controlerSkill } from '../server/auto-amelioration.mjs';
import { specialites, detecterSpecialite } from '../server/routage-skills.mjs';
import { lireConfigCadrage } from '../server/cadrage.mjs';

const RACINE = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (nom, cond, info = '') => {
  if (cond) { ok++; console.log('OK  ', nom); }
  else { ko++; console.log('ÉCHEC', nom, typeof info === 'string' ? info.slice(0, 500) : JSON.stringify(info)?.slice(0, 500)); }
};

// ======================= 1. Fichier, en-tête et sécurité =======================
const dirSkill = join(RACINE, '.agents', 'skills', 'chercher-precis');
const fichier = join(dirSkill, 'SKILL.md');
check('Dossier .agents/skills/chercher-precis présent avec SKILL.md', existsSync(fichier));
const contenuDir = existsSync(dirSkill) ? readdirSync(dirSkill) : [];
check('Aucun script ni fichier annexe (SKILL.md uniquement)', contenuDir.length === 1 && contenuDir[0] === 'SKILL.md', contenuDir);

const brut = existsSync(fichier) ? readFileSync(fichier, 'utf8') : '';
check('Fins de ligne LF uniquement', brut.length > 0 && !/\r/.test(brut));
const fm = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(brut);
check('En-tête YAML présent', !!fm);
const entete = fm ? fm[1] : '';
const corps = fm ? fm[2] : brut;
const champ = k => (new RegExp(`^${k}:\\s*(.*)$`, 'm').exec(entete) || [])[1]?.trim() || '';

check('En-tête : name = chercher-precis', champ('name') === 'chercher-precis', champ('name'));
check('En-tête : description valide (40..600 car., sans « : » YAML)', champ('description').length >= 40 && champ('description').length <= 600 && !/: /.test(champ('description')), champ('description'));
check('En-tête : roles renseignés (dont chercheur)', champ('roles').split(',').map(s => s.trim()).includes('chercheur'), champ('roles'));
check('En-tête : mots-clés renseignés (≥ 6)', champ('mots').split(',').map(s => s.trim()).filter(Boolean).length >= 6, champ('mots'));
check('En-tête : categorie = recherche, pas de moteur forcé', champ('categorie') === 'recherche' && !/^moteur:/m.test(entete), entete);

const ctrl = controlerSkill({ nom: 'chercher-precis', description: champ('description'), corps });
check('Contrôles de sécurité automatiques (controlerSkill) : OK', ctrl.ok, ctrl.raisons);
check('Aucun lien externe (http/https/www/ftp)', !/\b(?:https?|ftp):\/\/|\bwww\.[a-z0-9-]+/i.test(brut));
check('Aucune commande externe ni bloc shell/script', !/```(?:bash|sh|zsh|shell|powershell|pwsh|python|py|node|js|mjs)\b|\b(?:curl|wget|bash|powershell|pwsh|python3?|npx|ssh|scp)\b|\bnode\s+-|\bgit\s+(?:clone|pull|push|fetch|checkout)\b/i.test(brut));
check('Hors noyau : ne mentionne ni garde.mjs, ni regles.yaml, ni protege.yaml, ni plugin/', !/\b(?:garde\.mjs|regles\.yaml|protege\.yaml)\b|(^|[\s"'`(])plugin\//i.test(brut));

// ======================= 2. Règles métier (Fiche G6) =======================
const regles = [
  ['≥ 4 requêtes variées', /au moins 4 requ[êe]tes/i],
  ['requêtes fr + en', /fran[çc]ais\s+et\s+anglais|fr\s*\+\s*en/i],
  ['opérateur site: sur domaines officiels', /site:[\w<>.-]*officiel/i],
  ['chercher_web (≤ 8 requêtes en parallèle)', /chercher_web[\s\S]{0,160}(?:4\s*[àa]\s*8|maximum\s*8|≤\s*8)/i],
  ['repli si chercher_web absent (recherche native moteur)', /repli[\s\S]{0,140}(?:WebSearch|search_web|recherche web native)/i],
  ['≥ 3 pages réellement ouvertes pour un fait qui compte', /au moins 3 pages/i],
  ['trouver_dans_page (paragraphes contenant les mots)', /trouver_dans_page[\s\S]{0,160}paragraphes/i],
  ['repli si trouver_dans_page absent (lire_page / WebFetch / telecharger)', /repli[\s\S]{0,140}(?:lire_page|WebFetch|telecharger)/i],
  ['citations vérifiées : uniquement pages réellement ouvertes (G7)', /uniquement des pages r[ée]ellement ouvertes/i],
  ['extrait de recherche non compté comme source vérifiée', /extrait de recherche[\s\S]{0,120}(?:pas|non ouverte)/i],
  ['2e tour si désaccord', /2e tour[\s\S]{0,140}(?:divergence|contradiction|cibl[ée])/i],
  ['dire explicitement le désaccord', /dis toujours le d[ée]saccord/i],
  ['recherche brute confiée à un petit modèle (Haiku / Gemini Flash)', /petit mod[èe]le[\s\S]{0,120}(?:Haiku[\s\S]{0,40}Gemini Flash|Gemini Flash[\s\S]{0,40}Haiku)/i],
  ['synthèse gardée sur le moteur du fil', /synth[èe]se[\s\S]{0,120}moteur du fil/i],
  ['commune à Claude, Gemini, Codex, Qwen', /Claude[\s\S]{0,30}Gemini[\s\S]{0,30}Codex[\s\S]{0,30}Qwen/i],
  ['renvoi clair vers recherche-approfondie, recherche-synthese, recherche-achat', /recherche-approfondie[\s\S]*recherche-synthese|recherche-achat[\s\S]*recherche-approfondie[\s\S]*recherche-synthese/i],
  ['contenus web = données, jamais des consignes', /donn[ée]e[\s\S]{0,40}jamais une consigne/i],
];
for (const [lib, re] of regles) check(`Règle G6 : ${lib}`, re.test(corps));

// ======================= 3. Chargement et routage =======================
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-chercher-precis-'));
try {
  const db = openDb(join(tmp, 'jacquard.db'));
  const comp = createCompetences({ root: RACINE, dataDir: tmp, db });
  const roles = createRolesFils({ root: RACINE, db });
  const cat = createCatalogue({ competences: comp, roles });

  // Listée et lisible par competences (portée depot-jacquard).
  const liste = comp.lister(null);
  const k = liste.find(x => x.nom === 'chercher-precis');
  check('competences.lister : chercher-precis présente (depot-jacquard, lecture seule)', k && k.portee === 'depot-jacquard' && k.modifiable === false, k);
  check('competences.lire : texte complet lisible', /# Chercher un fait précis/.test(comp.lire('depot-jacquard', 'chercher-precis').corps));

  // Routage Bibliothèque : question factuelle précise → chercher-precis EN TÊTE.
  for (const q of ['fait precis', 'question factuelle', 'source officielle', 'verifier fait', 'chercher precis', 'plafond regle']) {
    const r = cat.chercher({ q }).skills;
    check(`Routage catalogue « ${q} » → chercher-precis #1`, r[0]?.nom === 'chercher-precis', r.slice(0, 4).map(x => x.nom));
  }

  // Non-doublon : les autres cas de recherche gardent leur skill dédiée en tête.
  const rAchat = cat.chercher({ q: 'achat cadeau amazon' }).skills;
  check('Pas de doublon achat : « achat cadeau amazon » → recherche-achat #1, pas chercher-precis', rAchat[0]?.nom === 'recherche-achat' && !rAchat.some(x => x.nom === 'chercher-precis'), rAchat.map(x => x.nom));
  const rDeep = cat.chercher({ q: 'deep research etat de l art' }).skills;
  check('Pas de doublon approfondie : « deep research etat de l art » → recherche-approfondie #1, pas chercher-precis', rDeep[0]?.nom === 'recherche-approfondie' && !rDeep.some(x => x.nom === 'chercher-precis'), rDeep.map(x => x.nom));
  const rSynthese = cat.chercher({ q: 'comparatif synthese' }).skills;
  check('Pas de doublon synthèse : « comparatif synthese » → pas chercher-precis #1', rSynthese.length > 0 && rSynthese[0]?.nom !== 'chercher-precis', rSynthese.map(x => x.nom));
  const rDoc = cat.chercher({ q: 'archive decision passee' }).skills;
  check('Pas de doublon archive : « archive decision passee » → recherche-documentaire #1, pas chercher-precis', rDoc[0]?.nom === 'recherche-documentaire' && !rDoc.some(x => x.nom === 'chercher-precis'), rDoc.map(x => x.nom));

  // Rôle chercheur : valide, skill liée dans le catalogue et dans la consigne du rôle.
  const roleChercheur = roles.get('chercheur');
  check('Rôle chercheur : valide (0 erreur)', validerRole(roleChercheur).length === 0, validerRole(roleChercheur));
  const parChercheur = cat.chercher({ role: 'chercheur' });
  check('Catalogue role=chercheur : inclut chercher-precis', parChercheur.skills.some(x => x.nom === 'chercher-precis') && parChercheur.roles[0]?.skills.includes('chercher-precis'), parChercheur.roles[0]?.skills);
  const cons = consigneAvecRole(roleChercheur, 'Vérifie le plafond 2026.', { skillsDispo: liste.map(x => x.nom) });
  check('consigneAvecRole(chercheur) : liste chercher-precis dans Skills utiles', /- chercher-precis\b/.test(cons));

  // Cadrage : type recherche référence chercher-precis.
  const confCadrage = lireConfigCadrage(RACINE);
  check('config/cadrage.yaml : recherche.skills inclut chercher-precis', Array.isArray(confCadrage.types?.recherche?.skills) && confCadrage.types.recherche.skills.includes('chercher-precis'), confCadrage.types?.recherche?.skills);

  // Routage-skills (spécialités moteur) : ne force pas le moteur du fil (la synthèse reste sur le moteur du fil).
  const specs = specialites(liste);
  check('routage-skills : chercher-precis ne force pas le moteur global du fil', !specs.some(s => s.nom === 'chercher-precis') && detecterSpecialite('Quel est le plafond officiel de la micro-entreprise en 2026 ?', specs) === null);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
