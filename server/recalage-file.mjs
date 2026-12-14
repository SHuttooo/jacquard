import { pruneSur } from './git-prune-sur.mjs';
import { defaireLiens } from './retrait-chantier.mjs';
// Recalage automatique de la file next (accord de l’utilisateur du 03/12, « file plafonnée à 3 + recalage auto ») : après
// chaque mise en service réussie (lot libéré « en_service »), chaque lot encore en attente est recalé sur le nouveau
// master (rebase de sa branche, côté serveur, dans son chantier s'il y est extrait et propre, sinon dans un dossier de
// travail jetable) :
//   - branche déjà contenue dans master → lot « en_service » (rien à refaire) ;
//   - master déjà contenu dans la branche → rien à recaler, le lot reste vert ;
//   - conflit → rebase annulé, le lot sort de la file (« retire »), repasse en chantier « à refaire » et sa fiche est
//     rouverte avec la raison (ou une fiche est créée) ;
//   - sans conflit → lot « a_reverifier », tests ciblés relancés (même chemin que le Pilote, sous lourd.sh) ; il ne
//     redevient « en_attente » (vert) qu'après ; tests rouges → comme un conflit. NAS occupé → réessayé au passage suivant.
// Sûreté (audit croisé du 03/12) : référence de sauvegarde refs/jacquard/avant-recalage/<lot> avant tout rebase, rebase
// --rebase-merges (le contenu d'une fusion n'est jamais perdu), aucun rebase si un agent travaille dans le fil du lot ou si
// le chantier n'est pas propre (fichiers non suivis compris), verrou relu juste avant chaque rebase (un lot dont le fil
// vient de prendre la main n'est jamais réécrit), et branche remise à son état d'avant si l'annulation d'un rebase échoue.
// Git est appelé en asynchrone : la boucle du serveur n'est jamais gelée.
// Rien n'est déployé : deployer_next et accord-deploiement.mjs inchangés. Hors noyau. Aucun modèle, aucun réseau.
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ENV_GIT_AGENT } from './chantiers.mjs';

/** Référence de sauvegarde d'un lot avant recalage. Pur. */
export const refSauvegarde = lot => `refs/jacquard/avant-recalage/${String(lot ?? 'sans-lot').replace(/[^\w.-]/g, '_')}`;

/** Dossier où la branche est extraite (git worktree list --porcelain), ou null. Pur. */
export function dossierDeBranche(porcelain, branche) {
  let chemin = null;
  for (const l of String(porcelain || '').split(/\r?\n/)) {
    if (l.startsWith('worktree ')) chemin = l.slice(9).trim();
    else if (l.trim() === `branch refs/heads/${branche}`) return chemin;
  }
  return null;
}

/**
 * Branche déjà en service SANS être ancêtre de base (06/12, audit : lots 888770a4 et ebf4993a recopiés dans master par
 * cherry-pick sous 086a0ebd et 0aa81cd5, restés 3 jours dans la file à attendre « ok next ») : chaque commit propre à la
 * branche (fusions exclues) a un équivalent de même patch-id dans base (git log --cherry-mark). Rend { oui, sous: [sha
 * courts de base], commits } ; oui = false si la branche n'a aucun commit propre ou si un seul n'a pas d'équivalent.
 */
export async function dejaEnServiceParPatch({ root, branche, base = 'master', env = { ...process.env, ...ENV_GIT_AGENT } }) {
  const run = args => new Promise(res => execFile('git', args, { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 16 * 1024 * 1024 },
    (e, stdout) => res(e ? null : String(stdout || ''))));
  const plage = `${base}...refs/heads/${branche}`;
  const droite = await run(['log', '--cherry-mark', '--right-only', '--no-merges', '--format=%m %h', plage]);
  if (droite == null) return { oui: false, sous: [], commits: 0 };
  const lignes = droite.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (!lignes.length || lignes.some(l => !l.startsWith('='))) return { oui: false, sous: [], commits: lignes.length };
  const gauche = await run(['log', '--cherry-mark', '--left-only', '--no-merges', '--format=%m %h', plage]) || '';
  const sous = gauche.split(/\r?\n/).map(s => s.trim()).filter(l => l.startsWith('=')).map(l => l.slice(2)).slice(0, 5);
  return { oui: true, sous, commits: lignes.length };
}

