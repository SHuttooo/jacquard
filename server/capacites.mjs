// Ce que Jacquard sait faire (01/12/2026) : docs/capacites.md, en français simple, rangé par domaine.
// - blocCapacites() : section « En bref » mise dans la consigne de départ des agents (stable : préfixe en cache) ;
// - lireCapacites() : texte complet ou une section, pour l'outil mes_capacites (et bibliotheque { capacites: true }) ;
// - outilsDuRegistre() : noms RÉELS des outils de Jacquard, lus dans server/mcp*.mjs (le test exige qu'ils soient tous dans la doc).
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { NOMS_OUTILS_SERVICES } from './services-nas.mjs';
import { NOMS_OUTILS_DOCKER } from './docker-nas.mjs';
import { gardeConnait } from './mcp-evolution.mjs';

export const NOMS_OUTILS_CAPACITES = ['mes_capacites'];
const lire = f => { try { return readFileSync(f, 'utf8').replace(/\r\n/g, '\n'); } catch { return ''; } };
const sansAccents = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Sections « ## Titre » du document → [{ titre, texte }]. Pur. */
export function sections(md) {
  const out = []; let cur = null;
  for (const l of String(md || '').split(/\r?\n/)) {
    const m = /^## (.+)$/.exec(l);
    if (m) { cur = { titre: m[1].trim(), texte: '' }; out.push(cur); continue; }
    if (cur) cur.texte += `${l}\n`;
  }
  return out.map(s => ({ ...s, texte: s.texte.trim() }));
}

/** Texte complet, ou la section dont le titre contient « domaine » (sans accents). */
export function lireCapacites(root, { domaine = '' } = {}) {
  const md = lire(join(root, 'docs', 'capacites.md'));
  if (!md) return { texte: '(docs/capacites.md introuvable)' };
  const d = sansAccents(domaine).trim();
  if (!d) return { texte: md, sections: sections(md).map(s => s.titre) };
  const s = sections(md).filter(x => sansAccents(x.titre).includes(d) || sansAccents(x.texte).includes(d));
  return s.length ? { texte: s.map(x => `## ${x.titre}\n${x.texte}`).join('\n\n') } : { texte: `Aucune section ne parle de « ${domaine} ». Sections : ${sections(md).map(x => x.titre).join(', ')}.` };
}

/** Bloc court pour la consigne de départ (section « En bref »). */
export function blocCapacites(root, { court = false, gardeSource = null } = {}) {
  const b = sections(lire(join(root, 'docs', 'capacites.md'))).find(x => x.titre === 'En bref');
  if (!b) return '';
  // Tant que le garde ne connaît pas mes_capacites (accord noyau), le guide se lit par bibliotheque { capacites: true }.
  const guide = gardeConnait('mes_capacites', gardeSource) ? 'mes_capacites' : 'bibliotheque avec capacites: true';
  let texte = guide === 'mes_capacites' ? b.texte : b.texte.replace(/`mes_capacites`/g, '`bibliotheque` (capacites: true)');
  for (const n of [...NOMS_OUTILS_SERVICES, ...NOMS_OUTILS_DOCKER]) if (!gardeConnait(n, gardeSource)) texte = texte.replace(`(\`${n}\`)`, `(\`${n}\`, pas encore actif : accord de l’utilisateur sur le garde attendu)`);
  // Version courte (modèles locaux, budget de tokens serré : test-prompt-local) : une seule ligne qui renvoie au guide.
  if (court) return `Ce que tu sais faire (NAS, Docker, mails, médias…) : ${guide === 'mes_capacites' ? 'outil mes_capacites' : 'outil bibliotheque avec capacites: true'}.`;
  return `# Ce que tu sais faire (résumé ; détail : ${guide})\nQuand l’utilisateur demande ce que tu sais faire, ou avant de dire « je ne peux pas », pense à ceci :\n${texte}`;
}

/** Noms des outils de Jacquard lus dans le code (registre réel). */
export function outilsDuRegistre(root) {
  const noms = new Set();
  const dir = join(root, 'server');
  for (const f of readdirSync(dir).filter(x => /^mcp.*\.mjs$/.test(x))) {
    const t = lire(join(dir, f));
    for (const m of t.matchAll(/^\s*name: '([a-z][a-z0-9_]*)'/gm)) noms.add(m[1]);
    for (const m of t.matchAll(/export const NOMS_OUTILS_\w+ = \[([^\]]*)\]/g)) for (const n of m[1].matchAll(/'([a-z][a-z0-9_]*)'/g)) noms.add(n[1]);
  }
  for (const n of [...NOMS_OUTILS_SERVICES, ...NOMS_OUTILS_DOCKER, ...NOMS_OUTILS_CAPACITES]) noms.add(n);
  return [...noms].sort();
}

/** Outils absents de la doc (le test exige une liste vide). */
export function outilsSansDoc(root) {
  const md = lire(join(root, 'docs', 'capacites.md'));
  return outilsDuRegistre(root).filter(n => !md.includes(`\`${n}\``));
}

export const existeDoc = root => existsSync(join(root, 'docs', 'capacites.md'));
