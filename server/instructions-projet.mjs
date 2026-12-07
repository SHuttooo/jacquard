// Instructions d'un dépôt (AGENTS.md, CLAUDE.md, GEMINI.md) chargées à la demande (lot 2, 29/11), comme les skills :
// le bloc de session ne porte qu'un INDEX (nom, taille, première ligne) ; le texte se lit avec l'outil lire_instructions
// (tous les moteurs, modèles locaux compris : leur outil lire_fichier refuse ces fichiers). Avant, aucun moteur sauf
// Claude Code (CLAUDE.md, natif) ne les voyait ; les mettre en entier dans chaque prompt coûterait à chaque appel.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const FICHIERS_INSTRUCTIONS = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'];
export const LECTURE_MAX_CAR = 20000;

/** Fichiers d'instructions présents à la racine des dossiers donnés (projet, dossier de travail), sans doublon. */
export function trouverInstructions(dossiers = []) {
  const vus = new Set(), out = [];
  for (const d of dossiers.filter(Boolean)) {
    for (const nom of FICHIERS_INSTRUCTIONS) {
      const chemin = join(d, nom);
      if (vus.has(chemin)) continue;
      vus.add(chemin);
      try {
        const st = statSync(chemin);
        if (!st.isFile()) continue;
        let titre = '';
        try { titre = readFileSync(chemin, 'utf8').slice(0, 2000).split('\n').map(l => l.replace(/^#+\s*/, '').trim()).find(Boolean) || ''; } catch {}
        out.push({ fichier: nom, dossier: d, chemin, taille: st.size, titre: titre.slice(0, 100) });
      } catch {}
    }
  }
  return out;
}

/** Index pour le bloc de session ('' si aucun fichier). */
export function indexInstructions(liste) {
  if (!liste.length) return '';
  return `# Instructions du dépôt (à lire à la demande)\n${liste.map(x => `- ${x.fichier} (${x.taille} octets${x.titre ? ` : « ${x.titre} »` : ''}) — ${x.dossier}`).join('\n')}\nAvant de modifier ou de lancer du code ici, lis celui qui te concerne avec lire_instructions (fichier = son nom).`;
}

/** Lecture bornée d'un fichier d'instructions (par son nom ou son chemin listé). */
export function lireInstructions(liste, fichier, { max = LECTURE_MAX_CAR } = {}) {
  if (!fichier) return { fichiers: liste.map(({ fichier: f, dossier, taille, titre }) => ({ fichier: f, dossier, taille, titre })) };
  const x = liste.find(y => y.fichier.toLowerCase() === String(fichier).toLowerCase() || y.chemin === fichier);
  if (!x || !existsSync(x.chemin)) return { error: `aucun fichier d'instructions « ${fichier} » ici (présents : ${liste.map(y => y.fichier).join(', ') || 'aucun'})` };
  const t = readFileSync(x.chemin, 'utf8');
  return { fichier: x.fichier, chemin: x.chemin, contenu: t.length > max ? `${t.slice(0, max)}\n\n[… coupé à ${max} caractères sur ${t.length}]` : t };
}
