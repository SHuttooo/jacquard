// Détecteur de secrets pour les archives de conversations.
// masquer(texte) remplace chaque secret par [SECRET:{type}:{sha256 6 car.}] : le remplacement est stable (même secret,
// même marque) et ne contient ni guillemet ni antislash, donc il ne casse pas un JSON. Relancer masquer() sur un texte
// déjà masqué ne change rien. Les VALEURS ne sont jamais renvoyées : seulement les types et les empreintes.
import { createHash } from 'node:crypto';

const empreinte = s => createHash('sha256').update(s).digest('hex').slice(0, 6);
const marque = (type, valeur) => `[SECRET:${type}:${empreinte(valeur)}]`;

function luhn(chiffres) {
  let s = 0, double = false;
  for (let i = chiffres.length - 1; i >= 0; i--) {
    let d = chiffres.charCodeAt(i) - 48;
    if (double) { d *= 2; if (d > 9) d -= 9; }
    s += d; double = !double;
  }
  return s % 10 === 0;
}

function ibanValide(brut) {
  const iban = brut.replace(/\s+/g, '').toUpperCase();
  if (iban.length < 15 || iban.length > 34) return false;
  const r = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, c => String(c.charCodeAt(0) - 55));
  let m = 0;
  for (const c of r) m = (m * 10 + (c.charCodeAt(0) - 48)) % 97;
  return m === 1;
}

// Valeurs qui ne sont pas des secrets après « password: » (code, gabarits, déjà masqué).
const FAUX_MDP = /^(\[SECRET:|\$\{|\{\{|<|%|process\.env|os\.environ|env\(|getenv|string|str|none|null|undefined|true|false|\*+|x+|\.\.\.|…|"|'|req\.|input|args?\.|self\.|this\.|config\.|settings\.)/i;

// Ordre : du plus précis au plus large (une fois masqué, un secret n'est plus vu par les règles suivantes).
const REGLES = [
  { type: 'cle-privee', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]{0,8000}?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g },
  { type: 'anthropic', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { type: 'openai', re: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g },
  { type: 'github', re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/g },
  { type: 'gitlab', re: /\bglpat-[A-Za-z0-9_-]{20,}/g },
  { type: 'huggingface', re: /\bhf_[A-Za-z0-9]{30,}/g },
  { type: 'aws', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { type: 'google', re: /\bAIza[0-9A-Za-z_-]{35}/g },
  { type: 'slack', re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g },
  { type: 'jwt', re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { type: 'discord', re: /\b[MNO][A-Za-z0-9_-]{23,27}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,40}\b/g },
  { type: 'bearer', re: /\b(Bearer\s+)([A-Za-z0-9._~+\/=-]{16,})/g, groupe: 2 },
  { type: 'url-identifiants', re: /\b([a-z][a-z0-9+.-]{1,15}:\/\/[^\s:\/@"'<>]{1,64}:)([^\s@\/"'<>]{1,128})(@)/gi, groupe: 2 },
  { type: 'mot-de-passe', re: /((?<![$%A-Za-z0-9-])(?:mot[ _-]?de[ _-]?passe|password|passwd|pwd|mdp|passphrase)["']?[ \t]*(?:[:=]|=>)[ \t]*["']?)([^\s"'<>,;)\]}]{4,200})/gi, groupe: 2, filtre: v => !FAUX_MDP.test(v) },
  { type: 'iban', re: /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g, filtre: ibanValide },
  // Cartes : groupes de 4 séparés (13 à 19 chiffres), ou 15-16 chiffres collés commençant par 2 à 6 ; contrôle de Luhn.
  { type: 'carte', re: /(?<![0-9A-Za-z.,_-])(?:\d{4}([ -])\d{4}\1\d{4}\1\d{1,7}|[2-6]\d{14,15})(?![0-9A-Za-z_-]|[.,]\d)/g, filtre: v => { const c = v.replace(/\D/g, ''); return c.length >= 13 && c.length <= 19 && luhn(c) && !/^(\d)\1+$/.test(c); } },
];

export const TYPES_SECRETS = REGLES.map(r => r.type);

// Renvoie { texte, secrets: [{ type, empreinte }] } (une entrée par occurrence).
// valeurs (Map, usage interne du serveur seulement : server/masque-secrets.mjs) : reçoit marque → valeur d'origine, pour
// remettre les vraies valeurs quand un agent réécrit un fichier qu'il a lu masqué. Jamais renvoyé à un agent.
export function masquer(texte, { valeurs = null } = {}) {
  if (typeof texte !== 'string' || !texte) return { texte, secrets: [] };
  const secrets = [];
  let t = texte;
  for (const r of REGLES) {
    r.re.lastIndex = 0;
    t = t.replace(r.re, (...m) => {
      const tout = m[0];
      const valeur = r.groupe ? m[r.groupe] : tout;
      if (!valeur || valeur.startsWith('[SECRET:')) return tout;
      if (r.filtre && !r.filtre(valeur)) return tout;
      const rem = marque(r.type, valeur);
      if (valeurs) valeurs.set(rem, valeur);
      secrets.push({ type: r.type, empreinte: rem.slice(-7, -1) });
      if (!r.groupe) return rem;
      // Remplace seulement le groupe de la valeur, garde le libellé (« password: », « Bearer », « https://user: »).
      let avant = '';
      for (let i = 1; i < r.groupe; i++) avant += m[i] || '';
      const apres = m.slice(r.groupe + 1, -2).filter(x => typeof x === 'string').join('');
      return avant + rem + apres;
    });
  }
  return { texte: t, secrets };
}

// Masque toutes les chaînes d'une valeur JSON (clés comprises), sans changer sa structure.
export function masquerJson(valeur, cumul = []) {
  if (typeof valeur === 'string') { const r = masquer(valeur); cumul.push(...r.secrets); return r.texte; }
  if (Array.isArray(valeur)) return valeur.map(v => masquerJson(v, cumul));
  if (valeur && typeof valeur === 'object') {
    const o = {};
    for (const [k, v] of Object.entries(valeur)) o[masquerJson(k, cumul)] = masquerJson(v, cumul);
    return o;
  }
  return valeur;
}

// Compte par type : { 'openai': 2, ... }.
export function compterTypes(secrets) {
  const c = {};
  for (const s of secrets) c[s.type] = (c[s.type] || 0) + 1;
  return c;
}
