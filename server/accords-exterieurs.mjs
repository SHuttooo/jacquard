// Actions vers l'extérieur : accord EXPLICITE de l’utilisateur, par-dessus le modèle (règle du 29/11/2026 : « tout ce qui a un
// impact avec l'extérieur, il faut toujours demander l'avis à l'utilisateur. Il pourra envoyer un mail, mais il faudra un
// truc explicite à l'oral ou un clic du brouillon du mail. […] Par-dessus le modèle et pas directement depuis le modèle »).
//
// Le garde (server/garde.mjs, noyau) ne PERMET jamais une action vers l'extérieur : il la demande (patron) ou la refuse
// (autres agents), avec une raison marquée « EXTÉRIEUR ». L'accord ne peut venir que de l’utilisateur, par un canal que le modèle
// ne peut pas produire :
//   - un clic dans l'interface (carte « En attente de toi », carte « Message proposé »), route authentifiée par SA session ;
//   - une phrase qu'il tape (ou dicte) lui-même en première ligne d'un message, avec le NUMÉRO de la carte : « ok Q12 »,
//     « envoie E7 ». Notée seulement par la route de l'interface POST /api/threads/:id/messages quand la session est celle
//     de l’utilisateur — jamais d'après l'auteur d'un message en base (un relais, un réveil ou ecrire_a_un_fil y mettent parfois
//     « proprio ») ni d'après le texte d'un agent.
//   - (troisième canal, 03/12, server/accord-transmis.mjs, noyau) un message de l’utilisateur TRANSMIS tel quel par un autre fil
//     (lancer_fil / ecrire_a_un_fil avec message_proprio: true). Le serveur relit lui-même le message dans la base et
//     vérifie qu'il correspond à une SAISIE de l’utilisateur (table saisies_proprio, notée seulement par la même route de
//     l'interface : même fil, même empreinte du texte, écart ≤ 15 min). Il ne vaut que pour une demande déposée dans le fil
//     qui a reçu le message, moins de 24 h après, pour une action NOMMÉE dans le message (règle stricte : programme,
//     sous-commande et cible principale d'une commande ; fichier d'une écriture ; libellé fixé d'un outil Jacquard), une
//     fois par action. Jamais pour l'argent, une suppression, une demande renforcée (portée), une règle absolue du garde
//     ou une commande que le garde ne sait pas lire (RAISONS_JAMAIS_TRANSMIS ci-dessous), ni pour un outil hors de sa
//     liste fermée (PR, connecteurs, données privées N3, Google…). Interrupteur : config/protege.yaml › accord_transmis.
//     Un texte écrit par un agent, même s'il cite l’utilisateur, n'est jamais un accord.
// Un accord = une action, contenu figé : la carte garde l'action exacte (commande, ou message + empreinte des pièces
// jointes) ; le serveur exécute CETTE action, une fois. Tout changement de contenu exige un nouvel accord.
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';

export const MARQUE_EXT = 'EXTÉRIEUR';
/** Les raisons d'une demande du garde disent-elles « action vers l'extérieur » ? (jamais de règle « toujours » alors) */
export const estExterieur = raisons => [].concat(raisons || []).some(r => String(r || '').includes(MARQUE_EXT));
// Titre de la carte (audit du 30/11) : « Vers l'extérieur » seulement pour un vrai effet hors du NAS (réseau, envoi,
// publication). Une commande que le garde ne sait pas lire (doute) garde les mêmes protections (marque EXTÉRIEUR : jamais
// de « toujours », jamais l'arbitre Turbo) mais s'annonce honnêtement : « À vérifier ».
export function prefixeExterieur(raisons) {
  const ext = [].concat(raisons || []).filter(r => String(r || '').includes(MARQUE_EXT));
  if (!ext.length) return '';
  return ext.every(r => /EXTÉRIEUR — doute/.test(String(r))) ? 'À vérifier (commande que le garde ne sait pas lire) — ' : 'Vers l’extérieur — ';
}

// Débuts de commande qu'aucune règle « toujours autoriser » ne doit couvrir (réseau, envoi, publication).
export const PREFIXE_EXTERIEUR = /^(curl|wget2?|aria2c|https?|xh|nc|ncat|netcat|socat|telnet|ssh|scp|sftp|ftp|lftp|rsync|sendmail|msmtp|mutt|mailx|mail|swaks|gh|glab|hub|ngrok|rclone|aws|gcloud|az|vercel|netlify|wrangler|heroku|firebase|twine|tailscale|dig|nslookup|ping|npx|pnpx|bunx|docker|podman|kubectl|Invoke-WebRequest|iwr|Invoke-RestMethod|irm|Send-MailMessage|git (push|send-email|remote|config|credential)|(npm|pnpm|yarn|cargo|gem|poetry) (publish|login|adduser|token|push|owner|deploy))\b/i;

