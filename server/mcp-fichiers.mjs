#!/usr/bin/env node
// Serveur MCP « jacquard-fichiers » : les outils fichiers et shell d'un agent qui n'a pas de crochet PreToolUse
// (Antigravity / Gemini). Chaque appel passe par le garde de Jacquard EXACTEMENT comme un outil natif de Claude
// (server/garde-evaluer.mjs : Read, Glob, Grep, Write, Edit, Bash), avec l'environnement du fil (hérité d'agy).
// Les outils natifs d'agy (écriture, commande, lecture) sont refusés par ses propres règles : ce serveur est le seul chemin.
// Variables : celles du garde (JACQUARD_DIRS, JACQUARD_RULES…), JACQUARD_OUTILS (outils natifs permis au niveau du fil),
// JACQUARD_BAC_BASH (bac à sable des commandes, JSON de sandboxBash), JACQUARD_URL / JACQUARD_TOKEN (demande d'accord du patron).
import { argsBwrap, envBac } from './bac-isole.mjs';
import { normaliserAlias } from './mcp-socle.mjs';
import { createInterface } from 'node:readline';
import { readFileSync, writeFileSync, existsSync, statSync, readdirSync, mkdirSync, rmSync, realpathSync } from 'node:fs';
import { resolve, isAbsolute, join, relative, dirname, sep } from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { evaluer } from './garde-evaluer.mjs';
import { prendreInjection } from './injection-fichier.mjs';
import { borneSortie, limitesSortie, avecSignatures } from './mcp-socle.mjs';
import { creerFreinLecture, pagesPour, creerFreinIntrouvable } from './lecture-frein.mjs';
import { createRequire } from 'node:module';
const { fichiersTouches, texteFichiersTouches } = createRequire(import.meta.url)('./fichiers-touches.cjs');
const freinIntrouvable = creerFreinIntrouvable(); // même chemin introuvable cherché 2 fois dans le tour : refus + listage (07/12)
const freinLecture = creerFreinLecture(); // un serveur par session d'agent : compte les relectures du tour (point 17, 07/12)
import { validerArguments, decrireAttendus } from './valider-args.mjs';
import { masquerSortie, demasquer } from './masque-secrets.mjs';
import { typeImage, IMAGE_MAX_OCTETS } from './images-jointes.mjs'; // #84
import { indiceErreur } from './indices-erreurs.mjs'; // écart E2 (1/12)
import { noteSchemaOutil } from './indices-outils.mjs'; // refus d'un schéma d'outil agy : « utilise chercher_outil » (02/12)
import { noteCheminProche, racinesDepuisEnv, interditsDepuisEnv } from './chemins-proches.mjs'; // suite de E2 (1/12)

const ENV = process.env;
import { lirePlanBac } from './env-plan-bac.mjs';
const permis = new Set((ENV.JACQUARD_OUTILS || '').split(',').map(s => s.trim()).filter(Boolean));
// Contexte d'agy rangé dans un fichier (au-delà de ~150 Ko, server/providers/agy-cli.mjs) : Gemini ne peut le lire que par
// lire_fichier (read_file natif refusé par read_file(*)). Bug du 03/12 (empreinte 4037d64e2ef0) : un fil sans Read (coordinateur :
// WebSearch, WebFetch) n'avait AUCUN outil ici, donc aucun moyen de lire sa propre conversation. Claude la reçoit sur stdin.
// Ici : lire_fichier exposé, mais limité à ce dossier (fichier écrit par Jacquard pour cet appel) quand Read n'est pas permis.
const CONTEXTE_AGY = ENV.JACQUARD_CONTEXTE_AGY ? resolve(ENV.JACQUARD_CONTEXTE_AGY) : null;
const dansContexte = p => { if (!CONTEXTE_AGY) return false; try { const r = realpathSync(p), d = realpathSync(CONTEXTE_AGY); return r.startsWith(d + sep); } catch { return false; } };
const outilPermis = o => permis.has(o.natif) || (o.name === 'lire_fichier' && !!CONTEXTE_AGY);
const abs = p => (isAbsolute(String(p)) ? resolve(String(p)) : resolve(process.cwd(), String(p || '.')));
const texte = t => ({ content: [{ type: 'text', text: String(t) }] });
const erreur = t => ({ content: [{ type: 'text', text: String(t) }], isError: true });

