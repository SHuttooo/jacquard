#!/usr/bin/env node
// Agent exécutant du PC SANS interface (Ubuntu, ou Windows sans l'appli) : même rôle que la boucle de electron/main.cjs.
// Il vient chercher, sur le Jacquard du NAS, les commandes que l’utilisateur a AUTORISÉES sur une carte, les revérifie avec le
// garde local, les exécute dans un dossier permis et renvoie la sortie. Connexion sortante seulement, aucun port ouvert.
// Il annonce son système (x-pc-os) : le NAS sait ainsi si le PC est sous Windows ou sous Ubuntu (double démarrage).
//
//   JACQUARD_URL=https://nas.exemple.ts.net:8444 node scripts/agent-pc.mjs
//   Jeton : ~/.config/jacquard/pc-jeton.txt (donné une fois par Réglages › PC › Associer), droits 600.
//   Dossier permis : JACQUARD_PC_RACINE (défaut ~/Projets sous Ubuntu, ~/Documents/Projets sous Windows).
import { readFileSync, existsSync, statSync, mkdirSync } from 'node:fs';
import { join, resolve, relative, isAbsolute, sep } from 'node:path';
import { homedir, platform } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import protocolePC from '../electron/protocole-pc.cjs';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const WIN = platform() === 'win32';
const OS = WIN ? 'windows' : 'ubuntu';
const ORIGIN = (process.env.JACQUARD_URL || '').replace(/\/$/, '');
const FJETON = process.env.JACQUARD_PC_JETON_FICHIER || join(homedir(), '.config', 'jacquard', 'pc-jeton.txt');
const RACINE = resolve(process.env.JACQUARD_PC_RACINE || (WIN ? join(homedir(), 'Documents', 'Projets') : join(homedir(), 'Projets')));
if (!ORIGIN) { console.error('JACQUARD_URL manquant (adresse du Jacquard du NAS)'); process.exit(64); }
if (!existsSync(FJETON)) { console.error(`jeton absent : ${FJETON} (Réglages › PC › Associer, puis colle le jeton dans ce fichier, chmod 600)`); process.exit(64); }
if (!WIN && (statSync(FJETON).mode & 0o077)) { console.error(`${FJETON} est lisible par d'autres : chmod 600`); process.exit(64); }
const jeton = () => readFileSync(FJETON, 'utf8').trim();
const h = () => ({ 'x-pc-jeton': jeton(), 'x-pc-os': OS, 'x-pc-capacites': 'protocole1', 'x-jacquard-client': '1', 'content-type': 'application/json' });
const protocole = protocolePC.creerProtocolePC({
  dossier: () => protocolePC.dossierActions(FJETON, ORIGIN, jeton()),
  poster: async (id, corps) => {
    const r = await fetch(`${ORIGIN}/api/pc/travail/${id}`, { method: 'POST', headers: h(), body: JSON.stringify(corps), signal: AbortSignal.timeout(15000) });
    return r.json();
  },
});
const dansRacine = d => { const rel = relative(RACINE, resolve(d)); return !rel.startsWith('..') && !isAbsolute(rel); };

function gardeLocal(commande, dossier) {
  try {
    const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name: WIN ? 'PowerShell' : 'Bash', tool_input: { command: commande }, cwd: dossier }), encoding: 'utf8', timeout: 60000,
      env: { ...process.env, JACQUARD_DIRS: dossier, JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '', JACQUARD_SHELL: 'large', JACQUARD_MODE: 'patron', JACQUARD_PERMISSIONS: 'demander', JACQUARD_ALLOW: '' } });
    const o = JSON.parse(r.stdout || '{}').hookSpecificOutput || {};
    return o.permissionDecision === 'deny' ? String(o.permissionDecisionReason || 'refusé par le garde') : null;
  } catch (e) { return `garde local indisponible (${e.message})`; }
}

async function tour() {
  await protocole.retransmettre();
  const r = await fetch(`${ORIGIN}/api/pc/travail`, { headers: h(), signal: AbortSignal.timeout(10000) });
  if (r.status === 403) { console.error('jeton refusé : réassocie le PC'); return; }
  const t = await r.json();
  if (!t.id) return;
  if (t.protocole != null || t.action_id != null) return protocole.recevoir(t, () => traiter(t), { attendreFin: true });
  return traiter(t);
}
async function traiter(t) {
  // Sans dossier précis : <racine>/_jacquard (#59), créé au besoin ; jamais la racine elle-même.
  const dJacquard = join(RACINE, '_jacquard');
  const dossier = !t.dossier ? dJacquard : dansRacine(t.dossier) ? resolve(t.dossier) : null;
  if (dossier && (dossier === dJacquard || dossier.startsWith(dJacquard + sep)) && !existsSync(dossier)) { try { mkdirSync(dossier, { recursive: true }); } catch {} }
  const refus = !dossier ? `dossier non permis (seulement sous ${RACINE})` : !existsSync(dossier) ? 'dossier introuvable' : gardeLocal(t.commande, dossier);
  if (refus) return protocole.envoyer(t.id, { refus: true, sortie: `Refusé sur le PC (${OS}) : ${refus}` });
  console.log(`[agent-pc] ${t.id} : ${t.commande.slice(0, 120)}`);
  const p = WIN ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', t.commande], { cwd: dossier, windowsHide: true })
    : spawn('bash', ['-lc', t.commande], { cwd: dossier });
  let sortie = ''; const ajoute = d => { if (sortie.length < 100000) sortie += d.toString(); };
  p.stdout.on('data', ajoute); p.stderr.on('data', ajoute);
  const minuteur = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} sortie += '\n(arrêté : plus de 10 minutes)'; }, 10 * 60e3);
  const code = await new Promise(ok => p.on('close', ok));
  clearTimeout(minuteur);
  await protocole.envoyer(t.id, { sortie, code });
}
let occupe = false;
setInterval(async () => { if (occupe) return; occupe = true; try { await tour(); } catch (e) { console.error('[agent-pc]', e.message); } finally { occupe = false; } }, 3000);
console.log(`[agent-pc] actif (${OS}), dossier permis : ${RACINE}, Jacquard : ${ORIGIN}`);
