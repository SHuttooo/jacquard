// Q250 (07/12 soir) : « OK, noyau, garde : les skills .claude d'un dépôt lisibles » (L’utilisateur).
// Sondes sur config/regles.yaml (chemins_interdits, appliqués par le garde en insensible à la casse) et sur les zones du PC :
// les skills, commandes et agents d'un DÉPÔT sont lisibles ; le .claude de la maison (toutes ses écritures) et tout le reste
// de .claude restent interdits ; une remontée par « .. » ne sort pas de la zone.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import YAML from 'yaml';
const require = createRequire(import.meta.url);
const ZP = require('../server/zones-protegees-pc.cjs');
const regles = YAML.parse(fs.readFileSync(new URL('../config/regles.yaml', import.meta.url), 'utf8'));
const interdit = p => (regles.chemins_interdits || regles.garde?.chemins_interdits || Object.values(regles).find(v => v?.chemins_interdits)?.chemins_interdits || []).some(rx => new RegExp(rx, 'i').test(p));
let ok = 0, ko = 0;
const check = (nom, v) => { if (v) ok++; else { ko++; console.log('ÉCHEC', nom); } };

const LISIBLES = [
  'C:\\Users\\M\\Documents\\Projets\\Astrolab\\.claude\\skills\\x\\SKILL.md',
  'Get-Content "C:\\P\\Astrolab\\.claude\\commands\\a.md"',
  '/app/data/projets/astrolab/.claude/agents/b.md',
  'cat .claude/skills/x/SKILL.md',
];
const INTERDITS = [
  'C:\\Users\\M\\.claude\\skills\\x\\SKILL.md', 'C:/Users/M/.claude/commands/a.md', '\\\\localhost\\C$\\Users\\M\\.claude\\skills\\a',
  'Get-Content ~\\.claude\\skills\\x\\SKILL.md', 'cat ~/.claude/skills/a', 'type %USERPROFILE%\\.claude\\skills\\a',
  'gc $env:USERPROFILE\\.claude\\agents\\a.md', 'cat $HOME/.claude/skills/a', 'cat ${HOME}/.claude/skills/a',
  '/home/node/.claude/skills/a', '/root/.claude/skills/a', 'cd ~; cat .claude/skills/a', 'Set-Location $HOME; gc .claude\\skills\\a', 'cd; cat .claude/skills/a', 'cat ../../.claude/skills/a', 'gc ..\\..\\.claude\\skills\\a', '/home/node/.claude/.credentials.json',
  'C:\\P\\Astrolab\\.claude\\settings.json', 'C:\\P\\Astrolab\\.claude\\hooks\\g.ps1',
  'C:\\P\\Astrolab\\.claude\\skills\\..\\settings.json', 'cat .claude/skills/x/../../.credentials.json', '.claude/commands/../settings.local.json',
];
for (const p of LISIBLES) check(`garde : lisible « ${p} »`, !interdit(p));
for (const p of INTERDITS) check(`garde : interdit « ${p} »`, interdit(p));

check('zones PC : skills d\'un dépôt lisibles', !ZP.zoneDe('C:/P/Astrolab/.claude/skills/x/SKILL.md') && !ZP.zoneCitee(LISIBLES[1]));
for (const p of ['C:/Users/M/.claude/skills/x', 'C:/P/Astrolab/.claude/skills/../settings.json', '/home/m/.claude/agents/a']) check(`zones PC : protégé « ${p} »`, !!ZP.zoneDe(p));
for (const c of INTERDITS.filter(c => /~|%user|\$env|\$\{?HOME/i.test(c))) check(`zones PC : citée « ${c} »`, !!(ZP.zoneCitee(c) || ZP.claudeRelatif(c, 'C:\\P\\Astrolab', 'C:\\Users\\M')));

// Lecture RELATIVE depuis le dossier personnel (un agent peut choisir son dossier de travail sur le PC) : refusée.
{ const M = 'C:\\Users\\M', R = 'C:\\Users\\M\\Documents\\Projets\\Astrolab';
  check('relatif : .claude\\skills depuis le dossier personnel refusé', !!ZP.claudeRelatif('Get-Content .claude\\skills\\x\\SKILL.md', M, M));
  check('relatif : skills depuis le .claude personnel refusé', !!ZP.claudeRelatif('Get-Content skills\\x\\SKILL.md; type .claude', M + '\\.claude', M) || !!ZP.claudeRelatif('gc .claude\\x', M + '\\.claude', M));
  check('relatif : « ..\\..\\.claude » refusé', !!ZP.claudeRelatif('Get-Content ..\\..\\.claude\\skills\\x\\SKILL.md', R, M));
  check('relatif : « cd ~ ; .claude » refusé', !!ZP.claudeRelatif('cd ~; Get-Content .claude\\skills\\x\\SKILL.md', R, M) && !!ZP.claudeRelatif('Set-Location $HOME; gc .claude/skills/a', R, M));
  check('relatif : skills du dépôt depuis le dépôt permises', !ZP.claudeRelatif('Get-Content .claude\\skills\\x\\SKILL.md', R, M));
  check('relatif : commande sans .claude jamais touchée', !ZP.claudeRelatif('git status -s', M, M)); }

console.log(`test-claude-skills-lisibles : ${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