const normaliser = s => String(s || '').trim().split('\n')[0].normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const VERBES = '(?:ok|oui|valide|valider|je valide|accord|d accord|confirme|je confirme|go|vas y|envoie|envoie le|envoie la|envoyer|tu peux envoyer|execute|lance|autorise|j autorise)';
const MOTS = '(?: (?:le|la|l|ce|cette))?(?: (mail|message|envoi|demande|accord|carte|commande|action))?';
const RX_PHRASE = new RegExp(`^${VERBES}${MOTS} ?(?:(q|e)|(?:numero|no|n) ?)? ?(\\d{1,7})$`);
/**
 * Phrase d'accord de l’utilisateur (première ligne de son message, casse, accents et ponctuation ignorés) :
 * « ok Q12 », « oui q12 », « valide la demande 12 » → { type: 'demande', id: 12 } ; « envoie E7 », « envoie le mail 7 »
 * → { type: 'envoi', id: 7 }. Sans lettre ni mot qui dise quelle carte (« ok 12 ») : null, rien n'est validé.
 */
export function reconnaitrePhrase(texte) {
  const m = normaliser(texte).match(RX_PHRASE);
  if (!m) return null;
  const [, mot, lettre, n] = m;
  const type = lettre === 'q' || /^(demande|accord|carte|commande|action)$/.test(mot || '') ? 'demande' : lettre === 'e' || /^(mail|message|envoi)$/.test(mot || '') ? 'envoi' : null;
  if (!type || (lettre === 'q' && /^(mail|message|envoi)$/.test(mot || '')) || (lettre === 'e' && /^(demande|accord|carte|commande|action)$/.test(mot || ''))) return null;
  return { type, id: Number(n) };
}

/** Pièces jointes d'un envoi, chemins sûrs du dossier du projet (même règle que l'envoi). */
export function cheminsPieces(e, base) {
  let l = []; try { l = JSON.parse(e.pieces_jointes || '[]'); } catch {}
  return l.map(rel => {
    const full = resolve(base, String(rel)), r = relative(base, full);
    if (r.startsWith('..') || isAbsolute(r) || !existsSync(full) || !statSync(full).isFile()) throw new Error(`pièce jointe introuvable dans le projet : ${rel}`);
    if (/\.env|\.ssh|token|credentials|\.db$/i.test(full)) throw new Error(`pièce jointe refusée (fichier sensible) : ${rel}`);
    return { rel: String(rel), full };
  });
}
/**
 * Empreinte d'un message proposé : compte, destinataires, copie, objet, texte ET contenu de chaque pièce jointe. Notée quand
 * la carte est créée ou modifiée par l’utilisateur ; revérifiée au clic « Envoyer » (et à la phrase « envoie E<n> ») : si un
 * fichier joint a changé depuis (un agent l'a réécrit), l'envoi est refusé et la carte remise à jour.
 */
export function empreinteEnvoi(e, base) {
  const pj = cheminsPieces(e, base).map(p => ({ rel: p.rel, sha256: createHash('sha256').update(readFileSync(p.full)).digest('hex') }));
  // reponse_a (lot 5) : le mail auquel on répond (fil, citation) fait partie du contenu figé ; absent = empreinte inchangée.
  const v = { canal: e.canal || '', compte: e.compte || '', destinataires: e.destinataires || '', cc: e.cc || '', objet: e.objet || '', texte: e.texte || '', pj, ...(e.reponse_a ? { reponse_a: String(e.reponse_a) } : {}) };
  return createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 32);
}

// Demandes qu'un message transmis (troisième canal, server/accord-transmis.mjs) ne valide JAMAIS, quelle que soit sa
// formulation : elles restent au clic (ou à la phrase « ok Q<n> ») de l’utilisateur. Motifs sur le titre, la cible, les raisons
// et l'outil de la demande, sans accents ni casse ; « doute » sur les raisons brutes du garde.
export const RAISONS_JAMAIS_TRANSMIS = [
  { nom: 'argent', motif: /\b(paiement|payer|paye[rz]?|paypal|payment|argent|virement|achat|achet|carte bancaire|iban|bourse|crypto|wealthfolio|ghostfolio|factur|abonnement|transaction|stripe|banque|bancaire)/ },
  { nom: 'suppression définitive', motif: /\b(suppression|supprim|effac|delete|destruction|detrui|definitiv|corbeille|purge|vider)/ },
  { nom: 'règle absolue du garde', motif: /\b(noyau|intouchable|insupprimable|protege|regle absolue|interdit)/ },
  { nom: 'commande que le garde ne sait pas lire', brut: /EXTÉRIEUR — doute/ },
];
// Outils jamais validés par un message transmis, même nommés (ils montrent sur leur carte ce que l’utilisateur valide).
export const OUTILS_JAMAIS_TRANSMIS = /^(ouvrir_pr|connecteurs|classement|conversations_privees|lire_fait_prive|google_.*|envoi.*|natif:(?!(Bash|PowerShell|Write|Edit|MultiEdit)$).*)$/;