/**
 * Recale une branche sur base (rebase --rebase-merges), en asynchrone. → Promise<{ etat, avant, apres, dir, conflits, intact, sauvegarde, nettoyer }>
 * etat : introuvable | deja_en_service | a_jour | occupe (chantier non propre, agent actif, main prise) | conflit | recale.
 * peutReecrire() est relu juste avant le rebase : faux → « occupe », rien n'est réécrit.
 * Pour « recale » (et « a_jour » si extraire), dir contient la branche (tests) ; appeler nettoyer() ensuite.
 */
export async function recalerBranche({ root, branche, base = 'master', env = { ...process.env, ...ENV_GIT_AGENT }, extraire = false, lot = null, peutReecrire = () => true }) {
  const run = (args, cwd = root) => new Promise(res => execFile('git', args, { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 16 * 1024 * 1024 },
    (e, stdout, stderr) => res({ status: e ? (typeof e.code === 'number' ? e.code : 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || (e && !stderr ? e.message : '')) })));
  const lire = async (args, cwd = root) => { const r = await run(args, cwd); return r.status === 0 ? r.stdout.trim() : null; };
  const avant = await lire(['rev-parse', '--verify', '--quiet', `refs/heads/${branche}`]);
  const rien = () => {};
  if (!avant) return { etat: 'introuvable', nettoyer: rien };
  if ((await run(['merge-base', '--is-ancestor', avant, base])).status === 0) return { etat: 'deja_en_service', avant, nettoyer: rien };
  { const p = await dejaEnServiceParPatch({ root, branche, base, env }); if (p.oui) return { etat: 'deja_en_service', avant, sous: p.sous, nettoyer: rien }; }
  const aJour = (await run(['merge-base', '--is-ancestor', base, avant])).status === 0;
  if (aJour && !extraire) return { etat: 'a_jour', avant, nettoyer: rien };
  let dir = dossierDeBranche(await lire(['worktree', 'list', '--porcelain']), branche), jetable = false;
  if (dir) {
    if (!existsSync(dir)) return { etat: 'occupe', avant, raison: 'chantier introuvable', nettoyer: rien };
    // Fichiers non suivis compris (audit croisé du 03/12) : un travail en cours non ajouté n'est jamais emporté par un rebase.
    if ((await lire(['status', '--porcelain'], dir) || '').trim()) return { etat: 'occupe', avant, raison: 'chantier avec des modifications non commitées', nettoyer: rien };
  } else {
    dir = join(mkdtempSync(join(tmpdir(), 'jacquard-recalage-')), 'copie'); jetable = true;
    const w = await run(['worktree', 'add', '--quiet', dir, branche]);
    if (w.status !== 0) return { etat: 'occupe', avant, raison: `dossier de travail impossible : ${String(w.stderr).trim().slice(0, 200)}`, nettoyer: () => { try { rmSync(resolve(dir, '..'), { recursive: true, force: true }); } catch {} } };
  }
  const nettoyer = async () => { if (!jetable) return; if (defaireLiens(dir).length) return; /* liens d'abord : server/retrait-chantier.mjs */ await run(['worktree', 'remove', '--force', dir]); try { rmSync(resolve(dir, '..'), { recursive: true, force: true }); } catch {} pruneSur({ cwd: root, env, journal: m => console.error('recalage :', m) }); };
  if (aJour) return { etat: 'a_jour', avant, apres: avant, dir, nettoyer };
  // Relu juste avant de réécrire : un fil qui vient de prendre la main, ou un agent qui travaille, arrête tout.
  let peut = false; try { peut = !!peutReecrire(); } catch {}
  if (!peut) { await nettoyer(); return { etat: 'occupe', avant, raison: 'lot tenu (main prise ou agent actif) : pas de recalage', nettoyer: rien }; }
  const sauvegarde = refSauvegarde(lot ?? branche);
  if ((await run(['update-ref', sauvegarde, avant])).status !== 0) { await nettoyer(); return { etat: 'occupe', avant, raison: `sauvegarde ${sauvegarde} impossible : pas de recalage`, nettoyer: rien }; }
  const r = await run(['rebase', '--rebase-merges', base], dir);
  if (r.status !== 0) {
    const conflits = (await lire(['diff', '--name-only', '--diff-filter=U'], dir) || '').split(/\r?\n/).filter(Boolean);
    await run(['rebase', '--abort'], dir);
    let intact = await lire(['rev-parse', 'HEAD'], dir) === avant && await lire(['rev-parse', `refs/heads/${branche}`]) === avant;
    let restauree = false;
    if (!intact) {
      // Annulation incomplète : la branche est remise à son état d'avant (chantier propre vérifié plus haut, sauvegarde posée).
      await run(['rebase', '--quit'], dir);
      await run(['reset', '--hard', '--quiet', avant], dir);
      intact = await lire(['rev-parse', `refs/heads/${branche}`]) === avant;
      restauree = intact;
    }
    await nettoyer();
    return { etat: 'conflit', avant, conflits, intact, restauree, sauvegarde, nettoyer: rien };
  }
  return { etat: 'recale', avant, apres: await lire(['rev-parse', 'HEAD'], dir), dir, sauvegarde, nettoyer };
}