// Le garde décide ; « accord » = carte à l’utilisateur (patron seulement, comme --permission-prompt-tool de Claude).
async function garde(tool_name, tool_input, cwd = process.cwd()) {
  const r = await gardeBrut(tool_name, tool_input, cwd);
  // Schémas d'outils rangés par Antigravity (~/.gemini/antigravity-cli/mcp/…) : même refus, avec la bonne piste (02/12).
  if (!r.ok) { const i = tool_input || {}; r.motif += noteSchemaOutil(i.chemin ?? i.path ?? i.dossier ?? i.file_path ?? ''); }
  return r;
}
async function gardeBrut(tool_name, tool_input, cwd = process.cwd()) {
  const tool_use_id = 'agy_' + randomBytes(8).toString('hex');
  const d = evaluer({ tool_name, tool_input, cwd, env: {}, tool_use_id });
  if (d.type === 'permis') return { ok: true, entree: d.entree };
  if (d.type === 'refus') return { ok: false, motif: d.motif || 'refusé par le garde' };
  if (ENV.JACQUARD_MODE !== 'patron' || !ENV.JACQUARD_URL) return { ok: false, motif: `Garde Jacquard : ${d.raisons.join(' ; ') || d.motif} (accord de l’utilisateur nécessaire, impossible dans ce fil)` };
  try {
    const r = await fetch(`${ENV.JACQUARD_URL}/api/agent/permission`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': ENV.JACQUARD_TOKEN || '' },
      body: JSON.stringify({ tool_name, input: tool_input, tool_use_id, _project: ENV.JACQUARD_PROJECT, _thread: ENV.JACQUARD_THREAD }) });
    const j = await r.json().catch(() => ({}));
    return j.behavior === 'allow' ? { ok: true, entree: j.updatedInput || tool_input } : { ok: false, motif: j.message || j.error || 'refusé par l’utilisateur' };
  } catch (e) { return { ok: false, motif: `demande d'accord impossible (${e.message}) : refusé par prudence` }; }
}

function parcourir(base, max = 5000) {
  const out = [], pile = [base];
  while (pile.length && out.length < max) {
    const d = pile.pop(); let n = [];
    try { n = readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of n) {
      if (e.name === '.git' || e.name === 'node_modules') continue;
      const p = join(d, e.name);
      if (e.isDirectory()) pile.push(p); else out.push(p);
    }
  }
  return out;
}
// Racines lisibles par cet agent (dossiers du projet, puis dossiers donnés en lecture) : montrées dans les descriptions
// de lister_fichiers et chercher pour que l'agent sache où chercher sans tâtonner (audit du 29/11, B5).
const racines = () => [...new Set([...(ENV.JACQUARD_DIRS || '').split(';'), ...(ENV.JACQUARD_READ_DIRS || '').split(';')].map(s => s.trim()).filter(Boolean))];
const texteRacines = () => { const r = racines(); return r.length ? ` Dossiers lisibles : ${r.slice(0, 12).join(' ; ')}${r.length > 12 ? ' ; …' : ''}.` : ''; };
// Motif absolu (« /app/data/x/**/*.mjs ») : le garde refuse un motif hors du dossier et le parcours relatif ne trouvait
// rien. On le coupe en dossier (la partie sans joker) + motif relatif (« **/*.mjs ») ; un chemin sans joker devient
// dossier parent + nom. Le garde contrôle ensuite ce dossier comme pour un appel normal.
function couperMotif(motif, dossier = null) {
  const m = String(motif || '').split('\\').join('/');
  if (!/^([a-z]:\/|\/)/i.test(m)) return { motif: m, dossier };
  const morceaux = m.split('/');
  const i = morceaux.findIndex(x => /[*?[\]{}]/.test(x));
  if (i < 0) return { dossier: morceaux.slice(0, -1).join('/') || '/', motif: morceaux.at(-1) || '**/*' };
  return { dossier: morceaux.slice(0, i).join('/') || '/', motif: morceaux.slice(i).join('/') };
}
const globRe = g => new RegExp('^' + String(g).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '.*') + '$');

