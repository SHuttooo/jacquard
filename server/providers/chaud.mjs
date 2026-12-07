// Claude « chaud » (premier mot, 1/12) : le processus Claude Code du PROCHAIN tour de la conversation principale est lancé
// d'avance, dès la fin du tour précédent, avec exactement les mêmes réglages et la même session. Il démarre (Node, réglages,
// serveurs MCP, bac à sable) puis attend son message sur l'entrée. Quand l’utilisateur écrit, le message part tout de suite.
// Mesuré sur une vraie session de 125 k tokens (NAS, 1/12) : début de la réponse du modèle 1,3 à 1,6 s après le message
// avec un lancement à froid, 0,7 à 1,0 s avec un processus prêt.
//
// Règles :
//  - un processus prêt n'est repris que si TOUT est identique (commande, arguments, contenu des fichiers de consigne et
//    MCP, dossier, environnement) : sinon il est arrêté et le tour part à froid, comme avant ;
//  - la session reprise (--resume) n'a pas changé depuis son lancement (taille du fichier de session) ;
//  - un seul processus prêt à la fois (mémoire du NAS), arrêté au bout de 10 min sans servir ;
//  - JACQUARD_CLAUDE_CHAUD=0 (ou chaud: false dans la config du fournisseur) coupe tout.
import { statSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';

const DUREE_MS = 10 * 60 * 1000;
let pret = null; // { cle, child, fichiers, session, stderr, minuterie, depuis }
// Effacement d'un fichier temporaire : celui de claude-cli (il le retire aussi de sa liste de sortie), sinon rmSync.
let effacer = f => { if (f) try { rmSync(f, { force: true }); } catch {} };
export const brancherEffacement = fn => { if (typeof fn === 'function') effacer = fn; };

export const chaudActif = (cfg = {}) => cfg.chaud !== false && process.env.JACQUARD_CLAUDE_CHAUD !== '0';

/** Clé d'un lancement : commande, arguments (fichiers temporaires remplacés par l'empreinte de leur contenu), dossier, env. */
export function cleLancement({ bin, args, cwd, env = {}, fichiers = [] }) {
  const h = createHash('sha256');
  const parFichier = new Map(fichiers.filter(Boolean).map(f => { let c = ''; try { c = readFileSync(f, 'utf8'); } catch {} return [f, 'fichier:' + createHash('sha256').update(c).digest('hex')]; }));
  h.update(JSON.stringify({ bin, args: args.map(a => parFichier.get(a) || a), cwd: cwd || '', env: Object.keys(env).sort().map(k => [k, env[k]]) }));
  return h.digest('hex');
}

/** Fichier de session de Claude Code pour (dossier, session) : sert à voir si la session a bougé entre-temps. */
export function fichierSession(cwd, sessionId, base = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')) {
  if (!cwd || !sessionId) return null;
  return join(base, 'projects', String(cwd).replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`);
}
// Taille seulement : Claude Code réécrit le fichier de session au démarrage d'une reprise (date changée, même taille ;
// banc du 1/12 : tous les processus prêts étaient écartés pour « session modifiée »). Une autre écriture y AJOUTE des lignes.
const empreinte = f => { try { return statSync(f).size; } catch { return null; } };

function tuer(p, tuerArbre) {
  if (!p) return;
  clearTimeout(p.minuterie);
  try { p.child.stdin.end(); } catch {}
  try { tuerArbre(p.child); } catch {}
  for (const f of p.fichiers || []) effacer(f);
}

/** Dépose un processus prêt (remplace et arrête le précédent). */
export function deposer({ cle, child, fichiers, cwd, sessionId, tuerArbre, duree = DUREE_MS }) {
  tuer(pret, tuerArbre);
  const fs = fichierSession(cwd, sessionId);
  const p = { cle, child, fichiers, session: fs ? { f: fs, e: empreinte(fs) } : null, stderr: '', depuis: Date.now(), tuerArbre };
  // stderr lu pendant l'attente (le tuyau ne doit pas se remplir) ; son début est rendu au tour qui reprend le processus.
  child.stderr.setEncoding('utf8');
  p.ecouteErr = d => { if (p.stderr.length < 800) p.stderr += d.slice(0, 800 - p.stderr.length); };
  child.stderr.on('data', p.ecouteErr);
  child.on('exit', () => { if (pret === p) { clearTimeout(p.minuterie); for (const f of p.fichiers || []) effacer(f); pret = null; } });
  // Relevé refait une fois le démarrage passé (la reprise peut réécrire le fichier).
  if (p.session) { const t = setTimeout(() => { if (pret === p) p.session.e = empreinte(p.session.f); }, 2000); t.unref?.(); }
  p.minuterie = setTimeout(() => { if (pret === p) { pret = null; tuer(p, tuerArbre); } }, duree);
  p.minuterie.unref?.();
  pret = p;
  return p;
}

/**
 * Reprend le processus prêt s'il correspond exactement (sinon l'arrête). Rend { child, fichiers, stderr } ou null,
 * avec la raison du refus dans `raison` (journal).
 */
export function prendre(cle, tuerArbre) {
  const p = pret;
  if (!p) return { pret: null, raison: 'aucun' };
  pret = null;
  clearTimeout(p.minuterie);
  let raison = null;
  if (p.cle !== cle) raison = 'réglages différents';
  else if (p.child.exitCode !== null || p.child.signalCode !== null || p.child.killed) raison = 'processus arrêté';
  else if (p.session && p.session.e !== empreinte(p.session.f)) raison = 'session modifiée';
  if (raison) { tuer(p, tuerArbre); return { pret: null, raison }; }
  p.child.stderr.off('data', p.ecouteErr);
  return { pret: { child: p.child, fichiers: p.fichiers, stderr: p.stderr, attente_ms: Date.now() - p.depuis }, raison: null };
}

/** Arrête le processus prêt (arrêt du serveur, changement de modèle…). */
export function vider(tuerArbre) { const p = pret; pret = null; tuer(p, tuerArbre || p?.tuerArbre || (c => c.kill())); }
export const etatChaud = () => pret ? { depuis: pret.depuis, pid: pret.child.pid } : null;
