// Reprise exacte après un gel ou un redémarrage (lot G, 06/12/2026, docs/reprise-exacte.md).
//
// Avant : un tour coupé (NAS gelé, redémarrage, processus perdu) était relancé avec « reprends là où tu en étais » ou
// abandonné. Le moteur ne savait pas ce qui avait déjà été fait : il pouvait refaire une écriture, un déplacement, une
// commande PC ou un dépôt d'envoi déjà réussi.
//
// Ici : un journal d'étapes, en ajout seul, écrit AVANT chaque appel d'outil puis complété par son résultat.
//  - Fichier data/etapes/etapes.jsonl (une ligne JSON par événement), fsync après chaque ligne d'un outil À EFFET (une
//    lecture peut être refaite : pas de fsync). Borné : au-delà de maxOctets, le fichier devient etapes.1.jsonl (l'ancien
//    etapes.1 est remplacé). Les secrets sont masqués par l'appelant (masque-secrets.mjs) et les textes coupés.
//  - Deux sources d'écriture :
//      flux  : runner.mjs, à l'événement « tool » du moteur (avant l'exécution) puis « tool_result » ; tous les outils ;
//      route : routes-agents.mjs, à l'entrée de /api/agent/<action> (avant d'exécuter) puis à la réponse ; outils Jacquard.
//  - À la relance, resumeReprise() donne au moteur « déjà fait : … ; coupé pendant : … ; reste à faire : … ».
//  - dejaFait() : un outil Jacquard à effet déjà réussi dans un tour coupé de la même chaîne de reprises n'est PAS refait
//    (refus clair, avec le résultat d'alors) ; commencé sans résultat connu : suspendu pour toute la chaîne de reprise.
// Les outils natifs des moteurs (Bash, Write, Edit…) sont résumés au moteur mais pas bloqués : le blocage passerait par le
// garde (noyau), voir docs/reprise-exacte.md, « Proposition pour le noyau ».
import { openSync, writeFileSync, writeSync, fdatasyncSync, closeSync, readFileSync, renameSync, statSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { sansEffet } from './fiabilite.mjs';

// Outils Jacquard (route /api/agent/<action>) dont l'effet ne doit pas être refait après une coupure. Liste fermée : une
// lecture refaite est sans risque, et un outil qui demande à l’utilisateur (permission, demander_a_utilisateur) peut redemander.
// executer (bac à sable) n'y est pas : relancer des tests après une reprise est voulu.
export const ACTIONS_A_EFFET = new Set([
  'deployer_next', 'livrer_chantier', 'importer_conversations', 'lancer_fil', 'lancer_workflow', 'ajuster_allocation',
  'creer_sous_harnais', 'gerer_projet', 'ranger_fait_prive', 'memoriser', 'docker_nas', 'telecharger_pieces_jointes',
  'immich_importer', 'affecter_role', 'brouillon_mail', 'proposer_evenement', 'proposer_google', 'pc', 'revenir',
  'proposer_competence', 'lancer_audit', 'navigateur_agir', 'arreter_fil', 'ecrire_fil', 'ecrire', 'creer_tache',
  'proposer_envoi', 'retirer_envoi', 'creer_projet', 'changer_modele', 'generer_image', 'convertir_document', 'telecharger',
  'pc_ouvrir', 'pc_recuperer_fichier', 'pc_deposer_fichier', 'pc_deplacer', 'pc_recuperer_dossier',
  'recuperer_telechargement', 'deplacer_fil', 'preparer_version', 'programmer_recurrent', 'supprimer_recurrent',
  'file_next_ajouter', 'file_next_prendre', 'file_next_liberer', 'noter_amelioration', 'signaler_a_evolution', 'rappel',
]);

const MAX_RESUME = 160, MAX_RESULTAT = 300, MAX_LIGNES_FAIT = 25;
const court = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

/** JSON à clés triées (même entrée → même texte, quel que soit l'ordre des clés). Pur. */
export function jsonStable(v) {
  if (v === undefined) return 'null';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(jsonStable).join(',')}]`;
  return `{${Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => `${JSON.stringify(k)}:${jsonStable(v[k])}`).join(',')}}`;
}
/** Entrée d'un appel sans les champs techniques (_project, _thread…). Pur. */
export const entreeNette = e => (e && typeof e === 'object' && !Array.isArray(e) ? Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith('_'))) : e ?? null);
/** Clé d'un appel : outil + empreinte de l'entrée. Pur. */
export const cleAppel = (outil, entree) => `${outil}#${createHash('sha256').update(jsonStable(entreeNette(entree))).digest('hex').slice(0, 16)}`;
/** Un appel vu dans le flux du moteur a-t-il un effet ? (même règle que la fiabilité : tout ce qui n'est pas une lecture connue.) */
// Outil Jacquard (mcp__jacquard__x) : la liste fermée ci-dessus décide, comme pour la route.
export const effetFlux = (outil, entree) => { const m = /^mcp__jacquard__(.+)$/.exec(String(outil || '')); return m ? ACTIONS_A_EFFET.has(m[1]) : !sansEffet([{ name: outil, input: entree }]); };

