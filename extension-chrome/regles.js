// Règles vérifiées DANS l'extension, en plus du serveur Jacquard (défense en profondeur) : même si le serveur se
// trompait, l'extension n'ouvre ni ne lit un compte Google ou une adresse du réseau local, ne tape jamais un secret et
// ne clique jamais « payer ».
export const GROUPE = 'Jacquard';

const hoteLocal = h => /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\[|0\.0\.0\.0)/i.test(h) || /\.(ts\.net|local|lan|home|internal)$/i.test(h);
const formulaireGoogle = u => (/^docs\.google\.com$/i.test(u.hostname) && /^\/forms\//.test(u.pathname)) || /^forms\.gle$/i.test(u.hostname);

/** Hôte interdit à l'agent pour cette adresse, ou null. Pages non http(s) (chrome://, fichier…) : toujours interdites. */
export function bloque(url, motifs = []) {
  let u; try { u = new URL(String(url || '')); } catch { return 'adresse invalide'; }
  if (u.protocol === 'about:' && u.href === 'about:blank') return null;
  if (!/^https?:$/.test(u.protocol)) return u.protocol.replace(':', '') + ' (page du navigateur)';
  if (formulaireGoogle(u)) return null;
  if (hoteLocal(u.hostname)) return u.hostname;
  if (/^(accounts|myaccount|mail|drive|docs|calendar|contacts|photos|keep|pay|wallet|payments)\.google\.[a-z.]+$/i.test(u.hostname) || /(^|\.)gmail\.com$/i.test(u.hostname)) return u.hostname;
  for (const rx of motifs || []) { try { if (new RegExp(rx, 'i').test(u.hostname)) return u.hostname; } catch {} }
  return null;
}
export const PAIEMENT = /\b(payer|paiement|pay now|acheter|buy now|buy|commander|passer (la )?commande|place order|checkout|virement|s.abonner|subscribe|souscrire)\b/i;
export const champSecret = i => i.type === 'password' || /cc-|one-time-code|current-password|new-password/.test(i.auto || '') || /pass|pwd|cvv|cvc|card|carte|iban|pin|otp|secret/.test(i.nom || '');