// Où le bac écrit (pour la note après une erreur, écart E2) : son allowWrite, sinon les dossiers du garde.
function ctxBac() {
  let bac = lirePlanBac(ENV); // variable, ou fichier du tour si le plan dépasse la borne d'environnement (10/12)
  return { ecriture: bac?.filesystem?.allowWrite || String(ENV.JACQUARD_DIRS || '').split(';').filter(Boolean), domaines: [] };
}
// Chemin introuvable (suite de E2, 1/12) : erreur claire + chemins existants les plus proches, dans les dossiers lisibles.
const introuvable = (p, quoi = 'fichier') => {
  const deja = freinIntrouvable.refus(quoi, p); if (deja) return erreur(deja);
  let n = ''; try { n = noteCheminProche(p, { racines: racinesDepuisEnv(ENV), interdits: interditsDepuisEnv(ENV) }); } catch {}
  freinIntrouvable.noter(quoi, p, n);
  return erreur(`${quoi} introuvable : ${p}.${n ? ' ' + n : texteRacines()}`);
};

// Édition fiable (écart E9 avec Claude Code, 1/12) : comme Edit / Write de Claude Code, on ne modifie pas un fichier
// existant sans l'avoir lu dans ce tour, ni un fichier changé depuis cette lecture (par l’utilisateur, un autre fil, une
// commande) : l'agent écraserait ce qu'il n'a pas vu. Modèles locaux : leur lire_fichier est servi par
// server/outils-locaux.mjs, pas ici (JACQUARD_FICHIERS_LECTURE_EXTERNE=1) : ce contrôle-là ne s'applique pas à eux.
const LECTURES = new Map();
const LECTURE_ICI = () => permis.has('Read') && ENV.JACQUARD_FICHIERS_LECTURE_EXTERNE !== '1';
const etatFichier = p => { try { const s = statSync(p); return s.isFile() ? { m: s.mtimeMs, t: s.size } : null; } catch { return null; } };
const noterLu = p => { const e = etatFichier(p); if (e) LECTURES.set(p, e); };
function fraicheur(p) {
  if (!LECTURE_ICI()) return '';
  const e = etatFichier(p); if (!e) return '';
  const v = LECTURES.get(p);
  if (!v) return `lis d'abord ${p} avec lire_fichier : on ne modifie pas un fichier existant sans l'avoir lu dans ce tour`;
  if (v.m !== e.m || v.t !== e.t) return `${p} a changé depuis ta lecture (modifié par l’utilisateur, un autre fil ou une commande) : relis-le avec lire_fichier, puis refais la modification`;
  return '';
}
// Applique des remplacements dans un texte, dans l'ordre ; rend { texte, n } ou { erreur }.
function appliquer(c, mods) {
  let t = c, total = 0;
  for (const [i, x] of mods.entries()) {
    const ancien = demasquer(String(x.ancien ?? ''), [c]), nouveau = demasquer(String(x.nouveau ?? ''), [c]);
    const quoi = mods.length > 1 ? `modification ${i + 1} : ` : '';
    if (!ancien) return { erreur: `${quoi}passage « ancien » vide` };
    if (ancien === nouveau) return { erreur: `${quoi}« ancien » et « nouveau » sont identiques` };
    const n = t.split(ancien).length - 1;
    if (!n) return { erreur: `${quoi}passage introuvable (recopie-le exactement, espaces compris${i ? ', dans le texte déjà modifié par les précédentes' : ''})` };
    if (n > 1 && !x.tout) return { erreur: `${quoi}passage présent ${n} fois : donne plus de contexte ou tout=true` };
    t = x.tout ? t.split(ancien).join(nouveau) : t.replace(ancien, () => nouveau);
    total += x.tout ? n : 1;
  }
  return { texte: t, n: total };
}

