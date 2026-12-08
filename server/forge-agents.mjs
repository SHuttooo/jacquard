// Outil « forge » des agents (07/12 soir) : lire, cloner, récupérer et pousser sur la forge Forgejo de l’utilisateur.
// Demande de l’utilisateur : « Forgejo doit être, pour nous, tout ce qu'on stocke en Git ». Phrase noyau associée (garde) :
// « OK, noyau, garde : mes agents poussent librement sur les branches de travail de ma forge Forgejo ; main, push
// forcé et suppression de branche restent une carte ».
//
// Sécurité :
//   - Le jeton (compte « jacquard », non admin, clé forgejo_agents du coffre des services) ne va JAMAIS dans le bac ni
//     dans un dépôt de l'agent : git le reçoit par GIT_ASKPASS, et seulement dans un dépôt nu créé ici, à la config
//     vide (GIT_CONFIG_GLOBAL=/dev/null, GIT_CONFIG_NOSYSTEM, hooks coupés). Un url.insteadOf, un credential.helper ou
//     un hook posé par l'agent dans SON dépôt ne voit donc jamais le jeton.
//   - Le dépôt de l'agent n'échange qu'en local avec ce dépôt nu (sans jeton) ; aucun hook de l'agent n'est lancé.
//   - Pousser : une branche de travail seulement. main, master, HEAD, refs/…, « + », « : », « .. » et les noms
//     invalides sont refusés ici ; la poussée n'est jamais forcée et ne supprime rien. main/master protégées côté
//     Forgejo en plus (seconde barrière).
//   - Tant que le jeton n'est pas déposé : « jeton Forgejo absent ».
import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, existsSync, realpathSync, chmodSync } from 'node:fs';
import { join, resolve, relative, isAbsolute, dirname } from 'node:path';
import { tmpdir } from 'node:os';

export const URL_FORGE = 'http://100.64.0.10:3030';
export const JETON_ABSENT = 'jeton Forgejo absent : l’utilisateur doit le déposer (compte jacquard, clé forgejo_agents du coffre des services)';
const PROTEGEES = /^(main|master|head)$/i;

/** Nom de dépôt « propriétaire/nom » (lettres, chiffres, . _ -), sans « .. ». */
export function depotValide(d) {
  const s = String(d || '').trim().replace(/\.git$/, '');
  return /^[A-Za-z0-9_.-]{1,64}\/[A-Za-z0-9_.-]{1,100}$/.test(s) && !s.includes('..') && !/^\.|\/\./.test(s) ? s : null;
}

