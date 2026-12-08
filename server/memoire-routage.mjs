// Routage de la mémoire (02/12/2026, fix/memoire-routage). Constat : un agent (Haiku) a rangé « PC fixe de l’utilisateur :
// RX 6800 XT » dans projets/jacquard/memoire.md au lieu du profil de l’utilisateur. Le rangement n'est plus laissé au modèle :
// l'outil memoriser(fait) passe par classerFait(), sans modèle, et le SERVEUR écrit au bon endroit :
//   - fait sur l’utilisateur (matériel, préférences, identité, comptes, horaires, habitudes, règles générales) → mémoire globale
//     (Suivi/profil.md, section « Retenu par Jacquard »), lue par tous les projets ;
//   - fait valable pour un projet (code, décisions, chemins, livrables) → memoire.md du projet.
// Règle par défaut : en cas de doute, global si le sujet est l’utilisateur, projet sinon. Une portée explicite est suivie, sauf
// « projet » pour un fait nettement personnel sans rien du projet (c'est justement l'erreur à éviter) : global, et on le dit.
// Garde-fou (server/apres-outil.mjs) : un Edit/Write de memoire.md qui ajoute un fait nettement personnel est signalé à
// l'agent (retirer la ligne, passer par memoriser). Tout est pur ici, sauf ajouterAuProfil / ajouterAuProjet (fichiers).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const sansAccents = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '');
const forme = s => ` ${sansAccents(s).toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ')} `;

// Sujet = l’utilisateur : il est nommé, ou la phrase est à la 1re personne (fait dicté par lui), ou « il préfère / il a ».
const RE_SUJET = /\bproprio\b|\bj'(ai|aime|utilise|habite|prefere|travaille|suis)\b|\bje (suis|prefere|veux|n'aime|deteste|travaille|joue|me |fais|vais|ne )|\b(mon|ma|mes) (pc|ordi|ordinateur|telephone|portable|ecran|carte|clavier|souris|casque|copine|famille|frere|soeur|pere|mere|parents|compte|adresse|ecole|stage|emploi du temps|horaires?|banque|voiture|appart)\b|\bil (prefere|aime|deteste|veut|a un|a une|utilise|travaille|joue|se leve|se couche)\b/;

