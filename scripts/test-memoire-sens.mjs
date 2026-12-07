// Mémoire vectorielle des conversations (lot 5, server/memoire-sens.mjs), sur un corpus SYNTHÉTIQUE (aucune vraie
// conversation) : apprentissage LSA local, recherche par le sens qui retrouve un sujet formulé autrement que le plein
// texte, filtres, mode mixte et auto, incrémental (ajout, retrait), N3 masqué (indexation et réponse), base sans texte.
import { ouvrirRecherche, chercherConversations } from '../server/recherche-conversations.mjs';
import { mettreAJourSens, chercherParSens, chercherMixte, chercherSelonMode, termes, morceaux, apprendre, plonger, viderCacheSens, PARAMS } from '../server/memoire-sens.mjs';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-sens-'));
const FTS = join(dir, 'recherche.db'), SENS = join(dir, 'sens.db');
// Petit corpus (≈ 50 mots) : k réduit à 6 dimensions, sinon la SVD garde tout le vocabulaire et ne généralise rien
// (sur le vrai corpus : ~19 000 racines → 128 dimensions).
const P = { ...PARAMS, k: 6, sur: 4 };

// ---------- Corpus synthétique : 5 sujets, vocabulaire qui se recoupe à l'intérieur d'un sujet ----------
const SUJETS = {
  rando: ['randonnée', 'sentier', 'sommet', 'montagne', 'bivouac', 'chaussures', 'dénivelé', 'refuge', 'boussole', 'gourde'],
  emploi: ['candidature', 'recruteur', 'entretien', 'poste', 'lettre', 'motivation', 'salaire', 'contrat', 'embauche', 'CV'],
  robot: ['robot', 'capteur', 'servomoteur', 'microcontrôleur', 'ESP32', 'soudure', 'firmware', 'moteur', 'batterie', 'châssis'],
  cuisine: ['recette', 'farine', 'four', 'pâte', 'beurre', 'sucre', 'cuisson', 'gâteau', 'casserole', 'levure'],
  nas: ['serveur', 'docker', 'conteneur', 'sauvegarde', 'disque', 'réseau', 'proxy', 'certificat', 'tailscale', 'volume'],
};
let graine = 7; const rnd = () => { graine = (graine * 16807) % 2147483647; return graine / 2147483647; };
const phrase = (mots, n) => Array.from({ length: n }, () => mots[Math.floor(rnd() * mots.length)]).join(' ') + '.';
const db = ouvrirRecherche(FTS);
const insConv = db.prepare(`INSERT INTO convs (cle, dossier, source, id, titre, projet, debut, fin, chemin) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const insMsg = db.prepare('INSERT INTO msgs (texte, cle, ligne, auteur, role, horodatage) VALUES (?, ?, ?, ?, ?, ?)');
let nconv = 0;
function conv(sujet, { titre = null, msgs = 4, texte = null, dossier = 'claude-code/nas', projet = 'divers', quand = '2026-11-20T10:00:00Z', sansMots = [] } = {}) {
  const cle = `c${++nconv}`;
  insConv.run(cle, dossier, dossier.split('/')[0], cle, titre || `Conversation ${nconv}`, projet, quand, quand, `${dossier}/fils/${cle}.jsonl`);
  const mots = SUJETS[sujet].filter(m => !sansMots.includes(m));
  for (let i = 0; i < msgs; i++) insMsg.run(texte && i === 0 ? texte : `On parle de ${phrase(mots, 12)} Encore ${phrase(mots, 10)}`, cle, i + 2, i % 2 ? 'claude' : 'proprio', i % 2 ? 'assistant' : 'user', quand);
  insMsg.run(`sortie d'outil ${phrase(mots, 5)}`, cle, msgs + 2, null, 'tool', quand); // jamais indexé par le sens
  return cle;
}
for (const s of Object.keys(SUJETS)) for (let i = 0; i < 12; i++) conv(s, { projet: s === 'robot' ? 'robotique' : 'divers' });
// Cible : un fil d'emploi qui n'emploie JAMAIS le mot « candidature » (ni « CV ») : le plein texte ne peut pas le trouver.
const cible = conv('emploi', { titre: 'Relance du recruteur', sansMots: ['candidature', 'CV'], dossier: 'chatgpt', quand: '2026-10-01T09:00:00Z' });
// Fil privé : parle de santé (sujet N3 de la liste de test).
const PRIVE = { mots: ['santé', 'médecin'], masque: '[extrait privé masqué]', masque_titre: '[titre privé masqué]' };
const privee = conv('cuisine', { titre: 'Rendez-vous médecin', texte: 'Le médecin a parlé de ma santé et du régime : moins de sucre, moins de beurre, la recette du gâteau sans farine.' });
db.close();

