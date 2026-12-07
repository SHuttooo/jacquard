#!/usr/bin/env node
// Importe des exports de conversations (ChatGPT, Claude.ai, Claude Code, Gemini, Antigravity, Discord) dans Brut.
//
//   node scripts/importer-conversations.mjs <chemin>… [--source auto|chatgpt|claude-ai|claude-code|gemini|antigravity|discord]
//        [--racine DOSSIER | --brut DOSSIER] [--essai] [--machine pc|nas] [--sans-corpus] [--json] [--rapport FICHIER.md]
//   node scripts/importer-conversations.mjs --corpus-seul [--racine D | --brut D]   (régénère seulement le corpus)
//
// --racine : dossier qui contient Brut/ (sur le NAS : /volume1/@home/utilisateur). --brut : le dossier Brut lui-même.
// Sans l'un ni l'autre : réglage « brut » de config/jacquard.yaml (ou local.yaml).
// --essai : lit et compte, n'écrit rien. Les originaux ne sont jamais modifiés, déplacés ni effacés.
// Chaque chemin est un export (zip, dossier ou fichier). Le corpus de l’utilisateur est régénéré après un import réel.
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileSync, mkdirSync } from 'node:fs';
import { importer, regenererCorpus, SOURCES } from '../server/importeurs/moteur.mjs';
import { lireConf, dossierBrut } from '../server/archives-conversations.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const a = process.argv.slice(2);
const opt = { source: 'auto', essai: false, json: false, corpus: true, machine: null, racine: null, brut: null, rapport: null };
const chemins = [];
for (let i = 0; i < a.length; i++) {
  const x = a[i];
  if (x === '--source') opt.source = a[++i];
  else if (x === '--racine') opt.racine = a[++i];
  else if (x === '--brut') opt.brut = a[++i];
  else if (x === '--machine') opt.machine = a[++i];
  else if (x === '--rapport') opt.rapport = a[++i];
  else if (x === '--essai') opt.essai = true;
  else if (x === '--json') opt.json = true;
  else if (x === '--sans-corpus') opt.corpus = false;
  else if (x === '--corpus-seul') opt.corpusSeul = true;
  else if (x === '-h' || x === '--help') { console.log(`Usage : importer-conversations.mjs <chemin>… [--source auto|${SOURCES.join('|')}] [--racine D | --brut D] [--essai] [--machine pc|nas] [--sans-corpus] [--json] [--rapport F.md]`); process.exit(0); }
  else chemins.push(x);
}
const conf = lireConf(ROOT);
const brut = opt.brut ? resolve(opt.brut) : opt.racine ? join(resolve(opt.racine), 'Brut') : dossierBrut(ROOT, conf);
if (!brut) { console.error('Dossier Brut inconnu : donne --racine ou --brut (ou le réglage « brut » de config/jacquard.yaml).'); process.exit(2); }
if (opt.corpusSeul) { const s = regenererCorpus(brut, { essai: opt.essai }); console.log(JSON.stringify(s, null, 1)); process.exit(0); }
if (!chemins.length) { console.error('Aucun export à importer.'); process.exit(2); }

const maintenant = new Date();
const imports = [];
// Paquets projet (jacquard-paquet-projet v1) : fiche, fichiers et mémoire rangés dans Brut/projets/<id>/ ; les
// conversations du paquet (conversations.json, format claude.ai) sont importées ensuite comme un export ordinaire.
const paquets = [];
{
  const { deballerPaquet } = await import('../server/projets-epingles.mjs');
  for (const c of chemins) { try { const r = deballerPaquet(c, brut, { essai: opt.essai, maintenant }); if (r) paquets.push({ chemin: c, ...r }); } catch (e) { paquets.push({ chemin: c, erreur: e.message }); } }
  if (!opt.json) for (const x of paquets) console.error(`paquet projet  ${x.chemin}  → Brut/projets/${x.id || '?'} (${x.erreur || `${x.fichiers} fichiers, ${x.memoire} mémoire, ${x.inchanges} inchangés`})`);
}
for (const c of chemins) {
  const t0 = Date.now();
  const r = importer(c, { source: opt.source, brut, essai: opt.essai, machine: opt.machine, identites: conf.identites || {}, maintenant });
  r.duree_s = Math.round((Date.now() - t0) / 100) / 10;
  imports.push(r);
  if (!opt.json) console.error(`${r.statut.padEnd(15)} ${r.source || '?'}  ${c}  (${r.conversations.nouvelles} nouvelles, ${r.conversations.mises_a_jour} complétées, ${r.messages.nouveaux} messages nouveaux${r.erreur ? ' — ' + r.erreur : ''})`);
}
const ecrit = imports.some(r => ['nouveau', 'mis-a-jour'].includes(r.statut));
const corpus = opt.corpus && !opt.essai && ecrit ? regenererCorpus(brut) : null;

