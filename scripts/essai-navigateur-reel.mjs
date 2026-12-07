// Essai RÉEL du navigateur partagé avec Internet (01/12, après l'essai de l’utilisateur : Bing hors sujet, 503) : vrai Chromium,
// recherche Google tapée dans la barre, lecture de la page par l'outil de l'agent, sites bloqués. Hors suite (réseau).
// Usage (NAS, sous lourd.sh, conteneur avec réseau) : node scripts/essai-navigateur-reel.mjs
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import YAML from 'yaml';
import { readFileSync } from 'node:fs';
import { createSessionsControle } from '../server/sessions-controle.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, i = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, String(i).slice(0, 400)); } };
const base = mkdtempSync(join(tmpdir(), 'jacquard-nav-reel-'));
const chrome = ['/ms-playwright/chromium-1255/chrome-linux64/chrome', process.env.JACQUARD_CHROMIUM].filter(Boolean).find(existsSync);
const motifs = YAML.parse(readFileSync(new URL('../config/regles.yaml', import.meta.url), 'utf8'))?.garde?.domaines_interdits || [];
const json = (res, code, body) => { res.code = code; res.body = body; };
const attendre = async (f, n = 40) => { for (let i = 0; i < n; i++) { const v = await f().catch(() => null); if (v) return v; await new Promise(r => setTimeout(r, 250)); } return null; };
const V = createSessionsControle({ db: { raw: new DatabaseSync(':memory:') }, json, readBody: async x => x.body, dossier: base, chrome, port: 9341, interdits: () => motifs });
try {
  if (!chrome) throw new Error('pas de Chromium');
  vrai(V.ouvrir({ thread: { id: 'essai', project_id: 'p' } }).code === 200, 'navigateur de session lancé');
  await attendre(async () => (await fetch('http://127.0.0.1:9341/json/version')).ok);
  const ver = await (await fetch('http://127.0.0.1:9341/json/version')).json();
  vrai(!/Headless/i.test(ver['User-Agent'] || ''), `agent utilisateur d'un Chrome normal (${ver['User-Agent']})`);
  V.regler({ w: 1000, h: 800 });
  const r = await V.nav({ action: 'aller', url: 'comment ouvrir un compte PayPal particulier' });
  await new Promise(x => setTimeout(x, 4000));
  let v = await V.voir('essai');
  // Page de consentement de Google (Europe) : on la signale, l'essai continue sur la page de résultats si elle est passée.
  const consent = /consent\.google|Avant d.accéder à Google|Before you continue/i.test(v.url + ' ' + v.texte);
  if (consent) console.log('  (page de consentement Google : à refuser une fois par l’utilisateur, le profil la garde)');
  writeFileSync(join(process.env.OUT || base, 'google.txt'), `${v.url}\n\n${v.texte}`);
  vrai(r.code === 200 && /^https:\/\/(www\.google\.com|consent\.google\.com)\//.test(v.url), `barre d'adresse : recherche ouverte sur Google (${v.url.slice(0, 120)})`);
  vrai(consent || (/paypal/i.test(v.texte) && !/Définitions? : comment/i.test(v.texte)), `résultats sur PayPal, pas sur le mot « comment »${consent ? ' (consentement affiché)' : ''}`, v.texte.slice(0, 300));
  const e1 = await V.nav({ action: 'aller', url: 'accounts.google.com' });
  vrai(e1.code === 403, 'accounts.google.com : bloqué');
  const e2 = await V.aller('essai', 'https://mail.google.com/').catch(e => e);
  vrai(e2.code === 403, 'mail.google.com par l’agent : bloqué');
  const w = await V.aller('essai', 'https://fr.wikipedia.org/wiki/PayPal').catch(e => e);
  vrai(w.ok && /PayPal/.test(w.titre || ''), `navigateur_aller sur Wikipédia : ${w.titre || w.message}`);
} catch (e) { vrai(false, 'déroulé', e.stack); }
finally { try { V.fermer(V.active()?.id); } catch {} await new Promise(r => setTimeout(r, 500)); rmSync(base, { recursive: true, force: true }); }
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
