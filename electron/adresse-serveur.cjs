// Adresse du serveur Jacquard pour l'appli de bureau (08/12). Module pur (sans Electron), testé par
// scripts/test-appli-adresse.mjs.
//
// Constat (portable de l’utilisateur, 1.1.0) : sur un PC sans code local, l'appli ne trouvait aucune adresse (ni JACQUARD_URL, ni
// config/local.yaml), visait 127.0.0.1:7777, ne pouvait pas lancer node et quittait sans fenêtre.
// Ordre de lecture : JACQUARD_URL, puis « url_bureau: » de <code local>/config/local.yaml, puis « urlBureau » injecté dans
// package.json au moment de NOTRE construction privée (jamais dans le package.json du dépôt), puis le fichier
// serveur.json du dossier de réglages (%APPDATA%\Jacquard), écrit par la fenêtre « Adresse du serveur Jacquard ».
const fs = require('node:fs');
const path = require('node:path');

const FICHIER = 'serveur.json';

/** Adresse acceptée : http(s)://hôte[:port][/…] ; rendue sans « / » final. null sinon. */
function normaliser(u) {
  const s = String(u || '').trim();
  if (!/^https?:\/\/[^\s/]+/i.test(s)) return null;
  try { const x = new URL(s); if (!/^https?:$/.test(x.protocol) || !x.hostname) return null; return s.replace(/\/+$/, ''); } catch { return null; }
}

function aCodeLocal(root) {
  return !!root && fs.existsSync(path.join(root, 'server', 'index.mjs'));
}

function depuisLocalYaml(root) {
  if (!root) return null;
  try { const m = fs.readFileSync(path.join(root, 'config', 'local.yaml'), 'utf8').match(/^url_bureau:\s*(https?:\/\/\S+)/m); return m ? normaliser(m[1]) : null; } catch { return null; }
}

function depuisFichier(userData) {
  if (!userData) return null;
  try { return normaliser(JSON.parse(fs.readFileSync(path.join(userData, FICHIER), 'utf8')).url); } catch { return null; }
}

/** → { url, source } ou { url: null, source: null }. */
function lireAdresse({ env = process.env, root = null, userData = null, pkg = {} } = {}) {
  const essais = [
    ['JACQUARD_URL', () => normaliser(env.JACQUARD_URL)],
    ['local.yaml', () => depuisLocalYaml(root)],
    ['construction', () => normaliser(pkg?.urlBureau)],
    [FICHIER, () => depuisFichier(userData)],
  ];
  for (const [source, f] of essais) { const url = f(); if (url) return { url, source }; }
  return { url: null, source: null };
}

/** Sans adresse ET sans code local : l'appli ne peut rien faire seule → elle demande l'adresse (jamais quitter en silence). */
function fautDemander({ url, root }) { return !url && !aCodeLocal(root); }

function ecrireAdresse(userData, u) {
  const url = normaliser(u);
  if (!url) throw new Error('adresse invalide : https://… attendu');
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(path.join(userData, FICHIER), JSON.stringify({ url, le: new Date().toISOString() }, null, 1));
  return url;
}

/** Page de la petite fenêtre (data: URL). L'envoi navigue vers jacquard-adresse:?u=…, intercepté par main.cjs. */
function pageAdresse(erreur = '') {
  const e = erreur ? `<p class="err">${String(erreur).replace(/[<&>]/g, '')}</p>` : '';
  return `<!doctype html><html lang="fr"><meta charset="utf-8"><title>Adresse du serveur Jacquard</title>
<style>body{font:14px system-ui,sans-serif;margin:24px;background:#16181d;color:#e8e8e8}h1{font-size:16px;margin:0 0 8px}
p{color:#aab;margin:0 0 14px}input{width:100%;box-sizing:border-box;padding:8px;border-radius:6px;border:1px solid #444;background:#0f1115;color:#fff}
button{margin-top:12px;padding:8px 14px;border-radius:6px;border:0;background:#5b8cff;color:#fff;cursor:pointer}.err{color:#ff8a80}</style>
<h1>Adresse du serveur Jacquard</h1><p>Ce PC n'a pas le code de Jacquard : indique l'adresse de ton serveur (par exemple https://mon-nas.ts.net:8444).</p>${e}
<form id="f"><input id="u" type="url" required placeholder="https://…" autofocus><button>Enregistrer et ouvrir</button></form>
<script>document.getElementById('f').onsubmit=ev=>{ev.preventDefault();location.href='jacquard-adresse:?u='+encodeURIComponent(document.getElementById('u').value)}</script></html>`;
}

module.exports = { FICHIER, normaliser, aCodeLocal, lireAdresse, fautDemander, ecrireAdresse, pageAdresse };