/**
 * Journal d'étapes. dir = dossier (créé) ; maxOctets = taille avant rotation ; fsync = false dans les tests rapides.
 * Rend { avant, apres, etapesDe, dejaFait, resumeReprise, fichier }.
 */
export function createEtapes({ dir, maxOctets = 4 * 1024 * 1024, fsync = true, horloge = () => Date.now() }) {
  mkdirSync(dir, { recursive: true });
  const fichier = join(dir, 'etapes.jsonl'), ancien = join(dir, 'etapes.1.jsonl');
  const parTour = new Map(); // tour → [lignes], dans l'ordre d'écriture
  const ajouterMem = l => { if (l?.tour == null) return; const k = String(l.tour); if (!parTour.has(k)) parTour.set(k, []); parTour.get(k).push(l); if (parTour.size > 3000) parTour.delete(parTour.keys().next().value); };
  for (const f of [ancien, fichier]) {
    let t = ''; try { t = readFileSync(f, 'utf8'); } catch { continue; }
    for (const s of t.split('\n')) { if (!s.trim()) continue; try { ajouterMem(JSON.parse(s)); } catch {} } // ligne coupée par le gel : ignorée
  }
  let fd = null, taille = 0;
  const ouvrir = () => {
    if (fd != null) return;
    fd = openSync(fichier, 'a'); try { taille = statSync(fichier).size; } catch { taille = 0; }
    // Dernière ligne coupée par un gel : on repart sur une ligne neuve, sinon la ligne suivante serait illisible aussi.
    if (taille) { let fin = 0; try { const t = readFileSync(fichier); fin = t[t.length - 1]; } catch {} if (fin && fin !== 0x0a) { writeSync(fd, '\n'); taille++; } }
  };
  function ecrire(l, durable) {
    try {
      ouvrir();
      const s = `${JSON.stringify(l)}\n`;
      writeFileSync(fd, s); taille += Buffer.byteLength(s);
      if (durable && fsync) fdatasyncSync(fd);
      if (taille > maxOctets) { closeSync(fd); fd = null; renameSync(fichier, ancien); }
    } catch (e) {
      // La route contrôle encore le départ de l'action. Un événement de flux peut déjà être passé.
      if (durable && l.source === 'route' && l.t === 'avant') throw e;
      console.error('journal d’étapes', e.message);
    }
    ajouterMem(l);
  }
  const le = () => new Date(horloge()).toISOString();

  /** AVANT l'appel. source 'flux' (id = id d'appel du moteur) ou 'route' (id = numéro rendu ici). Rend l'id. */
  let n = 0;
  function avant({ tour, fil = null, source = 'flux', id = null, outil, entree = null, effet = null, phrase = null }) {
    if (tour == null || !outil) return null;
    // Chargement différé : utiliser_outil est noté comme l'outil réellement appelé.
    if (/^(mcp__jacquard__)?utiliser_outil$/.test(outil) && entree?.nom) { let a = entree.arguments; if (typeof a === 'string') { try { a = JSON.parse(a); } catch {} } outil = `mcp__jacquard__${String(entree.nom).replace(/^mcp__jacquard__/, '')}`; entree = a ?? null; }
    const ef = effet ?? (source === 'route' ? ACTIONS_A_EFFET.has(outil) : effetFlux(outil, entree));
    const i = id ?? `r${horloge().toString(36)}-${++n}`;
    ecrire({ t: 'avant', tour, fil, source, id: i, outil, cle: cleAppel(outil, entree), effet: ef, resume: court(phrase || jsonStable(entreeNette(entree)), MAX_RESUME), le: le() }, ef);
    return i;
  }
  /** APRÈS l'appel : ok = sans erreur ; resultat déjà masqué par l'appelant. */
  function apres({ tour, id, ok, resultat = '' }) {
    if (tour == null || id == null) return;
    const av = (parTour.get(String(tour)) || []).findLast(l => l.t === 'avant' && l.id === id);
    ecrire({ t: 'apres', tour, id, ok: !!ok, resultat: court(resultat, MAX_RESULTAT), le: le() }, !!av?.effet);
  }

  /** Étapes des tours donnés (dans l'ordre) : [{ tour, source, id, outil, cle, effet, resume, etat: ok|erreur|inconnu, resultat }]. */
  function etapesDe(tours) {
    const out = [];
    for (const t of tours) {
      const ls = parTour.get(String(t)) || [];
      // Un résultat ne clôt que l'appel déjà ouvert. Un id peut être réutilisé après sa clôture.
      const ouverts = new Map();
      for (const l of ls) {
        if (l.t === 'avant') {
          const e = {tour:l.tour, source:l.source, id:l.id, outil:l.outil, cle:l.cle, effet:!!l.effet,
            resume:l.resume, etat:'inconnu', resultat:''};
          ouverts.set(l.id, ouverts.has(l.id) ? null : e);
          out.push(e);
        } else if (l.t === 'apres') {
          const e = ouverts.get(l.id);
          if (!e) continue;
          e.etat = l.ok ? 'ok' : 'erreur';
          e.resultat = l.resultat || '';
          ouverts.delete(l.id);
        }
      }
    }
    // Associer uniquement une paire non ambiguë du même tour, outil ET arguments.
    const groupes = new Map();
    for (const e of out) {
      if (e.source === 'flux' && !nomJacquard(e.outil)) continue;
      const cle = e.tour + ':' + e.cle.replace(/^mcp__jacquard__/, '');
      if (!groupes.has(cle)) groupes.set(cle, {flux:[],route:[]});
      groupes.get(cle)[e.source]?.push(e);
    }
    for (const {flux,route} of groupes.values()) {
      if (flux.length !== 1 || route.length !== 1) continue;
      const [e] = flux, [r] = route;
      if (r.etat === 'inconnu') continue;
      if (e.etat === 'inconnu') { e.etat = r.etat; e.resultat = r.resultat; }
      if (e.etat === r.etat) r.lie = true;
    }
    return out;
  }

  /**
   * Outil Jacquard à effet déjà tenté dans un tour précédent de la chaîne (tours coupés, du plus ancien au plus récent) ?
   * Rend null (rien : on exécute), { etat: 'ok', resultat, tour } ou { etat: 'inconnu', tour }. Une erreur ne bloque pas.
   */
  function dejaFait({ tours, outil, entree }) {
    if (!ACTIONS_A_EFFET.has(outil) || !tours?.length) return null;
    const cle = cleAppel(outil, entree);
    const l = etapesDe(tours).filter(e => e.source === 'route' && e.cle === cle);
    const ok = l.find(e => e.etat === 'ok');
    if (ok) return { etat: 'ok', resultat: ok.resultat, tour: ok.tour };
    const inc = l.find(e => e.etat === 'inconnu');
    return inc ? { etat: 'inconnu', tour: inc.tour } : null;
  }

  /** Texte de relance pour le moteur, d'après les tours coupés de la chaîne. plan = items du plan du fil (facultatif). */
  // Le flux voit tous les outils (et ceux de Jacquard, rattachés à leur ligne de route) ; sans flux, les lignes de route.
  function resumeReprise(tours, { plan = null } = {}) {
    return texteReprise(etapesDe(tours).filter(x => !x.lie), { plan });
  }

  return { avant, apres, etapesDe, dejaFait, resumeReprise, fichier, fermer: () => { if (fd != null) { closeSync(fd); fd = null; } } };
}

