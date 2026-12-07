// Conclusion d'un fil en lecture seule (#52 b, fiche Évolution 9dfef79410ae, 30/11) : un audit fait dans un fil en
// niveau Lecture finissait sur « la conclusion n'est enregistrée nulle part dans le projet : elle reste seulement dans
// cette conversation » (l'agent ne peut rien écrire, c'est voulu). Le SERVEUR garde donc lui-même la conclusion : la
// dernière réponse de fond du fil va dans <dossier du projet>/donnees/conclusions/<date>-<fil>.md (un fichier par fil,
// remplacé par la conclusion suivante ; une réponse courte comme « d'accord, sujet fermé » ne l'écrase pas). Aucun droit
// d'écriture n'est donné à l'agent : le garde et le niveau ne changent pas. Fil incognito : jamais.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const DOSSIER_CONCLUSIONS = join('donnees', 'conclusions');
const RE_FOND = /(conclusion|en r[ée]sum[ée]|verdict|bilan|recommand|ce que je retiens|au final|en bref|synth[èe]se|mon avis|je te conseille|à retenir)/i;

/** Réponse de fond à garder ? Longue (≥ 600 caractères), ou ≥ 200 caractères avec un mot de conclusion. Pur. */
export function estConclusion(texte) {
  const t = String(texte || '').trim();
  if (t.length >= 600) return true;
  return t.length >= 200 && RE_FOND.test(t);
}

export const fichierConclusion = (thread, quand = new Date()) => join(DOSSIER_CONCLUSIONS, `${(thread.created_at || quand.toISOString()).slice(0, 10)}-${String(thread.id).replace(/[^\w-]/g, '').slice(0, 8)}.md`);

/**
 * Garde la conclusion d'un fil en lecture seule. → { chemin (relatif au projet), nouveau } ou null (rien à garder).
 * dir : dossier du projet (écrit par le serveur, hors bac à sable).
 */
export function garderConclusion({ dir, thread, texte, projet = '', quand = new Date() }) {
  if (!dir || !thread || thread.incognito || !estConclusion(texte)) return null;
  const rel = fichierConclusion(thread, quand), abs = join(dir, rel);
  const nouveau = !existsSync(abs);
  mkdirSync(join(dir, DOSSIER_CONCLUSIONS), { recursive: true });
  const corps = String(texte).replace(/\n+> (✓ Vérifié|⚠ Non vérifié|⚠ Hors périmètre)[^\n]*$/u, '').trim();
  writeFileSync(abs, `# ${String(thread.title || 'Fil').replace(/\s+/g, ' ').slice(0, 120)}\n\nConclusion gardée par Jacquard (fil en lecture seule) · projet ${projet || thread.project_id} · fil ${thread.id} · ${quand.toISOString().slice(0, 16).replace('T', ' ')} UTC\n\n${corps}\n`);
  return { chemin: rel.replace(/\\/g, '/'), nouveau };
}

export const CONSIGNE_LECTURE = "En lecture seule, ta conclusion n'est pas perdue : Jacquard garde lui-même ta dernière réponse de fond dans donnees/conclusions/ du projet (un fichier par fil). Ne dis pas qu'elle n'est enregistrée nulle part ; mets la conclusion complète dans ta réponse.";
