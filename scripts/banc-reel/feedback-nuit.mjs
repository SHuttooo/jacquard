// Banc de nuit : les erreurs et refus évitables EN PRIORITÉ (demande de l’utilisateur, 30/11 ; server/feedback-erreurs.mjs).
// Lancé par nuit.sh AVANT les scénarios, dans un conteneur jetable, sur le code next (jamais le code en service) :
//   node scripts/banc-reel/feedback-nuit.mjs <feedback-erreurs.json> <feedback-nuit.json> <propositions.md> [date]
// Pour chaque fiche fréquente issue du garde (refus, carte), rejoue les commandes notées (secrets déjà masqués) dans le
// garde du code essayé, avec un environnement proche de celui d'un fil (mode classique, dossier du projet) :
//   - encore refusé / encore une carte → « reproduit » ; si la cause est dans le noyau (garde, règles), une proposition
//     est écrite (cas, règle en cause, piste, test de non-régression) : nuit.sh la commite dans une branche
//     nuit/feedback-<date> partie de next (docs/propositions-noyau-feedback-<date>.md), sans rien déployer ;
//   - permis → « déjà corrigé dans next » ; commande illisible ou outil inconnu → « non rejouable ».
// Les autres fiches (erreurs d'outils, de tours, de l'interface) sont listées pour le passage de nuit du serveur (tâche
// « codeur » dans jacquard-next, à 03:40) qui les reproduit et prépare la correction dans sa branche de chantier.
// Rien ne part vers l'extérieur ; aucun journal du garde n'est écrit (JACQUARD_LOG et JACQUARD_ASKLOG non donnés).
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluer } from '../../server/garde-evaluer.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..');

/** Entrée d'outil à rejouer, à partir de ce que le serveur a noté. */
export function entreeRejeu(r) {
  const outil = String(r.outil || '');
  if (r.entree && typeof r.entree === 'object') return { tool_name: outil, tool_input: r.entree };
  const c = String(r.commande || '');
  if (!c.trim()) return null;
  if (/^(Bash|PowerShell)$/.test(outil)) return { tool_name: outil, tool_input: { command: c } };
  if (/^(Read|Write|Edit|NotebookRead)$/.test(outil)) return { tool_name: outil, tool_input: { file_path: c } };
  if (/^(Grep|Glob)$/.test(outil)) return { tool_name: outil, tool_input: { pattern: c } };
  return null;
}

/** Rejoue les cas d'une fiche ; evaluerFn injectable (tests). */
export function rejouer(fiche, { evaluerFn = evaluer, racine = ROOT, dossierProjets = '/mnt/nas/Projets/jacquard/projets' } = {}) {
  const decisions = [];
  for (const r of fiche.rejeu || []) {
    const e = entreeRejeu(r); if (!e) continue;
    const projet = String(r.projet || 'jacquard').replace(/[^\w-]/g, '') || 'jacquard';
    const dir = join(dossierProjets, projet);
    const tmp = join(tmpdir(), `feedback-nuit-${process.pid}`); mkdirSync(tmp, { recursive: true });
    let d;
    try {
      d = evaluerFn({ ...e, cwd: existsSync(dir) ? dir : tmp, env: { JACQUARD_RULES: join(racine, 'config', 'regles.yaml'), JACQUARD_DIRS: dir, JACQUARD_PROJET_DIR: dir, JACQUARD_PERMISSIONS: 'classique', JACQUARD_PROJET: projet, JACQUARD_FIL: 'banc-feedback', JACQUARD_TMP_DIR: tmp }, timeout: 20000 });
    } catch (err) { d = { type: 'erreur', motif: String(err.message || err).slice(0, 200) }; }
    decisions.push({ type: d.type, motif: String(d.motif || '').slice(0, 300), raisons: d.raisons || [] });
  }
  const attendu = fiche.type === 'carte' ? 'accord' : 'refus';
  const verdict = !decisions.length ? 'non rejouable' : decisions.some(d => d.type === attendu || (attendu === 'refus' && d.type === 'refus')) ? 'reproduit'
    : decisions.every(d => d.type === 'permis') ? 'déjà corrigé dans next' : decisions.some(d => d.type === 'refus' || d.type === 'accord') ? 'reproduit (autre décision)' : 'non rejouable';
  return { decisions, verdict };
}

