// Vieilles branches git (#33, Réglages › Versions › Avancé) : listées avec leur âge et leur état (fusionnée ou non),
// archivage proposé par un bouton = renommage en archive/<nom> (jamais de suppression : les commits restent atteignables
// sous archive/), et les branches fusionnées depuis plus de 7 jours repliées par défaut.
// Hors noyau : ne lit que git par les fonctions de server/mises-a-jour.mjs (maj.git, maj.tryGit), sans le modifier.

export const JOURS_REPLIEES = 7;   // fusionnée depuis plus de 7 jours → repliée par défaut
export const JOURS_VIEILLE = 14;   // non fusionnée, sans commit depuis 14 jours → archivage proposé
const JOUR = 864e5;

/** Nom de branche acceptable pour l'archivage (pas d'option, pas de chemin bizarre, jamais déjà archivée). */
export function nomArchivable(nom) {
  const n = String(nom || '');
  if (!n || n.length > 200 || /^-|\.\.|[\s~^:?*[\\]|@\{|\/\/|\/$|\.lock$|^\./.test(n)) return false;
  return !/^archive\//.test(n);
}

/**
 * Classe des branches { nom, date, fusionnee, fusionnee_le } : rend chaque branche avec age_jours, depuis_fusion_jours,
 * repliee (fusionnée depuis plus de 7 jours) et archivable (fusionnée, ou sans commit depuis 14 jours).
 */
export function classerAnciennes(liste, { maintenant = Date.now(), joursRepliees = JOURS_REPLIEES, joursVieille = JOURS_VIEILLE } = {}) {
  const jours = d => { const t = Date.parse(d || ''); return Number.isFinite(t) ? Math.max(0, Math.floor((maintenant - t) / JOUR)) : null; };
  return (liste || []).map(b => {
    const age = jours(b.date), fus = b.fusionnee ? jours(b.fusionnee_le || b.date) : null;
    const repliee = !!b.fusionnee && fus != null && fus > joursRepliees;
    const archivable = !!b.fusionnee || (age != null && age > joursVieille);
    return { ...b, age_jours: age, depuis_fusion_jours: fus, repliee, archivable };
  }).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}

/**
 * Branches locales (et celles arrivées par un bundle, refs/remotes/bundle/…) autres que la base, la branche en service,
 * « integration » et les archives. git = maj.git (lève en cas d'erreur), tryGit = maj.tryGit.
 */
export function listerBranches({ git, tryGit, base = 'next', maintenant = Date.now() }) {
  const principale = tryGit(['rev-parse', '--abbrev-ref', 'HEAD']) || 'master';
  const refs = tryGit(['for-each-ref', '--format=%(refname)|%(refname:short)|%(committerdate:iso8601-strict)|%(subject)', 'refs/heads', 'refs/remotes/bundle']).split('\n').filter(Boolean);
  const ancetre = (a, b) => { try { git(['merge-base', '--is-ancestor', a, b]); return true; } catch { return false; } };
  const enService = new Set(worktreesBranches(tryGit));
  const l = refs.map(x => { const [ref, nom, date, ...s] = x.split('|'); return { ref, nom, date, sujet: s.join('|') }; })
    .filter(b => !/(^|\/)HEAD$/.test(b.nom) && b.nom !== base && b.nom !== principale && b.nom !== 'integration' && !/^archive\//.test(b.nom))
    .map(b => {
      const fusionnee = ancetre(b.ref, base) || ancetre(b.ref, 'HEAD');
      // Date de fusion : premier commit de la base (ou de la version en service) qui contient la branche.
      let fusionnee_le = null;
      if (fusionnee) {
        const cible = ancetre(b.ref, base) ? base : 'HEAD';
        const premier = tryGit(['rev-list', '--ancestry-path', '--reverse', '--format=%cI', `${b.ref}..${cible}`]).split('\n').find(x => /^\d{4}-/.test(x));
        fusionnee_le = premier || b.date;
      }
      return { nom: b.nom, ref: b.ref, date: b.date, sujet: b.sujet, fusionnee, fusionnee_le, en_service: enService.has(b.nom), bundle: b.ref.startsWith('refs/remotes/') };
    });
  return classerAnciennes(l, { maintenant });
}

/** Branches extraites dans un worktree (chantier en cours, copie d'intégration) : jamais archivées. */
function worktreesBranches(tryGit) {
  return tryGit(['worktree', 'list', '--porcelain']).split('\n').filter(x => x.startsWith('branch ')).map(x => x.slice(7).replace(/^refs\/heads\//, ''));
}

/**
 * Archive une branche : renommée en archive/<nom> (archive/<nom>-<date> si ce nom est pris). Jamais de suppression :
 * le commit reste atteignable sous le nouveau nom. Branche de bundle (refs/remotes/bundle/x) : archive/bundle/x créée,
 * puis l'ancienne référence retirée SEULEMENT si elle pointe toujours sur le même commit.
 */
export function archiverBranche({ git, tryGit, nom, base = 'next' }) {
  const n = String(nom || '');
  if (!nomArchivable(n)) throw Object.assign(new Error('nom de branche refusé'), { code: 400 });
  const principale = tryGit(['rev-parse', '--abbrev-ref', 'HEAD']) || 'master';
  if ([base, principale, 'integration', 'master', 'main', 'next'].includes(n)) throw Object.assign(new Error(`« ${n} » ne s'archive pas (branche de travail de Jacquard)`), { code: 409 });
  if (worktreesBranches(tryGit).includes(n)) throw Object.assign(new Error(`« ${n} » est extraite dans une copie de travail (chantier en cours) : termine-la d'abord`), { code: 409 });
  const local = tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${n}^{commit}`]);
  const bundle = !local && n.startsWith('bundle/') ? tryGit(['rev-parse', '--verify', '--quiet', `refs/remotes/${n}^{commit}`]) : '';
  const sha = local || bundle;
  if (!sha) throw Object.assign(new Error(`branche introuvable : ${n}`), { code: 404 });
  let cible = `archive/${n}`;
  if (tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${cible}`])) cible = `${cible}-${new Date().toISOString().slice(0, 10)}`;
  if (tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${cible}`])) throw Object.assign(new Error(`${cible} existe déjà`), { code: 409 });
  if (local) git(['branch', '-m', n, cible]);
  else {
    git(['update-ref', `refs/heads/${cible}`, sha, '']);              // crée, échoue si elle existe
    git(['update-ref', '-d', `refs/remotes/${n}`, sha]);              // retirée seulement si inchangée
  }
  if (tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${cible}^{commit}`]) !== sha) throw Object.assign(new Error('archivage non vérifié'), { code: 500 });
  return { ok: true, de: n, vers: cible, commit: sha };
}
