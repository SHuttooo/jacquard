// Exécution pour un fil de code hors projet « code » (simulation du 01/12/2026, demande 4) : « ajoute slugifier à
// textes.py et teste-la » dans Essai Jacquard (projet général, niveau Édition) — le fil a écrit la fonction et ses tests,
// puis « je n'ai aucun outil pour exécuter des commandes dans ce fil ». Claude Code aurait lancé python test_textes.py.
// Règle (hors noyau : le garde juge toujours chaque commande, le bac à sable reste sans Internet ni secrets) :
//   - projet de code, ou Jacquard : comme avant (executer_code direct) ;
//   - fil en Exécution : direct ;
//   - fil en Édition : direct DANS LE BAC À SABLE (07/12, Q219 : la carte « Exécution pour ce fil » bloquait un simple
//     python3 -I resume.py ; l’utilisateur : exécuter du code dans le bac est permis, « ok bac atelier » du 01/12). Le fil
//     n'est PAS passé en Exécution (pas de Bash) ; le garde juge toujours la commande, une suppression ou ce qu'il
//     demanderait reste une carte, un exécutant hors bac (le PC) aussi ;
//   - fil en Lecture, projet sensible : refus.

export const RAISON_CARTE_EXECUTION = 'ce fil est en Édition dans un projet qui n’est pas « code » : lancer ses tests demande l’Exécution pour ce fil (bac à sable sans Internet ni secrets, dossier du projet, garde actif)';

const estCode = p => p?.kind === 'code' || (p?.kind === 'racine' && p?.owner_id === 'proprio');

/** projet : ligne projects ; niveau : niveau effectif du fil appelant (null = inconnu). */
export function accesExecution({ projet, niveau = null } = {}) {
  if (!projet) return { refus: 'projet inconnu : pas d’exécution' };
  if (projet.sensible) return { refus: 'projet sensible : pas d’exécution' };
  if (estCode(projet)) return { ok: true };
  if (niveau === 'execution') return { ok: true };
  if (niveau === 'edition') return { ok: true, bac_seul: true }; // bac à sable seulement : hors bac → carte (routes-agents)
  return { refus: 'ce fil est en Lecture : pas d’exécution. Donne à l’utilisateur la commande exacte à lancer (ou demande-lui l’Édition pour ce fil).' };
}

export function phraseCarteExecution(cmd, nomProjet = '') {
  return `Donner l’Exécution à ce fil${nomProjet ? ` (${nomProjet})` : ''} et lancer dans le bac à sable : ${String(cmd || '').slice(0, 260)}`;
}

export function texteCarteExecution(numero, deja = false) {
  return deja
    ? `La carte ${numero} (« Exécution pour ce fil ») attend déjà l’utilisateur : n’en dépose pas d’autre. À sa validation, sa commande est lancée, le résultat t’arrive ici et ton fil passe en Exécution ; lance alors tes autres commandes. En attendant, termine ton tour en disant ce qui reste à vérifier.`
    : `C’est la seule carte à demander : si l’utilisateur valide, ton fil passe aussi en Exécution et tes commandes suivantes (tests, scripts) passent sans nouvelle carte, toujours sous le garde.`;
}

/** Passe le fil en Exécution (validation de la carte). Jamais pour un fil incognito ni un projet sensible. */
export function eleverFil(db, th) {
  const t = th ? db.getThread(th) : null;
  if (!t || t.incognito) return false;
  const p = db.getProject(t.project_id);
  if (!p || p.sensible) return false;
  if (t.niveau !== 'execution') db.updateThread(t.id, { niveau: 'execution' });
  return true;
}
