// #127 : veille hebdomadaire des harnais (server/veille-harnais.mjs) : lit (sans rien installer ni exécuter) les clones
// open source, le rapport de la veille Anthropic et deux pages publiques ; propose AU PLUS 3 idées à Jacquard Évolution
// (boîte Retours, source « veille », gravité « idée »), sans ligne dans un fil ni agent réveillé ; routine du lundi.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { createVeilleHarnais, lignesDeListe, commitEnTete, themeDe, nouveautes, choisirIdees, lireRapportVeille, HOTES, ADRESSES } from '../server/veille-harnais.mjs';
import { confieeAAgent } from '../server/routines.mjs';
import { SOURCES, typeDeSource } from '../server/retours-evolution.mjs';

let ok = 0, ko = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, JSON.stringify(info)?.slice(0, 600)); } };
const RACINE = resolve(import.meta.dirname, '..');

// 1. Fonctions pures.
check('lignesDeListe : puces, liens et code nettoyés, lignes courtes ignorées', JSON.stringify(lignesDeListe('# 1.2\n- Added `hooks` for [PreToolUse](https://x)\n* ok\n1. New subagent delegation mode\ntexte')) === JSON.stringify(['Added hooks for PreToolUse', 'New subagent delegation mode']));
check('themeDe : hooks, sous-agents, MCP, rien', themeDe('Added PreToolUse hooks')?.id === 'hooks' && themeDe('Parallel subagents')?.id === 'sous-agents' && themeDe('MCP server OAuth')?.id === 'mcp' && themeDe('Fixed a typo in README') === null);
const nv = nouveautes({ A: ['Added hooks support for tools', 'Fixed typo in docs here'], B: ['New MCP resources support added'] }, {});
check('nouveautes : tout est nouveau au premier passage, avec thème', nv.length === 3 && nv.filter(x => x.theme).length === 2);
check('nouveautes : ce qui est vu ne revient pas', nouveautes({ A: ['Added hooks support for tools'] }, { A: [nv[0].cle] }).length === 0);
const ids = choisirIdees([...nv, ...nouveautes({ C: ['Sandbox with landlock on Linux', 'Another hooks change for sessions', 'Session checkpoint and rewind'] }, {})]);
check('choisirIdees : 3 au plus, thèmes différents', ids.length === 3 && new Set(ids.map(i => i.theme.id)).size === 3, ids.map(i => i.titre));
check('choisirIdees : titre, constat, proposition (fichiers concernés, rien installé), signal', ids.every(i => /^Veille harnais · /.test(i.titre) && /Nouveauté repérée/.test(i.constat) && /Fichiers concernés/.test(i.proposition) && /rien n'a été installé/.test(i.proposition) && /^veille:/.test(i.signal)));
check('choisirIdees : déjà proposées écartées', choisirIdees(nv, { proposees: nv.map(x => x.cle) }).length === 0);
check('Réseau : liste fermée (raw.githubusercontent.com, api.github.com)', Object.values(ADRESSES).every(u => HOTES.has(new URL(u).hostname)) && HOTES.size === 2);

// 2. Clones factices (lecture de .git sans lancer git) + rapport de veille.
const d = mkdtempSync(join(tmpdir(), 'jacquard-veille-harnais-'));
const clones = join(d, 'harnais-opensource');
const clone = (nom, commit, journal) => {
  mkdirSync(join(clones, nom, '.git', 'refs', 'heads'), { recursive: true });
  writeFileSync(join(clones, nom, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  writeFileSync(join(clones, nom, '.git', 'refs', 'heads', 'main'), commit + '\n');
  if (journal) writeFileSync(join(clones, nom, 'CHANGELOG.md'), journal);
};
clone('goose', 'a'.repeat(40), '# v2\n- Added recipe hooks that run before each tool call\n- Fixed spacing in the footer text\n');
clone('qwen-code', 'b'.repeat(40), '## 0.9\n- Subagents can now run in parallel with their own context\n- MCP prompts are exposed as slash commands now\n');
clone('aider', 'c'.repeat(40), null);
mkdirSync(join(clones, 'pas-un-depot'), { recursive: true });
check('commitEnTete : lu dans .git', commitEnTete(join(clones, 'goose')) === 'a'.repeat(40));
const veille = join(d, 'veille'); mkdirSync(veille, { recursive: true });
writeFileSync(join(veille, '2026-11-30.md'), '# Veille\n## Claude Code\n- Plugins can ship skills with allowed-tools frontmatter\n## Codex CLI\n- New sandbox mode using landlock for writes\n## Antigravity\n- Checkpoints let you rewind a session\n');
const rv = lireRapportVeille(veille);
check('Rapport de veille : découpé par outil (Claude Code, Codex, Antigravity)', rv && rv.parSource['Claude Code']?.length === 1 && rv.parSource.Codex?.length === 1 && rv.parSource.Antigravity?.length === 1, rv?.parSource);

// 3. Un passage complet avec une boîte Retours factice ; fetch interdit sauf réseau permis.
const fiches = [];
const retours = { signaler: spec => { fiches.push(spec); return { ok: true, fiche: `f${fiches.length}`, deja: false }; } };
let appelsReseau = 0;
const fetchFn = async url => { appelsReseau++; if (!HOTES.has(new URL(url).hostname)) throw new Error('hôte interdit'); return url.includes('api.github') ? { ok: true, json: async () => [{ body: '- Codex now supports custom model effort per profile\n' }] } : { ok: true, text: async () => '# 2.1\n- New statusline API for plugins\n' }; };
let reseau = false;
const vh = createVeilleHarnais({ dossierEtat: () => join(d, 'etat'), dossierClones: () => clones, dossierVeille: () => veille, retours, fetchFn, reseau: () => reseau });
const r1 = await vh.passer({ date: '2026-12-07' });
check('Passage : sources lues (3 clones, rapport de veille)', r1.sources.filter(s => /clone/.test(s)).length === 3 && r1.sources.some(s => /rapport de veille/.test(s)), r1.sources);
check('Réseau non permis : aucun appel', appelsReseau === 0);
check('3 idées au plus, envoyées à la boîte Retours', r1.fiches.length === 3 && fiches.length === 3 && r1.fiches.every(f => f.ok), r1);
check('Fiches : source « veille », gravité « idée », pas de fil, pas de réveil', fiches.every(f => f.source === 'veille' && f.gravite === 'idee' && f.prevenirFil === false && !f.thread_id && !f.project_id));
check('Fiches : thèmes différents', new Set(fiches.map(f => f.titre.split(':')[0])).size === 3, fiches.map(f => f.titre));
const rap = readFileSync(r1.rapport, 'utf8');
check('Rapport AAAA-MM-JJ.md écrit (lu, nouveautés, 3 idées)', /# Veille des harnais — 2026-12-07/.test(rap) && /Idées proposées à Jacquard Évolution/.test(rap) && (rap.match(/^\d\. \*\*/gm) || []).length === 3, rap);
const r2 = await vh.passer({ date: '2026-12-14' });
check('Semaine suivante sans nouveauté : aucune nouvelle fiche', r2.nouveautes === 0 && r2.fiches.length === 0 && fiches.length === 3, r2);
clone('goose', 'd'.repeat(40), '# v3\n- Added a token usage report with cost per session\n- Added recipe hooks that run before each tool call\n');
reseau = true;
const r3 = await vh.passer({ date: '2026-12-21' });
check('Nouveautés (clone mis à jour, pages publiques) : seulement le nouveau', r3.nouveautes >= 1 && !r3.idees.some(t => /recipe hooks/.test(t)) && appelsReseau === 2, r3);
check('Rapport : clone mis à jour signalé', /Clones mis à jour depuis le dernier passage : goose/.test(readFileSync(r3.rapport, 'utf8')));
const etat = JSON.parse(readFileSync(join(d, 'etat', 'etat.json'), 'utf8'));
check('État : vus, commits, idées proposées gardés', etat.commits.goose === 'd'.repeat(40) && etat.proposees.length >= 3 && etat.dernier === '2026-12-21');
const vide = createVeilleHarnais({ dossierEtat: () => join(d, 'etat2'), retours: null });
const r4 = await vide.passer({ date: '2026-12-07' });
check('Sans source ni boîte : rapport « aucune source », pas d’erreur', r4.fiches.length === 0 && /aucune source disponible/.test(readFileSync(r4.rapport, 'utf8')));

// 4. Boîte Retours : source « veille » reconnue.
check('retours-evolution : source « veille » connue', !!SOURCES.veille && typeDeSource({ source: 'veille' }) === 'veille');

// 5. Routine du lundi, sans agent.
const conf = YAML.parse(readFileSync(join(RACINE, 'config', 'routines.yaml'), 'utf8'));
const rt = conf.routines.find(r => r.id === 'veille-harnais');
check('routines.yaml : veille-harnais le lundi, type veille_harnais, active', rt && rt.type === 'veille_harnais' && /^lundi \d{2}:\d{2}$/.test(rt.quand) && rt.actif !== false, rt);
check('Routine sans agent (aucun modèle, aucun réveil)', confieeAAgent(rt) === false);
const routines = readFileSync(join(RACINE, 'server', 'routines.mjs'), 'utf8'), index = readFileSync(join(RACINE, 'server', 'index.mjs'), 'utf8');
check('routines.mjs : type veille_harnais lancé', /r\.type === 'veille_harnais'/.test(routines));
check('index.mjs : module créé avec la boîte Retours et le dossier des clones', /createVeilleHarnais\(/.test(index) && /harnais-opensource/.test(index) && /veilleHarnais:/.test(index));

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
