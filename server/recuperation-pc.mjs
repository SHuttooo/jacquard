// « Récupère X dans Téléchargements » sans carte (accord B du 30/11) : conditions vérifiées PAR LE SERVEUR, jamais par l'agent.
// L'outil recuperer_telechargement (server/routes-agents.mjs) n'agit que si :
//  1. l'interrupteur `garde.telechargements_pc_sans_carte` de config/regles.yaml vaut true (fermé par défaut : l’utilisateur l'ouvre) ;
//  2. le DERNIER message de l’utilisateur dans ce fil (rôle user, auteur « proprio » : pas un mail ni une sortie d'outil, pas un
//     message d'agent) cite « téléchargement(s) » ou « downloads » ET le fichier demandé ;
//  3. le nom est simple (contrôlé ici, puis encore côté PC : electron/telechargements-pc.cjs).
import { join } from 'node:path';

export const sansAccents = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export const receptionPC = root => join(process.env.JACQUARD_TEST_DIR || join(root, 'data'), 'pc-reception');

/** Interrupteur d'accord B (regles.yaml, section garde) : seulement la valeur booléenne true l'ouvre. */
export const interrupteurOuvert = regles => regles?.garde?.telechargements_pc_sans_carte === true;

/** Nom simple (pas de chemin) ; joker « * » permis. Rend null si bon, sinon la raison du refus. */
export function refusNom(nom) {
  const n = String(nom ?? '');
  if (!n.trim() || n.length > 200) return 'nom vide ou trop long';
  if (/[\\/:]|\.\.|[\x00-\x1f"<>|?]/.test(n)) return 'nom simple seulement : pas de dossier, de « .. », de « : » ni de chemin (C:\\…)';
  return null;
}

/**
 * Le message de l’utilisateur demande-t-il ce fichier dans Téléchargements ? Il doit citer le dossier ET le fichier (nom entier, ou
 * un mot de 4 lettres au moins du nom, extension exclue : « facture » pour facture-edf.pdf). Un nom fait de jokers seuls
 * (« *.pdf ») ne se justifie jamais ainsi : il faut le dire avec un vrai mot du nom.
 */
export function demandeLaRecuperation(texte, nom) {
  const t = sansAccents(texte);
  if (!/\btelechargements?\b|\bdownloads?\b/.test(t)) return false;
  const n = sansAccents(nom).trim();
  if (!n) return false;
  if (!n.includes('*') && t.includes(n)) return true;
  const mots = n.replace(/\.[a-z0-9]{1,5}$/, '').split(/[^a-z0-9]+/).filter(m => m.length >= 4);
  return mots.some(m => t.includes(m));
}

/** Dernier message écrit par l’utilisateur dans le fil (texte), ou ''. db = base de Jacquard (db.raw). */
export function dernierMessageDeUtilisateur(db, threadId) {
  const r = (db.raw || db).prepare(`SELECT content FROM messages WHERE thread_id = ? AND role = 'user' AND author = 'proprio' ORDER BY id DESC LIMIT 1`).get(threadId);
  return r?.content ? String(r.content) : '';
}