// Commande : dans le même bac à sable bubblewrap que le Bash de Claude (Linux), sans réseau.
function lancer(commande, dossier, delai) {
  return new Promise(res => {
    let bin = 'bash', args = ['-c', commande];
    if (process.platform === 'linux') {
      let bac = lirePlanBac(ENV); // variable, ou fichier du tour si le plan dépasse la borne d'environnement (10/12)
      if (!bac) return res({ code: -1, sortie: 'bac à sable indisponible : commande refusée par prudence' });
      // Même lanceur que les bancs du bac (server/bac-isole.mjs, argsBwrap) : réseau, IPC et nom d'hôte à part (07/12).
      let plan = null; try { plan = JSON.parse(ENV.JACQUARD_BAC_PLAN || 'null'); } catch {}
      const fs = { ...(bac.filesystem || {}), ...(plan ? { ancetres: plan.ancetres || [], visibles: plan.visibles || [] } : {}) };
      for (const p of fs.allowWrite || []) { try { mkdirSync(p, { recursive: true }); } catch {} }
      bin = 'bwrap'; args = argsBwrap(fs, { dossier, commande, env: envBac({ ...ENV, JACQUARD_TOKEN: '' }) }); // --clearenv + liste blanche : aucun jeton dans le bac
    }
    const c = spawn(bin, args, { cwd: dossier, env: { ...ENV, JACQUARD_TOKEN: '' }, windowsHide: true });
    let s = '';
    const t = setTimeout(() => { s += `\n(arrêtée après ${delai} s)`; try { c.kill('SIGKILL'); } catch {} }, delai * 1000);
    c.stdout.on('data', x => { if (s.length < 60000) s += x; });
    c.stderr.on('data', x => { if (s.length < 60000) s += x; });
    c.on('error', e => { clearTimeout(t); res({ code: -1, sortie: e.message }); });
    c.on('close', code => { clearTimeout(t); res({ code, sortie: s }); });
  });
}