/** Branche de travail poussable, ou null (main, master, HEAD, refs/, +, :, .., espaces, noms git invalides). */
export function brancheDeTravail(b) {
  const s = String(b ?? '');
  if (!s || s.length > 120 || s !== s.trim()) return null;
  if (/[\s:+~^?*[\\\x00-\x1f\x7f]|\.\.|@\{|\/\/|^\/|\/$|\.lock$|\.$|^-/.test(s)) return null;
  if (/^refs\//i.test(s) || s.split('/').some(p => !p || p.startsWith('.'))) return null;
  if (PROTEGEES.test(s)) return null;
  return s;
}

/** Dossier DANS le projet (réel, pas de lien qui en sort), ou null. */
export function dossierDansProjet(base, rel, { doitExister = true } = {}) {
  try {
    if (!rel || typeof rel !== 'string' || /\0/.test(rel) || isAbsolute(rel)) return null;
    const b = realpathSync(base), abs = resolve(b, rel);
    let r = relative(b, abs); if (!r || r.startsWith('..') || isAbsolute(r)) return null;
    if (doitExister) { if (!existsSync(abs)) return null; r = relative(b, realpathSync(abs)); if (!r || r.startsWith('..') || isAbsolute(r)) return null; }
    else { if (existsSync(abs)) return null; const p = realpathSync(dirname(abs)); const rp = relative(b, p); if (rp.startsWith('..') || isAbsolute(rp)) return null; }
    return abs;
  } catch { return null; }
}

function lancer(args, { cwd, env = {}, timeout = 120000 } = {}) {
  return new Promise(res => execFile('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.file.allow=always', '-c', 'protocol.ext.allow=never', ...args],
    { cwd, timeout, maxBuffer: 4 << 20, env: { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', LANG: 'C', ...env } },
    (e, out, err) => res({ ok: !e, code: e?.code ?? 0, out: String(out || ''), err: String(err || '') })));
}

/**
 * createForgeAgents({ jeton: () => string|null, url, fetchImpl })
 *   depots()                       → dépôts que le compte voit
 *   cloner({ base, depot, dossier })
 *   recuperer({ base, dossier })   → met à jour refs/remotes/forge/* du clone
 *   pousser({ base, dossier, branche })
 */
export function createForgeAgents({ jeton = () => null, url = URL_FORGE, fetchImpl = globalThis.fetch, git = lancer } = {}) {
  const U = String(url).replace(/\/+$/, '');
  const sansJeton = (s, j) => j ? String(s).split(j).join('***') : String(s);
  // Dépôt nu temporaire, config vide, avec un GIT_ASKPASS qui lit le jeton dans l'environnement de CE git seulement.
  function avecJeton(f) {
    const j = jeton(); if (!j) return Promise.resolve({ erreur: JETON_ABSENT });
    const d = mkdtempSync(join(tmpdir(), 'forge-'));
    const ask = join(d, 'askpass.sh'); writeFileSync(ask, '#!/bin/sh\ncase "$1" in Username*) echo jacquard;; *) printf "%s\\n" "$FORGE_JETON";; esac\n'); chmodSync(ask, 0o700);
    const env = { GIT_ASKPASS: ask, FORGE_JETON: j };
    return Promise.resolve().then(() => f({ d, env, j })).catch(e => ({ erreur: sansJeton(e.message || e, j) })).finally(() => { try { rmSync(d, { recursive: true, force: true }); } catch {} });
  }
  const echec = (r, j, quoi) => ({ erreur: `${quoi} : ${sansJeton((r.err || r.out).trim().split('\n').slice(-2).join(' '), j).slice(0, 300) || 'échec'}` });

  return {
    async depots() {
      const j = jeton(); if (!j) return { erreur: JETON_ABSENT };
      const r = await fetchImpl(`${U}/api/v1/repos/search?limit=50`, { headers: { authorization: `token ${j}`, accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) return { erreur: `Forgejo répond ${r.status}` };
      const x = await r.json();
      return { depots: (x.data || []).map(d => ({ depot: d.full_name, prive: d.private, branche_defaut: d.default_branch, ecriture: !!d.permissions?.push, maj: d.updated_at })) };
    },
    cloner({ base, depot, dossier }) {
      const dep = depotValide(depot); if (!dep) return Promise.resolve({ erreur: 'dépôt : « propriétaire/nom » attendu (ex. proprio/jacquard)' });
      const cible = dossierDansProjet(base, dossier || dep.split('/')[1], { doitExister: false });
      if (!cible) return Promise.resolve({ erreur: 'dossier : chemin relatif, dans le projet, qui n’existe pas encore' });
      return avecJeton(async ({ d, env, j }) => {
        // Clone direct dans un dossier neuf (aucune config de l'agent n'y existe) ; d sert au seul GIT_ASKPASS.
        const r = await git(['clone', '-q', '--no-recurse-submodules', '--origin', 'forge', `${U}/${dep}.git`, cible], { env, timeout: 300000 });
        if (!r.ok) return echec(r, j, 'clone refusé'); // git efface lui-même le dossier qu'il a créé
        return { ok: true, dossier: relative(realpathSync(base), cible), depot: dep, info: 'clone prêt ; « forge » est le dépôt distant (récupérer / pousser avec cet outil, jamais git push)' };
      });
    },
    recuperer({ base, dossier }) {
      const rep = dossierDansProjet(base, dossier); if (!rep || !existsSync(join(rep, '.git'))) return Promise.resolve({ erreur: 'dossier : un clone du projet (avec .git)' });
      return avecJeton(async ({ d, env, j }) => {
        const url = (await git(['-C', rep, 'config', '--get', 'remote.forge.url'])).out.trim();
        const dep = depotValide(url.startsWith(U + '/') ? url.slice(U.length + 1) : ''); if (!dep) return { erreur: 'ce clone n’a pas la forge pour dépôt « forge »' };
        const nu = join(d, 'n.git'); await git(['init', '-q', '--bare', nu]);
        const r = await git(['-C', nu, 'fetch', '-q', '--no-tags', `${U}/${dep}.git`, '+refs/heads/*:refs/heads/*'], { env, timeout: 300000 });
        if (!r.ok) return echec(r, j, 'récupération refusée');
        // Le dépôt de l'agent tire en LOCAL depuis le dépôt nu, sans jeton.
        const l = await git(['-C', rep, 'fetch', '-q', '--no-tags', nu, '+refs/heads/*:refs/remotes/forge/*']);
        if (!l.ok) return echec(l, j, 'mise à jour locale refusée');
        return { ok: true, depot: dep, info: 'refs/remotes/forge/* à jour' };
      });
    },
    pousser({ base, dossier, branche }) {
      const b = brancheDeTravail(branche);
      if (!b) return Promise.resolve({ erreur: 'branche : une branche de travail (pas main, master, HEAD, refs/…, ni « + », « : », « .. ») ; main, push forcé et suppression passent par l’utilisateur' });
      const rep = dossierDansProjet(base, dossier); if (!rep || !existsSync(join(rep, '.git'))) return Promise.resolve({ erreur: 'dossier : un clone du projet (avec .git)' });
      return avecJeton(async ({ d, env, j }) => {
        const url = (await git(['-C', rep, 'config', '--get', 'remote.forge.url'])).out.trim();
        const dep = depotValide(url.startsWith(U + '/') ? url.slice(U.length + 1) : ''); if (!dep) return { erreur: 'ce clone n’a pas la forge pour dépôt « forge »' };
        const nu = join(d, 'n.git'); await git(['init', '-q', '--bare', nu]);
        // Copie locale de la seule branche (sans jeton), puis poussée NON forcée depuis le dépôt nu propre.
        const l = await git(['-C', nu, 'fetch', '-q', '--no-tags', rep, `refs/heads/${b}:refs/heads/${b}`]);
        if (!l.ok) return echec(l, j, `branche « ${b} » introuvable dans le clone`);
        const r = await git(['-C', nu, 'push', '-q', '--no-verify', `${U}/${dep}.git`, `refs/heads/${b}:refs/heads/${b}`], { env, timeout: 300000 });
        if (!r.ok) return echec(r, j, /non-fast-forward|fetch first|rejected/i.test(r.err) ? 'poussée refusée (la forge a avancé : récupère puis rebase ; jamais de push forcé)' : 'poussée refusée');
        return { ok: true, depot: dep, branche: b, lien: `${U}/${dep}/src/branch/${b}` };
      });
    },
  };
}