const nomJacquard = o => { const m = /^mcp__jacquard__(.+)$/.exec(String(o || '')); return m ? m[1] : null; };

/**
 * Texte de reprise (pur). etapes = sortie d'etapesDe ; plan = [{ texte, etat }] du plan du fil.
 * Déjà fait (à effet, réussi) : ne pas refaire. Coupé pendant (à effet, sans résultat) : vérifier par une lecture avant de
 * refaire. Lectures : seulement comptées (elles peuvent être refaites). Reste à faire : le plan s'il y en a un.
 */
export function texteReprise(etapes, { plan = null } = {}) {
  const ef = etapes.filter(e => e.effet);
  const faits = ef.filter(e => e.etat === 'ok'), coupes = ef.filter(e => e.etat === 'inconnu'), erreurs = ef.filter(e => e.etat === 'erreur');
  const lectures = etapes.filter(e => !e.effet);
  const ligne = e => `- ${e.outil.replace(/^mcp__jacquard__/, '')} : ${e.resume}${e.resultat ? ` → ${court(e.resultat, 140)}` : ''}`;
  const p = ['(Jacquard a été interrompu pendant ton travail — gel, redémarrage ou panne. Reprise exacte, d’après le journal d’étapes :'];
  if (faits.length) {
    p.push(`Déjà fait, NE LE REFAIS PAS (${faits.length}) :`);
    p.push(...faits.slice(-MAX_LIGNES_FAIT).map(ligne));
    if (faits.length > MAX_LIGNES_FAIT) p.push(`- … et ${faits.length - MAX_LIGNES_FAIT} plus anciens.`);
  } else p.push('Déjà fait : aucune action à effet terminée.');
  if (coupes.length) { p.push('Coupé pendant ces actions (résultat inconnu) : vérifie d’abord par une lecture si elles ont eu lieu, ne les relance pas automatiquement, signale toute incertitude :'); p.push(...coupes.map(ligne)); }
  if (erreurs.length) { p.push('Tentées mais en erreur :'); p.push(...erreurs.slice(-8).map(ligne)); }
  if (lectures.length) p.push(`Lectures déjà faites : ${lectures.length} (tu peux les refaire si besoin).`);
  const reste = (plan || []).filter(i => i.etat !== 'fait');
  if (reste.length) { p.push('Reste à faire (plan du fil) :'); p.push(...reste.map(i => `- ${i.texte}${i.etat === 'en_cours' ? ' (en cours)' : ''}`)); }
  else p.push('Reste à faire : la demande juste au-dessus, moins ce qui est déjà fait.');
  return `${p.join('\n')})`;
}
