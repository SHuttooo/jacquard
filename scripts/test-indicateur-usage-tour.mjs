// Non-régression (30/11) : pendant qu'un modèle répond, la ligne de consommation du tour (« contexte … · tokens · % sem. »)
// doit rester visible. Le commit fa83ea5 lui avait mis la classe « tech », masquée par défaut (themes.css) : l'indicateur
// avait disparu. On vérifie le gabarit du tour en direct et la règle CSS qui masque « .tech ».
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const app = readFileSync(join(ROOT, 'web', 'app.js'), 'utf8');
const css = readFileSync(join(ROOT, 'web', 'themes.css'), 'utf8');
let ok = 0, ko = 0;
const check = (n, c) => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n); } };

const balises = [...app.matchAll(/<span class="([^"]*\blive-conso\b[^"]*)">/g)].map(m => m[1].split(/\s+/));
check('la ligne live-conso existe dans le gabarit du tour', balises.length > 0);
check('live-conso ne porte pas la classe « tech » (masquée par défaut)', balises.length > 0 && balises.every(c => !c.includes('tech')));
check('« .tech » reste masquée par défaut (la règle qui piégeait live-conso)', /:root:not\(\.tech-visible\) \.tech \{ display: none; \}/.test(css));
check('aucune règle ne masque .live-conso', !/\.live-conso[^{]*\{[^}]*display:\s*none/.test(css));

console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