const CATEGORIES = [
  ['materiel', /\b(carte graphique|gpu|vram|radeon|nvidia|geforce|rtx ?\d|rx ?\d{3,4}|xtx|cuda|rocm|processeur|cpu|ryzen|intel core|\d+ ?go de ram|ram de \d+|memoire vive|ssd|disque dur|ecran|moniteur|clavier|souris|casque|telephone|smartphone|iphone|pixel ?\d|galaxy|tablette|pc fixe|pc portable|laptop|imprimante|manette|console|ps5|xbox|switch|tv|televiseur)\b/],
  ['preferences', /\b(prefere|preference|aime pas|n'aime|deteste|aime bien|il aime|j'aime|tutoie|tutoiement|vouvoie|ton des messages|style des messages|reponses? courtes?|ne veut pas|veut qu'on|a horreur|agace|irrite|plutot que)\b/],
  ['identite', /\b(s'appelle|ne le \d|ne en \d|age de|\d+ ans\b|habite|vit a|domicile|nationalite|etudiant|eleve ingenieur|ecole|universite|diplome|promo|copine|petite amie|famille|frere|soeur|parents|anniversaire|permis de conduire|langue maternelle)\b/],
  ['comptes', /\b(compte (gmail|google|github|apple|microsoft|perso|pro)|adresse (mail|e-mail|email)|gmail|outlook|abonnement|forfait|banque|carte bancaire|identifiant|login|pseudo|abonne a)\b/],
  ['habitudes', /\b(horaires?|emploi du temps|se leve|se couche|le matin|le soir|la nuit|chaque (jour|semaine|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)|tous les (jours|soirs|matins|lundis|week-ends)|le week-end|d'habitude|habitude|rituel|routine perso|sport|salle de sport|joue (a|aux)|jeux? video|disponible (le|entre)|pas dispo|en cours le|a cours)\b/],
  ['regles', /\b(pour tous les projets|dans tous les projets|tous projets|partout|en general|regle generale|toujours lui|jamais lui|ne jamais lui|quel que soit le projet|dans tous les fils)\b/],
];
const RE_PROJET_FORT = /\b(dans ce projet|pour ce projet|de ce projet|du projet|ce projet|ce depot|du depot|ce code|cette branche|ce chantier|ce livrable)\b/;
const RE_PROJET = /\b(code|fonction|module|classe|fichier|dossier|branche|commit|fusion|merge|rebase|git|tests?|banc|bug|correctif|api|endpoint|route|serveur|build|deploie|deploiement|config|yaml|json|dependance|npm|node|schema|base de donnees|table sql|migration|refactor|conteneur|prompt|outil mcp|decide|decision|choisi|retenu|livrable|version|v\d|prochaine etape|piege|architecture|maquette|chapitre|rapport|diapo|soutenance|candidature a|lettre pour|tp ?\d|projet)\b/;
// Chemin ou nom de fichier : a/b, C:\, fichier.ext, `code`.
const RE_CHEMIN = /(^|[\s(«"'`])(\.{0,2}\/|[a-z]:\\)?[\w.-]+[\\/][\w./\\-]+|\b[\w-]+\.(mjs|js|ts|py|md|yaml|yml|json|sh|ps1|docx|xlsx|pptx|pdf|tex|cjs|html|css)\b|`[^`]+`/i;

/** Signaux d'un fait : catégories personnelles touchées, signaux du projet, sujet l’utilisateur. Pur. */
export function signaux(fait) {
  const f = forme(fait);
  const cats = CATEGORIES.filter(([, re]) => re.test(f)).map(([c]) => c);
  const projetFort = RE_PROJET_FORT.test(f);
  const chemin = RE_CHEMIN.test(String(fait || ''));
  const projet = (projetFort ? 2 : 0) + (chemin ? 2 : 0) + (RE_PROJET.test(f) ? 1 : 0);
  const sujet = RE_SUJET.test(f);
  const perso = cats.length + (sujet ? 1 : 0) + (cats.includes('regles') ? 1 : 0);
  return { cats, sujet, projet, perso, projetFort, chemin };
}

/**
 * Classe un fait : { cible: 'globale' | 'projet', categorie, raison, fort }.
 * portee : 'auto' (défaut) | 'globale' | 'projet'. « fort » = nettement personnel, rien du projet.
 */
export function classerFait(fait, { portee = 'auto' } = {}) {
  const s = signaux(fait);
  const categorie = s.cats.find(c => c !== 'regles') || (s.cats.includes('regles') ? 'regles' : (s.sujet ? 'divers' : null));
  const fort = s.projet === 0 && s.cats.some(c => c !== 'regles') && (s.sujet || ['materiel', 'identite', 'comptes'].some(c => s.cats.includes(c)));
  const p = String(portee || 'auto').toLowerCase().replace(/^global$/, 'globale');
  if (p === 'globale') return { cible: 'globale', categorie: categorie || 'divers', raison: 'portée globale demandée', fort };
  if (p === 'projet') {
    if (fort) return { cible: 'globale', categorie, raison: `portée « projet » demandée, mais c'est un fait sur l’utilisateur (${categorie}) sans rien du projet : rangé dans la mémoire globale`, fort, corrige: true };
    return { cible: 'projet', categorie: null, raison: 'portée projet demandée', fort };
  }
  if (s.perso > s.projet) return { cible: 'globale', categorie: categorie || 'divers', raison: `fait sur l’utilisateur (${categorie || 'divers'})`, fort };
  if (s.projet > s.perso) return { cible: 'projet', categorie: null, raison: s.projetFort ? 'propre à ce projet' : s.chemin ? 'chemin ou fichier du projet' : 'décision ou travail du projet', fort };
  // Égalité (dont aucun signal) : règle par défaut, global si le sujet est l’utilisateur.
  return s.sujet ? { cible: 'globale', categorie: categorie || 'divers', raison: 'doute : le sujet est l’utilisateur → global', fort } : { cible: 'projet', categorie: null, raison: 'doute : rien de personnel → projet', fort };
}

// Refus : secrets (Vaultwarden) et faits privés N3 (ranger_fait_prive).
const RE_SECRET = /\b(mot de passe|password|passwd|mdp|token|jeton d'acces|api[ _-]?key|cle (d'api|api|secrete|privee)|secret|iban|code pin|cvv)\b|\bsk-[a-z0-9]{10,}|\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b/;
const RE_N3 = /\[n3\b|\b(sa sante|problemes? de sante|maladie|medecin|psychologue|psychiatre|traitement medical|sexualite|religion|opinion politique|vote pour)\b/;
export function refusFait(fait) {
  const f = forme(fait);
  if (!String(fait || '').trim()) return 'fait vide';
  if (RE_SECRET.test(f)) return 'pas de secret en mémoire (mot de passe, clé, carte, IBAN) : ces données vont dans Vaultwarden, par l’utilisateur';
  if (RE_N3.test(f)) return 'fait privé (N3) : utilise ranger_fait_prive, jamais la mémoire lue par les agents';
  return null;
}

const NOM_SECTION = 'Retenu par Jacquard'; // nom de section DANS ses fichiers (données) : ne pas renommer
const MOTS_VIDES = new Set('dans pour avec sans sous plus moins tres tout tous toute toutes cette celle celui leur leurs nous vous elle elles sont etre avoir fait faire proprio jacquard aussi comme mais donc alors depuis entre chez vers quand dont'.split(' '));
const jetons = t => (forme(t).match(/[a-z0-9]+/g) || []).filter(w => (w.length >= 4 || /\d/.test(w)) && !MOTS_VIDES.has(w));
// Identifiants : mots avec chiffres, sigles en capitales (RX, XTX, AMD), noms propres hors début de phrase.
const identifiants = t => [...new Set((String(t).match(/\b[\p{L}\p{N}][\p{L}\p{N}.-]*\b/gu) || []).filter((w, i) => /\d/.test(w) || (/^\p{Lu}{2,}$/u.test(w)) || (i > 0 && /^\p{Lu}\p{Ll}+$/u.test(w) && !/^l’utilisateur$/.test(w))).map(w => sansAccents(w).toLowerCase()))];

/** Le fait est-il déjà dans ce texte ? Rend la ligne qui le contient, ou null. Pur. */
export function dejaConnu(texte, fait) {
  const lignes = String(texte || '').split('\n').filter(l => l.trim());
  const ff = forme(fait).trim();
  const ids = identifiants(fait).filter(x => x.length >= 2);
  const js = jetons(fait);
  for (const l of lignes) {
    const fl = forme(l);
    if (ff.length >= 12 && fl.includes(ff)) return l.trim();
    const motsL = new Set(fl.match(/[a-z0-9]+/g) || []);
    if (ids.length >= 2 && ids.every(x => x.split(/[.-]/).every(y => motsL.has(y)))) return l.trim();
    if (js.length >= 3 && js.filter(w => motsL.has(w)).length / js.length >= 0.85) return l.trim();
  }
  return null;
}

const ETIQUETTES = { materiel: 'matériel', preferences: 'préférence', identite: 'identité', comptes: 'compte', habitudes: 'habitude', regles: 'règle générale', divers: 'divers' };
const nettoyer = f => String(f).replace(/\s+/g, ' ').trim().slice(0, 600);
/**
 * Date déjà écrite en tête du fait par l'agent (07/12, mémoire d'Astrolab : « - 2026-12-07 : 2026-12-07 : l’utilisateur a… »).
 * Elle devient la date de la ligne et sort du texte : une seule date par ligne. « 2026-12-05 : », « 05/12 : »,
 * « 5/12/2026 — » ; une date suivie d'autre chose qu'un séparateur (« 12/3 tests ») reste dans le texte. Pur.
 */
export function dateEnTete(fait, date) {
  const f = String(fait ?? '').trim();
  let m = f.match(/^(\d{4})-(\d{2})-(\d{2})(?:\s*[:—–-]\s*|\s+)/);
  if (m) return { date: `${m[1]}-${m[2]}-${m[3]}`, fait: f.slice(m[0].length) };
  m = f.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\s*[:—–-]\s*/);
  if (m && +m[1] >= 1 && +m[1] <= 31 && +m[2] >= 1 && +m[2] <= 12) return { date: `${m[3] || String(date).slice(0, 4)}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`, fait: f.slice(m[0].length) };
  return { date, fait: f };
}

/** Ajoute la ligne dans la section « Retenu par Jacquard » du profil (créée à la fin si absente). Pur : rend le texte. */
export function texteProfilAvec(texte, ligne) {
  const t = String(texte || '').replace(/\s*$/, '\n');
  const lignes = t.split('\n');
  const i = lignes.findIndex(l => /^##\s.*retenu par jacquard/i.test(l));
  if (i < 0) return `${t}\n## ${NOM_SECTION} (outil memoriser : faits sur l’utilisateur, à reclasser dans les sections au-dessus)\n${ligne}\n`;
  let j = i + 1; while (j < lignes.length && !/^##?\s/.test(lignes[j])) j++;
  let k = j; while (k > i + 1 && !lignes[k - 1].trim()) k--;
  lignes.splice(k, 0, ligne);
  return lignes.join('\n');
}

/** Écrit un fait dans la mémoire globale (fichier profil). Rend { ok, deja?, fichier, ligne }. */
export function ajouterAuProfil(fichier, fait, { categorie = 'divers', source = '', date = new Date().toISOString().slice(0, 10) } = {}) {
  ({ fait, date } = dateEnTete(fait, date));
  const avant = existsSync(fichier) ? readFileSync(fichier, 'utf8') : '';
  const d = dejaConnu(avant, fait);
  if (d) return { ok: true, deja: true, fichier, ligne: d };
  const ligne = `- ${date} [${ETIQUETTES[categorie] || categorie}] ${nettoyer(fait)}${source ? ` (source : ${nettoyer(source).slice(0, 120)})` : ''}`;
  const contre = contradictions(avant, fait);
  writeFileSync(fichier, texteProfilAvec(avant, ligne));
  return { ok: true, fichier, ligne, ...(contre.length ? { contredit: contre } : {}) };
}

/** Écrit un fait en bas du memoire.md d'un projet. Rend { ok, deja?, fichier, ligne }. */
export function ajouterAuProjet(fichier, fait, { date = new Date().toISOString().slice(0, 10) } = {}) {
  ({ fait, date } = dateEnTete(fait, date));
  const avant = existsSync(fichier) ? readFileSync(fichier, 'utf8') : "# Mémoire du projet\n\nCe que l'agent doit retenir d'une session à l'autre (préférences, décisions, pièges).\n\n";
  const d = dejaConnu(avant, fait);
  if (d) return { ok: true, deja: true, fichier, ligne: d };
  const ligne = `- ${date} : ${nettoyer(fait)}`;
  const contre = contradictions(avant, fait);
  writeFileSync(fichier, `${avant.replace(/\s*$/, '\n')}${ligne}\n`);
  return { ok: true, fichier, ligne, ...(contre.length ? { contredit: contre } : {}) };
}

/** Fichier de la mémoire globale parmi les fichiers du profil : celui qui s'appelle profil.md, sinon le dernier. */
export const fichierGlobal = profilFiles => (profilFiles || []).find(f => /(^|[\\/])profil\.md$/i.test(f)) || (profilFiles || []).slice(-1)[0] || null;

/** Garde-fou après Edit/Write : lignes ajoutées à un memoire.md qui sont nettement des faits sur l’utilisateur. Pur. */
export function lignesMalRangees(chemin, ajout) {
  if (!/(^|[\\/])memoire\.md$/i.test(String(chemin || ''))) return [];
  return String(ajout || '').split('\n').map(l => l.trim()).filter(l => l.length >= 12 && !/^#/.test(l)).filter(l => { const c = classerFait(l.replace(/^[-*+]\s+/, '')); return c.cible === 'globale' && c.fort; });
}
export const NOTE_MAL_RANGE = l => `Attention : memoire.md est la mémoire de CE projet. ${l.length > 1 ? 'Ces lignes sont' : 'Cette ligne est'} un fait sur l’utilisateur (matériel, préférence, identité, compte, habitude), qui va dans sa mémoire GLOBALE lue par tous les projets :\n${l.slice(0, 5).map(x => `- ${x.slice(0, 200)}`).join('\n')}\nRetire-${l.length > 1 ? 'les' : 'la'} de memoire.md (Edit) et appelle l'outil memoriser avec le fait : le harnais le range au bon endroit.`;

// Contradictions (lot E, 06/12/2026) : au rangement d'un souvenir, une ligne déjà là qui parle de la même chose mais dit
// autre chose (« PC fixe : RX 6800 XT » puis « PC fixe : RTX 4090 », « aime le café » puis « n'aime pas le café »).
// Sans modèle : même sujet = au moins 2 mots en commun et la moitié des mots du plus court ; contradiction = des valeurs
// (nombres, sigles, noms propres, adresses) différentes des deux côtés, ou une négation / une préférence inversée.
// Le serveur range quand même le nouveau fait (il est le plus récent) et demande à l’utilisateur lequel garder.
const PREFIXE_LIGNE = /^\s*[-*+]\s*(?:\d{4}-\d{2}-\d{2}\s*(?:\[[^\]]*\]\s*|:\s*)?)?/;
export const corpsLigne = l => String(l || '').replace(PREFIXE_LIGNE, '').replace(/\s*\(source : [^)]*\)\s*$/, '').trim();
const VIDES_C = new Set('le la les de des du un une et en au aux a il elle je on son sa ses mon ma mes est sont ce cet cette qui que pour par sur avec dans chez plus pas ne n jamais aucun aucune sans tres bien aime adore prefere deteste horreur proprio jacquard'.split(' '));
const POLARITE_NEG = /\b(ne|n'|pas|plus jamais|jamais|aucune?|deteste|a horreur|n'aime)\b/;
const motsC = t => new Set((forme(t).match(/[a-z0-9@._-]+/g) || []).map(w => w.replace(/^[._-]+|[._-]+$/g, '')).filter(w => w.length >= 2 && !VIDES_C.has(w)));
const valeurs = t => new Set([...identifiants(t), ...((sansAccents(t).toLowerCase().match(/[\w.+-]+@[\w.-]+|\b\d[\d.,]*\b/g) || []))].flatMap(v => v.split(/[.-]/).filter(Boolean).length > 1 && !/@/.test(v) ? [v, ...v.split(/[.-]/)] : [v]).filter(v => !/^\d{4}-\d{2}-\d{2}$/.test(v)));

/** Une ligne et un fait se contredisent-ils ? Rend la raison, ou null. Pur. */
export function contredit(ligne, fait) {
  const a = corpsLigne(ligne), b = String(fait || '').trim();
  if (!a || !b || /^\s*#/.test(ligne)) return null;
  const ma = motsC(a), mb = motsC(b);
  const communs = [...ma].filter(w => mb.has(w));
  if (communs.length < 2 || communs.length / Math.min(ma.size, mb.size) < 0.5) return null;
  const va = valeurs(a), vb = valeurs(b);
  const seulA = [...va].filter(v => !vb.has(v) && !mb.has(v)), seulB = [...vb].filter(v => !va.has(v) && !ma.has(v));
  if (seulA.length && seulB.length) return `valeurs différentes (${seulA.slice(0, 3).join(', ')} / ${seulB.slice(0, 3).join(', ')})`;
  if (POLARITE_NEG.test(forme(a)) !== POLARITE_NEG.test(forme(b)) && communs.length / Math.min(ma.size, mb.size) >= 0.6) return 'l’un dit oui, l’autre non';
  return null;
}

/** Lignes d'un texte qui contredisent le fait (3 au plus) : [{ ligne, raison }]. Pur. */
export function contradictions(texte, fait, { max = 3 } = {}) {
  if (dejaConnu(texte, fait)) return [];
  const out = [];
  for (const l of String(texte || '').split('\n')) {
    if (!l.trim() || !/^\s*[-*+]/.test(l)) continue;
    const r = contredit(l, fait);
    if (r) out.push({ ligne: l.trim(), raison: r });
    if (out.length >= max) break;
  }
  return out;
}

/** Entrée « En attente de toi » pour une contradiction (dépôt interne du serveur). Pur : rend la spec de attente.deposer. */
export function demandeContradiction({ fait, contre, ou = 'mémoire' }) {
  const nouveau = nettoyer(fait).slice(0, 300);
  const anciens = (contre || []).map(c => ({ texte: corpsLigne(c.ligne).slice(0, 300), raison: c.raison }));
  const cle = `memoire-contradiction:${sansAccents(nouveau).toLowerCase().replace(/\W+/g, '').slice(0, 60)}:${anciens.map(a => sansAccents(a.texte).toLowerCase().replace(/\W+/g, '').slice(0, 30)).join('|')}`.slice(0, 240);
  const detail = `Je viens de ranger un souvenir (${ou}) qui contredit ${anciens.length > 1 ? 'des souvenirs déjà là' : 'un souvenir déjà là'}.\n\nNouveau : ${nouveau}\n${anciens.map(a => `Ancien : ${a.texte}\n  (${a.raison})`).join('\n')}\n\nLe nouveau est gardé (il est le plus récent). Si c'est bien lui le vrai, oublie l'ancien : le lien préremplit « /oublie … » dans ta saisie, tu verras les lignes avant de confirmer. Si c'est l'ancien le vrai, tape « /oublie » suivi de quelques mots du nouveau.`;
  return { type: 'question', interne: true, cle, titre: `Deux souvenirs se contredisent : « ${nouveau.slice(0, 80)} »`, detail, lien: `#/dire/${encodeURIComponent(`/oublie ${anciens[0]?.texte.slice(0, 120) || ''}`)}` };
}