/**
 * fileNext : server/file-next.mjs ; relancerTests({ dir, base, branche, lot }) → { ok, occupe, resultats } (Pilote :
 * relancerTests) ; aRefaire(lot, raison) : chantier à refaire + fiche rouverte ou créée. Une passe à la fois.
 */
export function createRecalageFile({ fileNext, root, base = () => 'master', relancerTests, aRefaire = () => {}, journal = () => {}, emit = () => {}, recaler = recalerBranche, agentActif = () => false }) {
  let enCours = null;
  /** Lot tenu : verrou vivant sur ce lot (relu à chaque fois), ou agent en plein tour dans son fil. */
  const tenu = l => {
    const v = fileNext.verrou?.();
    if (v?.vivant && (v.lot === l.id || (l.fil && v.fil === l.fil))) return 'main prise (verrou de la file)';
    try { if (agentActif(l)) return 'agent en plein tour dans le fil du lot'; } catch {}
    return null;
  };
  const changer = (l, etat, o) => { const r = fileNext.changerEtat(l.id, etat, o); if (!r?.ok) journal(`Recalage : lot ${l.id} (${l.branche}) non passé « ${etat} » (${r?.error || 'refusé'})`); return r; };
  async function passe() {
    const sortie = [];
    const b = typeof base === 'function' ? base() : base;
    const lots = (fileNext.voir().lots || []).filter(l => l.etat === 'en_attente' || l.etat === 'a_reverifier');
    for (const l of lots) {
      // Verrou relu juste avant chaque lot (audit croisé du 03/12) : un fil a pu prendre la main pendant le lot précédent.
      const t0 = tenu(l); if (t0) { sortie.push({ lot: l.id, etat: 'occupe', raison: t0 }); continue; }
      let r;
      try { r = await recaler({ root, branche: l.branche, base: b, extraire: l.etat === 'a_reverifier', lot: l.id, peutReecrire: () => !tenu(l) }); } catch (e) { sortie.push({ lot: l.id, etat: 'erreur', erreur: e.message }); continue; }
      if (r.etat === 'introuvable' || r.etat === 'occupe') { sortie.push({ lot: l.id, etat: r.etat, raison: r.raison || null }); continue; }
      if (r.etat === 'deja_en_service') { changer(l, 'en_service', { note: r.sous?.length ? `déjà en service sous ${r.sous.join(', ')} (mêmes changements dans ${b}, recalage du ${new Date().toISOString().slice(0, 16)})` : `déjà contenu dans ${b} (recalage du ${new Date().toISOString().slice(0, 16)})` }); sortie.push({ lot: l.id, etat: 'en_service' }); continue; }
      if (r.etat === 'a_jour' && l.etat !== 'a_reverifier') { sortie.push({ lot: l.id, etat: 'a_jour' }); continue; }
      if (r.etat === 'conflit') {
        if (r.intact === false) journal(`ALERTE recalage : la branche ${l.branche} (lot ${l.id}) n'a pas pu être remise en état après l'échec du rebase ; sauvegarde ${r.sauvegarde || '?'} (${String(r.avant).slice(0, 10)})`);
        const raison = `conflit au recalage sur ${b}${r.conflits?.length ? ` (${r.conflits.join(', ')})` : ''} : rebase annulé${r.restauree ? ' (branche remise à son état d\'avant)' : ''}${r.intact === false ? ` — BRANCHE NON INTACTE, sauvegarde ${r.sauvegarde}` : ''}, chantier à refaire`;
        if (changer(l, 'retire', { note: raison })?.ok) { try { aRefaire(l, raison, { sortie: (r.conflits || []).join(', ') }); } catch (e) { journal(`Recalage : lot ${l.id}, fiche non rouverte (${e.message})`); } }
        journal(`File next : lot ${l.id} (${l.branche}) sorti de la file — ${raison}`);
        sortie.push({ lot: l.id, etat: 'conflit', conflits: r.conflits, intact: r.intact !== false }); continue;
      }
      // Recalé (ou à revérifier après un essai interrompu) : tests ciblés avant de redevenir vert.
      const c = changer(l, 'a_reverifier', { commit: r.apres || r.avant, note: `recalé sur ${b} (${String(r.avant).slice(0, 8)} → ${String(r.apres || r.avant).slice(0, 8)}) : tests ciblés relancés${r.sauvegarde ? ` ; avant : ${r.sauvegarde}` : ''}` });
      if (!c?.ok) { try { await r.nettoyer?.(); } catch {} journal(`ALERTE recalage : lot ${l.id} (${l.branche}) recalé mais pris entre-temps ; état d'avant dans ${r.sauvegarde || '?'}`); sortie.push({ lot: l.id, etat: 'occupe', raison: c?.error || 'refusé' }); continue; }
      emit({ type: 'file-next' });
      let t;
      try { t = await relancerTests({ dir: r.dir || root, base: b, branche: l.branche, lot: l }); } catch (e) { t = { ok: false, erreur: e.message, resultats: [] }; } finally { try { await r.nettoyer?.(); } catch {} }
      if (t?.occupe) { sortie.push({ lot: l.id, etat: 'a_reverifier', occupe: true }); continue; }
      const verts = (t?.resultats || []).filter(x => x.ok).map(x => x.test);
      if (t?.ok) { changer(l, 'en_attente', { tests: verts, note: `recalé sur ${b} et revérifié : ${verts.length} test(s) vert(s)` }); sortie.push({ lot: l.id, etat: 'vert', tests: verts }); continue; }
      const rouge = (t?.resultats || []).find(x => !x.ok);
      const raison = `tests rouges après le recalage sur ${b}${rouge ? ` (${rouge.test})` : t?.erreur ? ` (${t.erreur})` : ''} : chantier à refaire`;
      if (changer(l, 'retire', { note: raison })?.ok) { try { aRefaire(l, raison, { sortie: rouge?.fin || t?.erreur || '' }); } catch {} }
      journal(`File next : lot ${l.id} (${l.branche}) sorti de la file — ${raison}`);
      sortie.push({ lot: l.id, etat: 'rouge', test: rouge?.test || null });
    }
    if (sortie.length) emit({ type: 'file-next' });
    return sortie;
  }
  /** Une seule passe à la fois ; un appel pendant une passe la renvoie. */
  function lancer() { if (!enCours) enCours = passe().finally(() => { enCours = null; }); return enCours; }
  /**
   * Passe légère (06/12), sans rebase ni test : les lots en attente dont la branche est déjà en service (ancêtre de base ou
   * mêmes patchs) sortent de la file (« en_service ») et libèrent leur place pour le Pilote. Rend [{ lot, branche, sous }].
   */
  async function retirerDoublons({ dejaEnService = null } = {}) {
    const b = typeof base === 'function' ? base() : base;
    const sortis = [];
    for (const l of (fileNext.voir().lots || []).filter(x => x.etat === 'en_attente')) {
      if (tenu(l)) continue;
      let p = null;
      try { p = dejaEnService ? await dejaEnService(l, b) : await dejaEnServiceParPatch({ root, branche: l.branche, base: b }); } catch { p = null; }
      if (!p?.oui) continue;
      const sous = p.sous?.length ? p.sous.join(', ') : b;
      if (changer(l, 'en_service', { note: `déjà en service sous ${sous} (mêmes changements dans ${b}) : retiré de la file d'office` })?.ok) {
        journal(`File next : lot ${l.id} (${l.branche}) déjà en service sous ${sous} : retiré de la file, sa place est libre`);
        sortis.push({ lot: l.id, branche: l.branche, sous });
      }
    }
    if (sortis.length) emit({ type: 'file-next', doublons: sortis });
    return sortis;
  }
  return { lancer, passe, retirerDoublons };
}