export function proposition(fiche, res, date) {
  const cas = (fiche.rejeu || []).map((r, i) => `  - \`${String(r.commande || JSON.stringify(r.entree || '')).replace(/`/g, "'").slice(0, 300)}\` (${r.outil || '?'}) → ${res.decisions[i]?.type || '?'}${res.decisions[i]?.motif ? ` : ${res.decisions[i].motif}` : ''}`);
  const attendu = fiche.type === 'carte' ? 'passer sans carte (lecture seule)' : fiche.categorie === 'panne_garde' ? 'ne plus planter (refus clair ou permis)' : 'être permis (lecture anodine) ou refusé avec la bonne cible';
  return [`### ${fiche.titre}`, '', `- Fiche Jacquard Évolution : \`donnees/evolution/${fiche.fiche || '?'}.json\` — ${fiche.n_7j} fois en 7 jours ; cause probable : ${fiche.cause} (${fiche.categorie}).`,
    `- Rejeu de la nuit du ${date} sur le code next : ${res.verdict}.`, `- Cas rejoués (secrets et contenus personnels masqués) :`, ...cas,
    `- Changement proposé (noyau, à valider par l’utilisateur) : revoir la règle du garde qui produit « ${String(res.decisions.find(d => d.motif)?.motif || fiche.titre).slice(0, 160)} » ; ces commandes devraient ${attendu}.`,
    `- Test de non-régression : ajouter ces cas à scripts/test-garde-classique.mjs (décision attendue : ${fiche.type === 'carte' ? 'permis' : 'permis ou refus nommant la vraie cible'}).`, ''].join('\n');
}

export function traiter(exporte, { date = new Date().toISOString().slice(0, 10), evaluerFn = evaluer, racine = ROOT } = {}) {
  const debut = new Date().toISOString();
  const resultats = [], props = [];
  for (const f of exporte?.defauts || []) {
    if (!['refus', 'carte'].includes(f.type)) { resultats.push({ cle: f.cle, titre: f.titre, verdict: 'pour le passage de nuit du serveur (hors garde)', noyau: !!f.noyau }); continue; }
    const res = rejouer(f, { evaluerFn, racine });
    resultats.push({ cle: f.cle, titre: f.titre, categorie: f.categorie, noyau: !!f.noyau, ...res });
    if (f.noyau && /^reproduit/.test(res.verdict)) props.push(proposition(f, res, date));
  }
  const n = v => resultats.filter(r => r.verdict === v || (v === 'reproduit' && /^reproduit/.test(r.verdict || ''))).length;
  return { debut, fin: new Date().toISOString(), date, rejoues: resultats.filter(r => r.decisions).length, reproduits: n('reproduit'), corriges_dans_next: n('déjà corrigé dans next'), resultats,
    texte: props.length ? [`# Propositions noyau — erreurs et refus évitables (nuit du ${date})`, '', `Écrit par le banc de nuit (scripts/banc-reel/feedback-nuit.mjs) à partir des fiches Jacquard Évolution les plus fréquentes (server/feedback-erreurs.mjs). Le garde n'est pas modifié : chaque point attend la décision de l’utilisateur.`, '', ...props].join('\n') : '' };
}

if (process.argv[1] && /feedback-nuit\.mjs$/.test(process.argv[1])) {
  const [entree, sortie, fProp, date] = process.argv.slice(2);
  if (!entree || !sortie) { console.error('usage : feedback-nuit.mjs <feedback-erreurs.json> <feedback-nuit.json> <propositions.md> [date]'); process.exit(2); }
  let exporte = { defauts: [] }; try { exporte = JSON.parse(readFileSync(entree, 'utf8')); } catch (e) { console.log(`pas d'export des erreurs (${e.message}) : rien à rejouer`); }
  const r = traiter(exporte, { date: date || undefined });
  if (fProp) { if (r.texte) { mkdirSync(dirname(fProp), { recursive: true }); writeFileSync(fProp, r.texte); } else if (existsSync(fProp)) rmSync(fProp); }
  const { texte, ...sans } = r;
  writeFileSync(sortie, JSON.stringify({ ...sans, proposition: texte ? `docs/${fProp.split('/').pop()}` : null }, null, 1));
  try { rmSync(join(tmpdir(), `feedback-nuit-${process.pid}`), { recursive: true, force: true }); } catch {}
  console.log(`feedback de nuit : ${r.rejoues} fiche(s) rejouée(s), ${r.reproduits} reproduite(s), ${r.corriges_dans_next} déjà corrigée(s) dans next${texte ? ` ; proposition noyau : ${fProp}` : ''}`);
}
