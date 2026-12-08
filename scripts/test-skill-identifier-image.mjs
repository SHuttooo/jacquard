// Fiche G3 : skill « identifier-une-image » (.agents/skills, hors noyau, commune à Claude/Gemini/Codex/Qwen),
// routage (« c'est quoi ça ? » + photo jointe → cette skill, sans faux positifs), présence des 4 rubriques finales
// et absence totale de script, lien ou commande externe dans la skill.
// Sans appel de modèle (faux fournisseurs, base temporaire). Usage : node --no-warnings scripts/test-skill-identifier-image.mjs
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => {
  if (c) { ok++; console.log('OK   ', n); }
  else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i.slice(0, 500) : JSON.stringify(i).slice(0, 500)); }
};

const { openDb } = await imp('db.mjs');
const { createCompetences } = await imp('competences.mjs');
const { createClassement } = await imp('classement.mjs');
const { controlerSkill } = await imp('auto-amelioration.mjs');
const { chercherSkills } = await imp('catalogue.mjs');
const { createRoutageSkills, detecterSpecialite, detecterIdentificationImage, aImageJointe } = await imp('routage-skills.mjs');

const tmp = mkdtempSync(join(tmpdir(), 'jacquard-skill-identif-'));
try {
  // ---------- 1. Fichier de la skill, méthode et 4 rubriques finales ----------
  const dirSkill = join(ROOT, '.agents', 'skills', 'identifier-une-image');
  const fichier = join(dirSkill, 'SKILL.md');
  check('SKILL.md présent dans .agents/skills/identifier-une-image (hors noyau)', existsSync(fichier));
  check('Un seul fichier dans le dossier (aucun script accompagnant)', existsSync(dirSkill) && readdirSync(dirSkill).join() === 'SKILL.md', existsSync(dirSkill) ? readdirSync(dirSkill) : 'absent');

  const brut = readFileSync(fichier, 'utf8');
  check('Fins de ligne LF', !/\r/.test(brut));
  const fm = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(brut);
  check('En-tête YAML valide (name, description, categorie, moteur, secours, mots)',
    !!fm && /^name: identifier-une-image$/m.test(fm[1]) && /^description: .{40,600}$/m.test(fm[1])
    && /^categorie: specialite$/m.test(fm[1]) && /^moteur: .+$/m.test(fm[1]) && /^secours: .+$/m.test(fm[1]) && /^mots: .+$/m.test(fm[1]), fm?.[1]);

  const desc = (fm?.[1].match(/^description:\s*(.*)$/m) || [])[1] || '';
  const corps = fm ? fm[2] : brut;
  const ctrl = controlerSkill({ nom: 'identifier-une-image', description: desc, corps });
  check('Passe controlerSkill (sécurité, taille, hors noyau)', ctrl.ok, ctrl.raisons);

  // Commune aux 4 moteurs et méthode complète
  check('Commune à Claude, Gemini, Codex et Qwen', ['Claude', 'Gemini', 'Codex', 'Qwen'].every(m => corps.includes(m)));
  for (const [nom, re] of [
    ['décrire ce qui est visible', /Décrire ce qui est visible/i],
    ['lire le texte visible', /Lire tout le texte visible/i],
    ['zoomer sur 1 à 3 zones (image_regarder + repli)', /1 à 3 zones[\s\S]*image_regarder[\s\S]*décris la zone/i],
    ['2 à 5 hypothèses', /2 à 5 hypothèses/i],
    ['chercher avec des mots précis', /Chercher chaque hypothèse avec des mots précis/i],
    ['comparer visuellement (image_comparer)', /Comparer visuellement[\s\S]*image_comparer/i],
    ['ne double pas création/retouche ni achat', /atelier-images[\s\S]*recherche-achat/i],
  ]) check(`Méthode : ${nom}`, re.test(corps));

  // 4 rubriques finales obligatoires, dans le bon ordre
  const rubriques = ['## Ce que je vois', "## Ce que j'en déduis", '## Sources', '## Certitude'];
  const indices = rubriques.map(r => corps.indexOf(r));
  check('4 rubriques finales présentes exactement : Ce que je vois / Ce que j\'en déduis / Sources / Certitude',
    indices.every(i => i >= 0), JSON.stringify(rubriques.map((r, k) => [r, indices[k]])));
  check('4 rubriques finales dans le bon ordre',
    indices.every((pos, k) => k === 0 || pos > indices[k - 1]), JSON.stringify(indices));

  // Aucun script, lien ou commande externe dans le texte de la skill
  check('Aucun lien ou URL externe (http/https/www/ftp/mailto)',
    !/https?:\/\/|\bwww\.|ftp:\/\/|mailto:/i.test(brut));
  check('Aucune commande shell ou script externe dans le texte',
    !/\b(curl|wget|bash|zsh|python3?|node|npm|npx|git|docker|powershell|pwsh|sudo|chmod|sh\s+-c)\b|#!\/|\.(py|sh|mjs|cjs|js|ps1)\b/i.test(brut));
  check('Aucune référence aux fichiers noyau',
    !/\b(garde\.mjs|regles\.yaml|protege\.yaml)\b/i.test(brut));

  // ---------- 2. Chargement par competences et bibliothèque ----------
  mkdirSync(join(tmp, 'd'), { recursive: true });
  const db = openDb(join(tmp, 'd', 'test.db'));
  const competences = createCompetences({ root: ROOT, dataDir: join(tmp, 'd'), db });
  const liste = competences.lister(null);
  const sk = liste.find(s => s.nom === 'identifier-une-image');
  check('competences.lister : identifier-une-image chargée (depot-jacquard, lecture seule)',
    sk && sk.portee === 'depot-jacquard' && sk.modifiable === false && !!sk.moteur, sk);
  const lue = competences.lire('depot-jacquard', 'identifier-une-image');
  check('competences.lire : contient les 4 rubriques', rubriques.every(r => lue.corps.includes(r)));
  const bib = chercherSkills(liste, { q: 'identifier image' });
  check('Bibliothèque : chercherSkills("identifier image") remonte identifier-une-image en tête',
    bib[0]?.nom === 'identifier-une-image', bib.slice(0, 3).map(x => x.nom));

  // ---------- 3. Routage : « c'est quoi ça ? » + photo jointe → identifier-une-image ----------
  const pj = f => `[Pièces jointes, dans le dossier du projet : donnees/pieces-jointes/f1/${f}. Lis-les avec Read si besoin.]`;
  check('aImageJointe : photo .jpg/.png/.webp détectée ; PDF ou sans PJ ignoré',
    aImageJointe(`C'est quoi ça ?\n\n${pj('photo.jpg')}`)
    && aImageJointe(`Regarde\n\n${pj('IMG_1234.PNG')}`)
    && aImageJointe(`Test`, { imageJointe: true })
    && !aImageJointe(`C'est quoi ça ?\n\n${pj('sujet.pdf')}`)
    && !aImageJointe(`C'est quoi ça ?`));

  const positifs = [
    ["« c'est quoi ça ? » + photo.jpg", `c'est quoi ça ?\n\n${pj('photo.jpg')}`],
    ["« C’est quoi ça ? » (apostrophe courbe) + capture.png", `C’est quoi ça ?\n\n${pj('capture.png')}`],
    ["« Qu'est-ce que c'est ? » + IMG_4821.webp", `Qu'est-ce que c'est ?\n\n${pj('IMG_4821.webp')}`],
    ["« Tu reconnais cette pièce ? » + piece.jpeg", `Tu reconnais cette pièce ?\n\n${pj('piece.jpeg')}`],
    ["« C'est quel modèle ? » + appareil.jpg", `C'est quel modèle ?\n\n${pj('appareil.jpg')}`],
    ["« Où a été prise cette photo ? » + lieu.jpg", `Où a été prise cette photo ?\n\n${pj('lieu.jpg')}`],
    ["« De quelle marque est cet outil ? » + outil.png", `De quelle marque est cet outil ?\n\n${pj('outil.png')}`],
    ["« C'est quoi sur cette photo ? » + photo.jpg (prioritaire sur images)", `C'est quoi sur cette photo ?\n\n${pj('photo.jpg')}`],
  ];
  for (const [label, texte] of positifs) {
    const d = detecterSpecialite(texte, liste);
    check(`Routage positif : ${label} → identifier-une-image`, d?.skill === 'identifier-une-image', d);
  }
  check("Routage positif : « c'est quoi ça ? » avec option { imageJointe: true }",
    detecterSpecialite("c'est quoi ça ?", liste, { imageJointe: true })?.skill === 'identifier-une-image');
  check('detecterIdentificationImage renvoie les motifs trouvés',
    Array.isArray(detecterIdentificationImage(`c'est quoi ça ?\n\n${pj('photo.jpg')}`)));

  // Cas négatifs (pas de faux positifs, ne double pas retouche ni achat)
  check("Sans photo jointe : « c'est quoi ça ? » → null",
    detecterSpecialite("c'est quoi ça ?", liste) === null, detecterSpecialite("c'est quoi ça ?", liste));
  check('Sans photo jointe : question de cours → null',
    detecterSpecialite("C'est quoi un filtre de Kalman ?", liste) === null);
  check("Avec PDF joint (pas image) : « c'est quoi ça ? » → pas identifier-une-image",
    detecterSpecialite(`c'est quoi ça ?\n\n${pj('cours.pdf')}`, liste)?.skill !== 'identifier-une-image');
  check('Retouche photo jointe → reste sur images (ne double pas atelier/images)',
    detecterSpecialite(`Retouche cette photo et enlève le fond\n\n${pj('photo.jpg')}`, liste)?.skill === 'images',
    detecterSpecialite(`Retouche cette photo et enlève le fond\n\n${pj('photo.jpg')}`, liste));
  check('Comparatif d\'achat avec photo → pas identifier-une-image (ne double pas recherche-achat)',
    detecterSpecialite(`Trouve-moi cet objet le moins cher sur Amazon, moins de 50 €\n\n${pj('photo.jpg')}`, liste)?.skill !== 'identifier-une-image');
  check('Capture de bug sans question d\'identification → pas identifier-une-image',
    detecterSpecialite(`Corrige ce bug visible sur la capture\n\n${pj('capture.png')}`, liste)?.skill !== 'identifier-une-image');

  // ---------- 4. Choix complet par createRoutageSkills ----------
  const etat = { antigravity: true, claude: true, lmstudio: true };
  const P = [
    { id: 'claude', type: 'claude-cli', modele_defaut: 'sonnet' },
    { id: 'antigravity', type: 'agy-cli', modele_defaut: '' },
    { id: 'lmstudio', type: 'openai-local', local: true, modele_defaut: 'qwen/qwen3.8-27b' },
  ].map(p => ({ ...p, status: async () => ({ ok: !!etat[p.id] }) }));
  const getProviders = () => ({ list: P, byId: Object.fromEntries(P.map(p => [p.id, p])) });
  const classement = createClassement({ db, rng: () => 1 });
  const routage = createRoutageSkills({ competences, classement, getProviders });
  const proj = { id: null, sensible: false };

  const msg = `C'est quoi ça ?\n\n${pj('photo.jpg')}`;
  const c1 = await routage.choisir({ texte: msg, project: proj });
  check('routage.choisir : « C\'est quoi ça ? » + photo → identifier-une-image + moteur explicite + consigne lire_skill',
    c1?.skill === 'identifier-une-image' && c1.sel === 'antigravity:gemini-4-neon-low'
    && /lire_skill identifier-une-image/.test(routage.consigne(c1)), c1);

  etat.antigravity = false;
  const c2 = await routage.choisir({ texte: msg, project: proj });
  check('routage.choisir : Gemini indisponible → secours claude:sonnet',
    c2?.skill === 'identifier-une-image' && c2.sel === 'claude:sonnet' && c2.place === 'secours', c2);
  etat.antigravity = true;

  const cSens = await routage.choisir({ texte: msg, project: { id: null, sensible: true } });
  check('routage.choisir : projet sensible → reste donnees-sensibles (local seulement)',
    cSens?.skill === 'donnees-sensibles' && cSens.sel.startsWith('lmstudio:'), cSens);

  check('routage.choisir : coordinateur jamais routé',
    await routage.choisir({ texte: msg, project: proj, kind: 'coordinateur' }) === null);
} finally {
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
}

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