try {
  // ---------- Briques ----------
  check('Termes : accents, casse, mots vides, nombres et URL retirés ; pluriels ramenés', JSON.stringify(termes('Les Candidatures envoyées https://x.fr/a 2026 au recruteur')) === JSON.stringify(['candidatu', 'envoy', 'recruteur']), JSON.stringify(termes('Les Candidatures envoyées https://x.fr/a 2026 au recruteur')));
  const mc = morceaux('a'.repeat(30) + '\n\n' + 'b'.repeat(3000), { taille: 1200, max: 6, minCar: 25 });
  check('Morceaux : coupés près de 1 200 caractères, 6 au plus, trop courts ignorés', mc.length === 3 && mc.every(([d, f]) => f - d <= 1200) && morceaux('ok').length === 0, JSON.stringify(mc));
  const mo = apprendre([['a', 'b'], ['a', 'b', 'c'], ['b', 'c'], ['d', 'e'], ['d', 'e', 'f'], ['e', 'f']].flatMap(x => [x, x, x, x]), { ...PARAMS, k: 2, sur: 2, dfMin: 1, dfMaxPart: 1 });
  const cos = (x, y) => x.reduce((s, v, i) => s + v * y[i], 0);
  check('Apprentissage : « a » proche de « c » (même contexte), loin de « f »', cos(plonger(mo, ['a']), plonger(mo, ['c'])) > 0.9 && Math.abs(cos(plonger(mo, ['a']), plonger(mo, ['f']))) < 0.2);
  check('Mot inconnu : pas de vecteur', plonger(mo, ['zzz']) === null);

  // ---------- Construction ----------
  let u = mettreAJourSens(FTS, SENS, { prive: PRIVE, params: P });
  check('Première passe : modèle appris, morceaux projetés (sans les sorties d’outils)', u.reappris && u.total > 0 && u.total === u.morceaux_ajoutes && u.k > 0, JSON.stringify(u));
  const sd = new DatabaseSync(SENS, { readOnly: true });
  const nOutils = sd.prepare('SELECT COUNT(*) n FROM vecs WHERE ligne > 5').get().n;
  const nN3 = sd.prepare('SELECT COUNT(*) n FROM vecs WHERE cle = ? AND n3 = 1').get(privee).n;
  sd.close();
  check('Sorties d’outils jamais projetées', nOutils === 0);
  check('Morceau privé marqué N3 dès l’indexation', nN3 === 1);
  const brut = readFileSync(SENS).toString('latin1');
  check('Base dérivée sans texte de message (phrase du fil privé absente)', !brut.includes('a parlé de ma') && !brut.includes('On parle de'));
  check('Deuxième passe : rien à refaire', mettreAJourSens(FTS, SENS, { prive: PRIVE, params: P }).morceaux_ajoutes === 0);

  // ---------- Recherche ----------
  const mots = chercherConversations(FTS, { requete: 'candidature', limite: 80 });
  check('Plein texte : « candidature » ne trouve pas le fil cible (le mot n’y est pas)', !mots.conversations.some(c => c.conversation === cible));
  const sens = chercherParSens(SENS, FTS, { requete: 'candidature', limite: 20, prive: PRIVE });
  const sujetDe = cle => (Number(cle.slice(1)) - 1 < 60 ? Object.keys(SUJETS)[Math.floor((Number(cle.slice(1)) - 1) / 12)] : cle === cible ? 'emploi' : 'cuisine');
  check('Par le sens : le fil cible est trouvé', sens.conversations.some(c => c.conversation === cible), JSON.stringify(sens.conversations.map(c => c.conversation)));
  check('Par le sens : les 10 premiers sont tous du sujet emploi', sens.conversations.slice(0, 10).every(c => sujetDe(c.conversation) === 'emploi'), JSON.stringify(sens.conversations.slice(0, 10).map(c => sujetDe(c.conversation))));
  const r2 = chercherParSens(SENS, FTS, { requete: 'souder la carte du microcontrôleur', limite: 5, prive: PRIVE });
  check('Question en langage naturel : sujet robotique', r2.conversations.length === 5 && r2.conversations.every(c => sujetDe(c.conversation) === 'robot'));
  check('Réponse : même forme que chercher_conversations (fil, extraits chemin#Lligne, score)', !!r2.conversations[0].fil && /#L\d+$/.test(r2.conversations[0].extraits[0].source_ligne) && r2.conversations[0].score > 0 && r2.mode === 'sens');
  check('Filtre source', chercherParSens(SENS, FTS, { requete: 'candidature', source: 'chatgpt', prive: PRIVE }).conversations.every(c => c.source === 'chatgpt'));
  check('Filtre projet', chercherParSens(SENS, FTS, { requete: 'robot capteur', projet: 'robotique', prive: PRIVE }).conversations.every(c => c.projet === 'robotique'));
  check('Filtre auteur proprio', chercherParSens(SENS, FTS, { requete: 'robot capteur', auteur: 'proprio', prive: PRIVE }).conversations.every(c => c.extraits.every(e => e.auteur === 'proprio')));
  check('Filtre période', chercherParSens(SENS, FTS, { requete: 'recruteur entretien', periode: '2026-10', prive: PRIVE }).conversations.map(c => c.conversation).join() === cible);
  check('Requête sans mot connu : réponse vide avec une note', /vocabulaire/.test(chercherParSens(SENS, FTS, { requete: 'xyzzy' }).note || ''));

  // ---------- N3 ----------
  const rp = chercherParSens(SENS, FTS, { requete: 'régime sucre beurre gâteau', limite: 30, prive: PRIVE });
  const cp = rp.conversations.find(c => c.conversation === privee);
  check('N3 : extrait privé masqué, titre privé masqué, chemin caché', cp && cp.titre === '[titre privé masqué]' && cp.fil === '[privé]' && cp.extraits.some(e => e.texte === '[extrait privé masqué]') && rp.extraits_prives_masques >= 1 && !JSON.stringify(rp).includes('médecin a parlé'), JSON.stringify(cp));
  const rv = chercherParSens(SENS, FTS, { requete: 'régime sucre beurre gâteau', limite: 30, prive: PRIVE, tout_voir: true });
  check('N3 : tout_voir (routines suivi) montre l’extrait', JSON.stringify(rv).includes('médecin a parlé'));
  const rsl = chercherParSens(SENS, FTS, { requete: 'régime sucre beurre gâteau', limite: 30, prive: {} });
  check('N3 : marqué à l’indexation, reste masqué même si la liste du moment est vide', rsl.conversations.find(c => c.conversation === privee)?.extraits.some(e => e.texte === '[extrait privé masqué]'), JSON.stringify(rsl.conversations.find(c => c.conversation === privee)));

  // ---------- Mixte et auto ----------
  const mx = chercherMixte(SENS, FTS, { requete: 'candidature', limite: 15, prive: PRIVE });
  check('Mixte : fusion mots + sens, le fil cible y est, origine indiquée', mx.mode === 'mixte' && mx.conversations.some(c => c.conversation === cible && c.trouve_par.includes('sens')) && mx.conversations.some(c => c.trouve_par.includes('mots')));
  const a1 = chercherSelonMode(FTS, SENS, { requete: 'servomoteur', prive: PRIVE });
  check('Auto : le plein texte trouve → mode mots (comportement d’avant)', a1.mode === 'mots' && a1.conversations.length > 0);
  const a2 = chercherSelonMode(FTS, SENS, { requete: 'comment avancer avec le recruteur sans relancer trop vite', prive: PRIVE });
  check('Auto : rien en plein texte (tous les mots) → mixte, avec une note', a2.mode === 'mixte' && a2.conversations.length > 0 && /sens/.test(a2.note || ''), JSON.stringify({ mode: a2.mode, n: a2.conversations.length }));
  check('Auto sans mémoire par le sens : plein texte seul, sans erreur', chercherSelonMode(FTS, join(dir, 'absent.db'), { requete: 'servomoteur' }).mode === 'mots');
  check('Mode mots forcé', chercherSelonMode(FTS, SENS, { requete: 'comment avancer avec le recruteur sans relancer trop vite', mode: 'mots' }).conversations.length === 0);

  // ---------- Incrémental ----------
  const db2 = new DatabaseSync(FTS);
  db2.prepare('INSERT INTO msgs (texte, cle, ligne, auteur, role, horodatage) VALUES (?, ?, ?, ?, ?, ?)').run('Nouveau message sur le refuge, le sommet et le bivouac de demain, avec la gourde et la boussole.', 'c1', 99, 'proprio', 'user', '2026-11-29T10:00:00Z');
  db2.close();
  u = mettreAJourSens(FTS, SENS, { prive: PRIVE, params: P });
  check('Incrémental : seul le message ajouté est projeté, sans réapprendre', u.morceaux_ajoutes === 1 && !u.reappris, JSON.stringify(u));
  viderCacheSens();
  check('Le nouveau morceau est cherchable', chercherParSens(SENS, FTS, { requete: 'refuge bivouac', limite: 50, extraits: 10 }).conversations.some(c => c.conversation === 'c1' && c.extraits.some(e => e.ligne === 99)));
  const db3 = new DatabaseSync(FTS); db3.prepare('DELETE FROM msgs WHERE cle = ?').run(cible); db3.prepare('DELETE FROM convs WHERE cle = ?').run(cible); db3.close();
  u = mettreAJourSens(FTS, SENS, { prive: PRIVE, params: P });
  check('Fil retiré de l’index plein texte (doublon, devenu privé) : ses vecteurs disparaissent', u.retires === 4 && !chercherParSens(SENS, FTS, { requete: 'recruteur entretien', limite: 80 }).conversations.some(c => c.conversation === cible), JSON.stringify(u));
  u = mettreAJourSens(FTS, SENS, { prive: PRIVE, reapprendre: true, params: P });
  check('Réapprentissage forcé : tous les vecteurs refaits', u.reappris && u.total === u.morceaux_ajoutes, JSON.stringify(u));
  check('Index plein texte absent : erreur claire', /index plein texte absent/.test((() => { try { mettreAJourSens(join(dir, 'x.db'), join(dir, 'y.db')); } catch (e) { return e.message; } })() || ''));
} finally {
  viderCacheSens();
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}
console.log(`\ntest-memoire-sens : ${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
