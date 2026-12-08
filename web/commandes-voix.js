// Commandes à l'oral pendant la dictée (1/12, #128 « tout commandable à l'oral ») : l’utilisateur dicte son message puis dit
// « envoie » ; ou « efface tout », « annule », « nouveau fil », « arrête Jacquard », « ouvre les réglages ».
// La commande n'est reconnue qu'à la FIN de ce qu'il a dit (dernière phrase ou morceau seul), jamais au milieu d'une
// phrase (« je veux que tu envoies le mail » reste du texte). Module sans dépendance, testé sans navigateur.
const COMMANDES = [
  { action: 'envoyer', formes: ['envoie', 'envoyer', 'envoie le', 'envoie-le', 'envoie ça', 'c\'est bon envoie', 'ok envoie', 'vas-y envoie', 'envoie le message', 'jacquard envoie'] },
  { action: 'effacer', formes: ['efface tout', 'efface', 'efface le message', 'jacquard efface tout'] },
  { action: 'annuler', formes: ['annule', 'annuler', 'laisse tomber', 'jacquard annule'] },
  { action: 'nouveau_fil', formes: ['nouveau fil', 'ouvre un nouveau fil', 'jacquard nouveau fil'] },
  { action: 'arreter', formes: ['arrête jacquard', 'jacquard arrête', 'stop jacquard', 'jacquard stop', 'arrête tout', 'arrête jacquard', 'jacquard arrête', 'stop jacquard', 'jacquard stop'] },
  { action: 'reglages', formes: ['ouvre les réglages', 'ouvre réglages', 'jacquard réglages'] },
];
const norm = s => String(s || '').toLowerCase().normalize('NFC').replace(/[’`]/g, '\'').replace(/[.!?,;:…«»"]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * texte : tout ce qui a été dicté. Rend { action, texte } : action = null si rien ; texte = ce qui reste à garder (sans la
 * commande). La commande doit être la dernière phrase (après . ! ? ou un morceau seul) ou tout le texte.
 */
export function commandeVocale(texte) {
  const brut = String(texte || '').trim();
  if (!brut) return { action: null, texte: '' };
  // Dernière phrase : après la dernière ponctuation forte, sinon tout le texte.
  const m = brut.match(/^(.*[.!?…])\s*([^.!?…]+)[.!?…]*\s*$/s);
  const avant = m ? m[1].trim() : '', fin = norm(m ? m[2] : brut);
  for (const c of COMMANDES) if (c.formes.includes(fin)) return { action: c.action, texte: avant };
  // Sans ponctuation : la commande en fin de texte, détachée par une virgule ou seule (« … voilà, envoie »).
  const v = brut.match(/^(.*),\s*([^,]+?)[.!?…]*\s*$/s);
  if (v) { const f = norm(v[2]); for (const c of COMMANDES) if (['envoyer', 'effacer', 'annuler'].includes(c.action) && c.formes.includes(f)) return { action: c.action, texte: v[1].trim() }; }
  return { action: null, texte: brut };
}
export const AIDE_VOIX = 'À l’oral : dicte ton message puis dis « envoie » ; « efface tout », « annule », « nouveau fil », « arrête Jacquard », « ouvre les réglages ».';