const outils = [
  { natif: 'Read', name: 'lire_fichier', description: ENV.JACQUARD_CLIENT === 'agy'
      ? "Lit un fichier texte (numéros de ligne), ou une image (png, jpg, gif, webp) : tu ne peux pas voir les images ici, alors Jacquard la fait regarder par Claude et te rend sa description ; mets dans « question » ce qu'il faut vérifier (ex. débordements, lisibilité clair/sombre). Chemin absolu ou relatif au dossier de travail."
      : 'Lit un fichier texte (numéros de ligne), ou une image (png, jpg, gif, webp : rendue en image). Chemin absolu ou relatif au dossier de travail.',
    inputSchema: { type: 'object', properties: { chemin: { type: 'string' }, debut: { type: 'number', description: 'première ligne (1 par défaut)' }, lignes: { type: 'number', description: 'nombre de lignes (2000 par défaut)' }, ...(ENV.JACQUARD_CLIENT === 'agy' ? { question: { type: 'string', description: "pour une image : ce qu'il faut regarder" } } : {}) }, required: ['chemin'] },
    async run(a) {
      const p = abs(a.chemin);
      if (!permis.has('Read') && !dansContexte(p)) return erreur(`Lecture limitée au contexte de la conversation (${CONTEXTE_AGY}) : ce fil n'a pas la lecture de fichiers.`);
      const g = await garde('Read', { file_path: p }); if (!g.ok) return erreur(g.motif);
      if (!existsSync(p)) return introuvable(p);
      noterLu(p); // écart E9 : lu dans ce tour (même une page)
      // #84 : une image (collée par l’utilisateur, capture…) est rendue en image (contenu MCP), comme le Read de Claude.
      // Sous agy (02/12) : l'image d'un outil MCP est déchargée dans un fichier que Gemini ne peut pas lire (règle read_file(*)) :
      // Jacquard la fait regarder par Claude (server/vision-claude.mjs, ce fichier seul) et rend la description, avec le modèle.
      if (ENV.JACQUARD_CLIENT === 'agy' && typeImage(p) && ENV.JACQUARD_URL) {
        try {
          const r = await fetch(`${ENV.JACQUARD_URL}/api/agent/voir_image`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': ENV.JACQUARD_TOKEN || '' },
            body: JSON.stringify({ chemin: p, question: a.question || '', _project: ENV.JACQUARD_PROJECT, _thread: ENV.JACQUARD_THREAD }), signal: AbortSignal.timeout(200000) });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) return erreur(`Image ${p} : vision indisponible (${j.error || r.status}). Appuie-toi sur controles_rendu de convertir_document, ou demande la vérification visuelle à un fil Claude.`);
          return texte(`Image ${p} — regardée pour toi par ${j.modele_exact || 'Claude'}${j.verifie ? ' (modèle vérifié)' : ''} :
${j.description}`);
        } catch (e) { return erreur(`Image ${p} : vision indisponible (${e.message}).`); }
      }
      { const mime = typeImage(p); if (mime) { const st = statSync(p); if (st.size > IMAGE_MAX_OCTETS) return erreur(`image trop grosse (${Math.round(st.size / 1048576)} Mo)`); return { content: [{ type: 'text', text: `Image ${p} (${mime}, ${Math.round(st.size / 1024) || 1} Ko) :` }, { type: 'image', data: readFileSync(p).toString('base64'), mimeType: mime }] }; } }
      const l = readFileSync(p, 'utf8').split('\n'), d = Math.max(1, a.debut || 1), n = Math.min(a.lignes || 2000, 5000);
      { const f = freinLecture.noter(p, { debut: d, lignes: n, pages: pagesPour(statSync(p).size, Math.floor(limitesSortie().octets * 0.85) - 200) }); if (f.stop) return erreur(f.motif); }
      // Page bornée à la taille de sortie du client (fiche du 30/11) : sous Antigravity (8 000 octets), une page plus grosse
      // serait rangée par le CLI dans un dossier illisible, ou coupée par borneSortie dans un fichier qu'on relirait… trop
      // gros à nouveau. On s'arrête avant, à une ligne entière, et on dit où reprendre.
      const budget = Math.floor(limitesSortie().octets * 0.85) - 200;
      const out = []; let taille = 0, coupe = 0;
      for (let i = 0; i < n && d - 1 + i < l.length; i++) {
        let ligne = `${d + i}\t${l[d - 1 + i]}`;
        const t = Buffer.byteLength(ligne, 'utf8') + 1;
        if (taille + t > budget) {
          if (out.length) { coupe = d + i; break; }
          ligne = ligne.slice(0, Math.max(200, Math.floor(budget / 2))) + ' […ligne coupée]'; coupe = d + i + 1;
          out.push(ligne); break;
        }
        out.push(ligne); taille += t;
      }
      if (coupe && coupe <= l.length) return texte(out.join('\n') + `\n… page arrêtée à ${Math.round(taille / 1024) || 1} Ko (${l.length} lignes au total) : suite avec lire_fichier({ chemin, debut: ${coupe} })`);
      return texte(out.join('\n') + (l.length > d - 1 + n ? `\n… (${l.length} lignes au total ; suite : debut ${d + n})` : ''));
    } },
  { natif: 'Glob', name: 'lister_fichiers', description: 'Liste les fichiers dont le chemin correspond à un motif (ex. server/**/*.mjs), relatif au dossier donné (défaut : dossier de travail). Un motif absolu (/chemin/**/*.md) est accepté : il est coupé en dossier + motif.' + texteRacines(),
    inputSchema: { type: 'object', properties: { motif: { type: 'string' }, dossier: { type: 'string' } }, required: ['motif'] },
    async run(a) {
      const c = couperMotif(a.motif, a.dossier || null);
      const base = abs(c.dossier || '.'), g = await garde('Glob', { pattern: c.motif, path: base }); if (!g.ok) return erreur(g.motif);
      if (!existsSync(base)) return introuvable(base, 'dossier');
      const re = globRe(c.motif), r = parcourir(base).map(p => relative(base, p).split('\\').join('/')).filter(p => re.test(p));
      return texte(r.slice(0, 500).join('\n') || '(aucun fichier)');
    } },
  { natif: 'Grep', name: 'chercher', description: 'Cherche une expression régulière dans les fichiers d’un dossier (chemin:ligne:texte).' + texteRacines(),
    inputSchema: { type: 'object', properties: { motif: { type: 'string' }, dossier: { type: 'string' }, glob: { type: 'string', description: 'filtre de fichiers, ex. *.mjs' } }, required: ['motif'] },
    async run(a) {
      let re; try { re = new RegExp(a.motif); } catch (e) { return erreur(`motif illisible (expression régulière) : ${e.message}`); }
      const base = abs(a.dossier || a.chemin || a.path || '.'), g = await garde('Grep', { pattern: a.motif, path: base, ...(a.glob ? { glob: a.glob } : {}) }); if (!g.ok) return erreur(g.motif);
      if (!existsSync(base)) return introuvable(base, 'dossier');
      const fg = a.glob ? globRe(a.glob.includes('/') ? a.glob : '**/' + a.glob) : null, out = [];
      const cible = existsSync(base) && statSync(base).isFile() ? [base] : parcourir(base);
      for (const f of cible) {
        const rel = relative(existsSync(base) && statSync(base).isFile() ? dirname(base) : base, f).split('\\').join('/');
        if (fg && !fg.test(rel)) continue; if (/(^|\/)\.env/.test(rel)) continue;
        let c; try { if (statSync(f).size > 2e6) continue; c = readFileSync(f, 'utf8'); } catch { continue; }
        c.split('\n').forEach((l, i) => { if (out.length < 300 && re.test(l)) out.push(`${rel}:${i + 1}:${l.slice(0, 300)}`); });
      }
      return texte(out.join('\n') || '(rien trouvé)');
    } },
  { natif: 'Write', name: 'ecrire_fichier', description: 'Crée ou remplace un fichier entier (copie gardée pour le retour arrière).',
    inputSchema: { type: 'object', properties: { chemin: { type: 'string' }, contenu: { type: 'string' } }, required: ['chemin', 'contenu'] },
    async run(a) {
      const p = abs(a.chemin), g = await garde('Write', { file_path: p, content: a.contenu }); if (!g.ok) return erreur(g.motif);
      { const f = fraicheur(p); if (f) return erreur(f); } // écart E9
      // Secrets lus masqués ([SECRET:…]) : remis à leur vraie valeur si le fichier d'origine les contient (server/masque-secrets.mjs).
      const avant = existsSync(p) ? (() => { try { return readFileSync(p, 'utf8'); } catch { return ''; } })() : '';
      mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, demasquer(g.entree?.content ?? a.contenu, [avant]), 'utf8');
      noterLu(p);
      return texte(`écrit : ${p}`);
    } },
  { natif: 'Edit', name: 'modifier_fichier', description: 'Remplace un passage EXACT d’un fichier (unique, sauf tout=true). Lis le fichier d’abord (lire_fichier) : refusé sinon, ou s’il a changé depuis. Plusieurs changements, dans un ou plusieurs fichiers : UN appel avec modifications (liste de { ancien, nouveau, tout?, chemin? }, appliquées dans l’ordre) ; tout ou rien : si une seule échoue, aucun fichier n’est touché.',
    inputSchema: { type: 'object', properties: { chemin: { type: 'string' }, ancien: { type: 'string' }, nouveau: { type: 'string' }, tout: { type: 'boolean' },
      modifications: { type: 'array', description: 'plusieurs remplacements en un appel (tout ou rien) ; chemin facultatif = autre fichier', items: { type: 'object', properties: { ancien: { type: 'string' }, nouveau: { type: 'string' }, tout: { type: 'boolean' }, chemin: { type: 'string' } }, required: ['ancien', 'nouveau'] } } }, required: ['chemin'] },
    async run(a) {
      // Écart E9 (1/12) : plusieurs remplacements, un ou plusieurs fichiers, tout ou rien (comme MultiEdit de Claude Code).
      const liste = [...(a.ancien != null || a.nouveau != null ? [{ ancien: a.ancien, nouveau: a.nouveau, tout: a.tout }] : []), ...(Array.isArray(a.modifications) ? a.modifications : [])];
      if (!liste.length) return erreur('rien à modifier : donne ancien et nouveau, ou modifications');
      const parFichier = new Map();
      for (const x of liste) { if (!x || typeof x !== 'object') return erreur('modifications : chaque élément est { ancien, nouveau, tout?, chemin? }'); const p = abs(x.chemin || a.chemin); if (!parFichier.has(p)) parFichier.set(p, []); parFichier.get(p).push(x); }
      if (parFichier.size > 20) return erreur('20 fichiers au plus par appel');
      // 1. Tout est vérifié avant d'écrire quoi que ce soit : garde, existence, lecture préalable, passages.
      const prets = [];
      for (const [p, mods] of parFichier) {
        const g = mods.length > 1
          ? await garde('MultiEdit', { file_path: p, edits: mods.map(x => ({ old_string: x.ancien, new_string: x.nouveau, replace_all: !!x.tout })) })
          : await garde('Edit', { file_path: p, old_string: mods[0].ancien, new_string: mods[0].nouveau, replace_all: !!mods[0].tout });
        if (!g.ok) return erreur(parFichier.size > 1 ? `${p} : ${g.motif} (aucun fichier modifié)` : g.motif);
        if (!existsSync(p)) return introuvable(p);
        const f = fraicheur(p); if (f) return erreur(parFichier.size > 1 ? `${f} (aucun fichier modifié)` : f);
        const c = readFileSync(p, 'utf8');
        const r = appliquer(c, mods);
        if (r.erreur) return erreur(parFichier.size > 1 ? `${p} : ${r.erreur} (aucun fichier modifié)` : r.erreur);
        prets.push({ p, avant: c, apres: r.texte, n: r.n });
      }
      // 2. Écriture ; au moindre échec, les fichiers déjà écrits reviennent à leur état d'avant.
      const ecrits = [];
      try { for (const x of prets) { writeFileSync(x.p, x.apres, 'utf8'); ecrits.push(x); noterLu(x.p); } }
      catch (e) { for (const x of ecrits) { try { writeFileSync(x.p, x.avant, 'utf8'); noterLu(x.p); } catch {} } return erreur(`écriture impossible (${e.message}) : rien n'a été changé`); }
      return texte(prets.map(x => `modifié : ${x.p} (${x.n} remplacement${x.n > 1 ? 's' : ''})`).join('\n'));
    } },
  { natif: 'Bash', name: 'commande', description: 'Lance une commande shell (bash) dans le dossier de travail, en bac à sable sans réseau : git status/add/commit, node --check, tests…',
    inputSchema: { type: 'object', properties: { commande: { type: 'string' }, dossier: { type: 'string' }, delai_s: { type: 'number', description: 'secondes max (120 par défaut, 600 max)' } }, required: ['commande'] },
    async run(a) {
      // Le garde juge la commande là où elle s'exécute (06/12, passation : avant, dossier=/ailleurs échappait aux dossiers
      // permis et aux verrous, le garde jugeait dans le dossier de travail). Même dossier réel (liens résolus) pour le garde
      // et pour le lancement, passé en cwd : rien n'est interpolé dans la commande.
      let dossier = abs(a.dossier || '.');
      try { dossier = realpathSync(dossier); } catch { return erreur(`dossier introuvable : ${dossier}`); }
      // Le garde fait confiance au dossier de lancement (celui de Claude est toujours son projet) : on ne lance donc que
      // dans les dossiers du fil (JACQUARD_DIRS). Ailleurs, un « cd » dans la commande, que le garde lit et juge.
      const reel = p => { try { return realpathSync(p); } catch { return resolve(p); } };
      const dedans = (d, b) => { const r = relative(b, d); return r === '' || (!!r && !r.startsWith('..') && !isAbsolute(r)); };
      const fil = String(ENV.JACQUARD_DIRS || '').split(';').map(s => s.trim()).filter(Boolean).map(reel);
      if (!fil.some(b => dedans(dossier, b))) return erreur(`Garde Jacquard : dossier de lancement hors des dossiers de ce fil (${dossier}). Lance dans ton dossier de travail et, pour lire ailleurs, mets le chemin ou un cd dans la commande : le garde le jugera.`);
      const g = await garde('Bash', { command: a.commande }, dossier); if (!g.ok) return erreur(g.motif);
      const depuis = Date.now();
      const r = await lancer(g.entree?.command || a.commande, dossier, Math.min(Math.max(a.delai_s || 120, 1), 600));
      // 07/12 (Astrolab) : fichiers créés ou modifiés pendant la commande (un parcours borné après coup), pour ne plus les chercher.
      { let tx = ''; try { tx = texteFichiersTouches(fichiersTouches(dossier, { depuis })); } catch {} if (tx) r.sortie = `${r.sortie.slice(-28000)}\n\n${tx}`; }
      // Reprise après erreur (écart E2, 1/12) : cause probable et prochaine étape, comme le crochet après outil de Claude.
      const note = r.code === 0 ? '' : indiceErreur(r.sortie, { ...ctxBac(), commande: a.commande });
      return (r.code === 0 ? texte : erreur)(`code ${r.code}\n${r.sortie.slice(-30000)}${note ? `\n\n${note}` : ''}`);
    } },
].filter(o => ENV.JACQUARD_DIRS && outilPermis(o));