// Synthèse par source (types de secrets seulement, jamais les valeurs).
const parSource = {};
for (const r of imports) {
  const s = parSource[r.source || 'non reconnu'] ||= { exports: 0, nouveaux: 0, mis_a_jour: 0, ignores: 0, erreurs: 0, conversations_nouvelles: 0, conversations_completees: 0, messages_nouveaux: 0, secrets: {} };
  s.exports++;
  if (r.statut === 'nouveau') s.nouveaux++; else if (r.statut === 'mis-a-jour') s.mis_a_jour++; else if (['deja-importe', 'sans-nouveaute'].includes(r.statut)) s.ignores++; else s.erreurs++;
  s.conversations_nouvelles += r.conversations.nouvelles; s.conversations_completees += r.conversations.mises_a_jour; s.messages_nouveaux += r.messages.nouveaux;
  for (const [k, v] of Object.entries({ ...r.secrets_messages })) s.secrets[k] = (s.secrets[k] || 0) + v;
  for (const [k, v] of Object.entries({ ...r.secrets_export })) s.secrets[`${k} (copie)`] = (s.secrets[`${k} (copie)`] || 0) + v;
}
const sortie = { brut, essai: opt.essai, date: maintenant.toISOString(), par_source: parSource, imports, corpus, ...(paquets.length ? { paquets } : {}) };

if (opt.rapport) {
  const L = [`# Import de conversations — ${maintenant.toISOString().slice(0, 16).replace('T', ' ')}${opt.essai ? ' (essai, rien écrit)' : ''}`, '', `Brut : \`${brut}\``, '',
    '| Source | Exports | Nouveaux | Complétés | Ignorés | Erreurs | Conv. nouvelles | Conv. complétées | Messages nouveaux | Secrets masqués (types) |', '|---|---|---|---|---|---|---|---|---|---|'];
  for (const [s, x] of Object.entries(parSource)) L.push(`| ${s} | ${x.exports} | ${x.nouveaux} | ${x.mis_a_jour} | ${x.ignores} | ${x.erreurs} | ${x.conversations_nouvelles} | ${x.conversations_completees} | ${x.messages_nouveaux} | ${Object.entries(x.secrets).map(([k, v]) => `${k} ${v}`).join(', ') || '—'} |`);
  L.push('', '## Détail', '');
  for (const r of imports) L.push(`- \`${r.chemin}\` : ${r.statut}${r.source ? ` (${r.source})` : ''}${r.erreur ? ` — ${r.erreur}` : ''}${r.original_contient_secrets ? ' — **l\'original contient des secrets (copie masquée dans Brut)**' : ''}${r.non_lus?.length ? ` — ${r.non_lus.length} fichier(s) non lus` : ''}`);
  if (corpus) L.push('', '## Corpus', '', '```json', JSON.stringify(corpus, null, 1), '```');
  mkdirSync(dirname(resolve(opt.rapport)), { recursive: true });
  writeFileSync(opt.rapport, L.join('\n') + '\n', 'utf8');
}
if (opt.json) process.stdout.write(JSON.stringify(sortie));
else {
  console.log(JSON.stringify(parSource, null, 1));
  if (corpus) console.log(`Corpus : ${corpus.total} messages de l’utilisateur (${JSON.stringify(corpus.par_source)})`);
}
process.exit(imports.some(r => r.statut === 'erreur') ? 1 : 0);