const rl = createInterface({ input: process.stdin });
const send = o => process.stdout.write(JSON.stringify(o) + '\n');
rl.on('line', async l => {
  let m; try { m = JSON.parse(l); } catch { return; }
  if (m.method === 'initialize') return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'jacquard-fichiers', version: '1' } } });
  if (m.method === 'tools/list') return send({ jsonrpc: '2.0', id: m.id, result: { tools: avecSignatures(outils.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })), decrireAttendus) } });
  if (m.method === 'tools/call') {
    const o = outils.find(x => x.name === m.params?.name);
    // Arguments vérifiés avant l'appel (requis non vides, types, noms) : sans motif, plus de « (aucun fichier) » trompeur.
    let r;
    try {
      const v = o ? validerArguments(o.inputSchema, normaliserAlias(o.name, m.params.arguments), { outil: o.name }) : null;
      r = !o ? erreur('outil inconnu') : !v.ok ? erreur(v.erreur) : await o.run(v.args);
    } catch (e) { r = erreur(e.message); }
    // Point d'arrêt entre deux outils (R15, Gemini / Antigravity) : si l’utilisateur a envoyé un message pendant l'outil,
    // on le livre à la fin de la sortie de l'outil pour que l'agent le prenne en compte tout de suite.
    // Grosse sortie (50 Ko / 2 000 lignes) : texte complet sur disque dans le dossier du fil, extrait + chemin dans le contexte.
    // Secrets (clés, jetons, mots de passe) masqués avant d'arriver au modèle (server/masque-secrets.mjs).
    if (r?.content?.[0]?.text != null) r.content[0].text = masquerSortie(String(r.content[0].text));
    if (r?.content?.[0]?.text != null) r.content[0].text = borneSortie(String(r.content[0].text), { outil: m.params?.name || 'outil', fil: ENV.JACQUARD_FIL });
    if (r?.content?.[0]?.text != null) r.content[0].text += prendreInjection(ENV.JACQUARD_TMP_DIR, ENV.JACQUARD_FIL);
    return send({ jsonrpc: '2.0', id: m.id, result: r });
  }
  if (m.id !== undefined) send({ jsonrpc: '2.0', id: m.id, result: {} });
});
