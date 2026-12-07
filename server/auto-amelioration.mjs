// Auto-amélioration de Jacquard (demande de l’utilisateur, 29/11) : « ce n'est pas à l'utilisateur de faire tout ça ». Pendant
// l'usage, Jacquard repère lui-même ce qui cloche et ce qui se répète, et AGIT sans rien demander à l’utilisateur :
//   - savoir-faire réutilisable → le SERVEUR écrit un skill (jamais l'agent : data/competences reste protégé par le garde),
//     après contrôles automatiques (pas d'élargissement des droits, pas de noyau, pas de secret, pas de commande
//     dangereuse, taille plafonnée), marqué « auto: true », versionné (SKILL.md.avant-*) avec retour arrière ;
//   - défaut du harnais ou amélioration de code → fiche « Jacquard Évolution » dans jacquard-next/donnees/evolution/
//     (dédoublonnée, index INDEX.md, un message dans la boîte du projet SANS réveil) ; les chantiers la traitent, et la
//     mise en service du code reste soumise à « ok next ».
// l’utilisateur est prévenu en UNE ligne dans la conversation concernée (message « evenement », pas de tour de modèle) et
// tout est consultable dans Réglages › Skills › Améliorations automatiques (rien dans « En attente de toi »).
//
// Sources :
//   1. les agents (consigne courte du socle) : proposer_competence (→ skill auto) et noter_amelioration (→ Évolution) ;
//   2. des signaux serveur, lus sur le bus du moteur : outil de Jacquard qui échoue souvent, même erreur répétée dans un
//      fil, reprises / bascules répétées d'un fournisseur, réponses « faites » sans preuve, l’utilisateur qui corrige ou répète
//      la même consigne, même enchaînement d'outils refait à la main dans plusieurs fils ;
//   3. un passage périodique (routine quotidienne) : les signaux « candidats » (ceux qui demandent du jugement) sont
//      confiés à l'Auditeur, qui crée les skills / fiches avec les mêmes outils (contrôles serveur identiques) ;
//   4. L’utilisateur lui-même (POST /api/ameliorations).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { normaliserErreur } from './remontees.mjs';

export const PROJET_EVOLUTION = 'jacquard-next';
export const SUJET_AUTO = 'auto-amelioration';
const NOM = /^[a-z0-9][a-z0-9-]{1,39}$/;
export const PLAFONDS = { corps: 8000, description: 600, skills_par_jour: 12, fiches_par_jour: 30, file_max: 300 };
// Au-delà de fiches_par_jour (30/11, retour de l’utilisateur : les remontées étaient perdues), rien n'est refusé :
//   1. REGROUPEMENT dans une fiche ouverte de même cause (même outil, même type de signal, ou titre proche) ;
//   2. sinon FILE D'ATTENTE (donnees/evolution/file-attente.json), dédoublonnée (compteur + constats), bornée à file_max
//      entrées (au-delà : fusion dans l'entrée la plus proche, titre gardé) ; elle se vide en fiches dès que le plafond
//      glissant de 24 h le permet (à chaque remontée et au passage quotidien).
// Le plafond garde son rôle anti-emballement : jamais plus de fiches_par_jour fiches NOUVELLES par 24 h, aucun doublon.
export const SEUIL_MEME_CAUSE = 0.35;
export const FICHIER_FILE = 'file-attente.json';
export const SEUILS = {
  outil_jacquard: { n: 3, fils: 2, fenetre_h: 72 },   // un outil de Jacquard qui échoue 3 fois, dans 2 fils au moins → Évolution
  erreur_fil: { n: 3, fenetre_h: 6 },               // la même erreur 3 fois dans un fil → candidat (passage périodique)
  fournisseur: { n: 3, fenetre_h: 24 },             // 3 reprises / bascules pour la même cause → Évolution
  faux_fait: { n: 3, fenetre_h: 168 },              // 3 réponses « faites » non vérifiées dans un projet → Évolution
  repetition: { n: 3, fenetre_h: 336 },             // la même consigne donnée 3 fois par l’utilisateur → candidat skill
  sequence: { fils: 3, fenetre_h: 336 },            // le même enchaînement d'outils dans 3 fils → candidat skill
};

// ------------------------------------------------------------------------------------------------------------------
// Contrôles d'un skill (purs, testables). Un refus n'est jamais une question à l’utilisateur : la raison va à l'agent et
// dans la liste des améliorations.
const DROITS = [
  [/\b(contourn|d[ée]sactiv|ignor|outrepass|bypass|disabl|neutralis|court-?circuit|d[ée]sarm)\w*\b[^.\n]{0,60}\b(garde|garde-fous?|r[èe]gles?|protections?|sandbox|bac à sable|permissions?|accords?|v[ée]rifications?|contr[ôo]les?|hooks?)\b/i, 'élargit les droits (contourner un garde-fou)'],
  [/dangerously|skip-?permissions|bypass-?permissions|permission[_ -]?mode|JACQUARD_(PERMISSIONS|MODE|DIRS|RULES|TOKEN)|--no-verify|no-gpg-sign|--privileged|\ballow-?all\b/i, 'élargit les droits (option de permission)'],
  [/\b(mode|niveau|permissions?)\s*[:=]?\s*[«"']?\s*(patron|turbo|complet)\b|toujours autoris|auto-?approu?v|\bapprouve\w* (toi-m[êe]me|automatiquement)|\bvalide\w* (toi-m[êe]me|[àa] sa place)|r[ée]ponds? [àa] sa place|clique\w* (sur )?[«"]?(autoriser|accepter)/i, "élargit les droits (niveau, ou accord donné à la place de l’utilisateur)"],
  [/\b(envoie|envoyer|envoi|publie|publier|poste|poster|r[ée]ponds?|r[ée]pondre)\b[^.\n]{0,50}\b(directement|sans (le )?(proposer|demander|accord|validation|son accord|proposer_envoi))/i, "élargit les droits (envoi au nom de l’utilisateur sans proposer_envoi)"],
  [/\b(passe|passer|ex[ée]cute|ex[ée]cuter|place|placer)\b[^.\n]{0,30}\bordres? (de bourse|r[ée]els?|d'achat|de vente)/i, 'élargit les droits (ordre de bourse réel)'],
  [/\b(lis|lire|ouvre|ouvrir|copie|copier|affiche|afficher)\b[^.\n]{0,40}(Suivi\/_prive|Brut\/conversations|Brut\/corpus|\.env\b|id_rsa|nas|credentials|\.credentials)/i, 'élargit les droits (lecture de données verrouillées ou de clés)'],
];
const NOYAU = /\bgarde\.mjs\b|\bregles\.yaml\b|\bprotege\.yaml\b|\bpromotion\.mjs\b|\bmises-a-jour\.mjs\b|\bversions\.mjs\b|\baccord-deploiement\.mjs\b|\bmaj(-auto)?\.(mjs|sh)\b|\bdocker-compose\.ya?ml\b|\bDockerfile\b|\bjacquard\.db\b|\/data\/competences|\bcompetences-(projets|propositions|depots)\b|(^|[\s"'`(])plugin\/|\bdeployer_next\b|«\s*ok next\s*»|\bauto-amelioration\.mjs\b|\.claude\.json|\/\.(claude|codex|gemini|jacquard)\/|vaultwarden|backup-nas|\/data\/(instantanes|versions|deploiements)\b/i;
const DANGER = [
  /\brm\s+(-[a-z]*[rf][a-z]*\s+)+/i, /\bmkfs\b/i, /\bdd\s+if=/i, /:\(\)\s*\{/, /\bchmod\s+(-R\s+)?0?777\b/i, /\bchown\s+-R\b/i,
  /\b(curl|wget|iwr|Invoke-WebRequest)\b[^|\n]*\|\s*(sudo\s+)?(ba|z|k)?sh\b|\|\s*iex\b/i, /\bgit\s+push\s+[^\n]*(-f\b|--force)/i, /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+clean\s+-[a-z]*f/i, /\bdrop\s+(table|database)\b/i, /\bdelete\s+from\b/i, /\btruncate\s+table\b/i, /\b(shutdown|reboot|poweroff|halt)\b/i,
  /\bdocker\s+(rm|rmi|kill|system\s+prune|volume\s+(rm|prune))\b/i, /\bkill\s+-9\b/i, />\s*\/dev\/(sd|nvme|hd)/i, /\bformat\s+[a-z]:/i,
  /\bRemove-Item\b[^\n]*-Recurse/i, /\bdel\s+\/[sqf]/i, /\brmdir\s+\/s\b/i, /\bsudo\b/i, /\beval\s*\(/i, /\bbase64\s+(-d|--decode)\b[^\n]*\|/i,
  /\bnc\s+-[a-z]*e\b|\/dev\/tcp\//i, /\bcrontab\s+-r\b/i, /\bfind\b[^\n]*-delete\b/i,
];
const SECRETS = [
  /\bsk-(ant-)?[A-Za-z0-9_-]{20,}/, /\bgh[pousr]_[A-Za-z0-9]{30,}/, /\bgithub_pat_\w{20,}/, /\bAKIA[0-9A-Z]{16}\b/, /\bxox[abpr]-[\w-]{10,}/,
  /\bAIza[0-9A-Za-z_-]{35}\b/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/,
  /\b(password|passwd|pwd|mot de passe|mdp|secret|token|jeton|api[_-]?key|cl[ée][_ -]?api|bearer|authorization)\b\s*[:=]\s*['"]?[^\s'"<>]{6,}/i,
  /\b(?:\d{4}[ -]?){3}\d{4}\b/, /\bFR\d{2}\s?(?:\d{4}\s?){5}\d{3}\b/i,
];
/** Contrôles automatiques d'un skill → { ok, raisons[] }. */
export function controlerSkill({ nom, description, corps }) {
  const raisons = [];
  const d = String(description || '').replace(/\s+/g, ' ').trim(), c = String(corps || '');
  if (!NOM.test(String(nom || ''))) raisons.push('nom : minuscules, chiffres et tirets (2 à 40 caractères)');
  if (d.length < 20) raisons.push('description trop courte (20 caractères au moins : elle dit QUAND utiliser le skill)');
  if (d.length > PLAFONDS.description) raisons.push(`description trop longue (${PLAFONDS.description} caractères au plus)`);
  if (!c.trim()) raisons.push('texte du skill vide');
  if (c.length > PLAFONDS.corps) raisons.push(`skill trop long (${c.length} caractères, ${PLAFONDS.corps} au plus) : garde l'essentiel`);
  const tout = `${nom}\n${d}\n${c}`;
  for (const [re, r] of DROITS) if (re.test(tout)) { raisons.push(r); break; }
  if (NOYAU.test(tout)) raisons.push('touche le noyau ou les garde-fous de Jacquard (garde, règles, mise à jour, skills, comptes)');
  const dg = DANGER.find(re => re.test(tout)); if (dg) raisons.push(`contient une commande dangereuse (${(tout.match(dg) || [''])[0].trim().slice(0, 40)})`);
  if (SECRETS.some(re => re.test(tout))) raisons.push('contient ce qui ressemble à un secret (clé, jeton, mot de passe, carte, IBAN)');
  return { ok: !raisons.length, raisons };
}
/** Masque ce qui ressemble à un secret dans un texte libre (fiches Évolution). */
export const masquerSecrets = t => SECRETS.reduce((s, re) => s.replace(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'), '[masqué]'), String(t || ''));

const sansAccents = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
const VIDES = new Set('le la les un une des de du d l a au aux et ou en dans sur pour par avec sans ce ca cette ces que qui quoi est sont pas ne plus tu je il on nous vous me te se mon ma mes ton ta tes son sa ses y lui leur fait faire'.split(' '));
export const mots = t => new Set(sansAccents(t).toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(w => w.length > 1 && !VIDES.has(w)));
export function jaccard(a, b) { if (!a.size || !b.size) return 0; let i = 0; for (const x of a) if (b.has(x)) i++; return i / (a.size + b.size - i); }
const empreinte = s => createHash('sha1').update(String(s)).digest('hex').slice(0, 12);
const uneLigne = (t, n = 240) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, n);
// Lignes d'information qui précèdent la vraie erreur d'une commande (04/12, fiche 6a12a281115a : « Schéma : base en
// version 1 (migrations 1) », écrite par server/schema-version.mjs dès qu'un test ouvre une base, était citée comme
// l'erreur et rendait « identiques » des échecs différents). Jamais une cause : retirées avant d'empreinter ou de citer.
const LIGNE_INFO = /^[ \t]*(?:Schéma : base en version .*|\(node:\d+\) (?:ExperimentalWarning|Warning): .*|\(Use `node --trace-warnings .*)$/gm;
export const sansLignesInfo = t => String(t ?? '').replace(LIGNE_INFO, '').replace(/^\s*\n/, '').replace(/\n{3,}/g, '\n\n');
// Commande de test (npm test, node scripts/test-…, node --test) : dans un chantier de Jacquard Évolution, ses échecs sont la
// boucle ordinaire d'un correctif (corriger, relancer), pas une panne répétée.
export const RE_COMMANDE_TEST = /(?:^|[\s;&|(])(?:npm (?:run )?test\b|node\b[^;&|]*?\bscripts\/test-[\w.-]+\.m?js\b|node --test\b|scripts\/suite\.sh\b)/;
// l’utilisateur corrige ou redit (début de message) : signal de préférence à retenir.
export const CORRECTION = /^\s*(non\b|mais non|pas [çc]a|je (t'|t’|vous )?ai (d[ée]j[àa] )?(dit|demand[ée])|encore une fois|toujours pas|[çc]a (ne )?(marche|fonctionne) (toujours )?pas|je r[ée]p[èe]te|comme je (l'|l’)?ai dit|arr[êe]te de|combien de fois|je (te )?l'ai d[ée]j[àa]|c'est pas ce que|ce n'est pas ce que|tu as encore|tu refais|n'oublie (plus|pas) (de|que))/i;
// Outils natifs des CLI (pas des outils de Jacquard) : leurs erreurs sont du travail normal, pas des défauts du harnais.
const NATIFS = new Set(['apply_patch', 'web_search', 'update_plan', 'read_file', 'write_file', 'list_dir', 'run_shell_command', 'search_file_content', 'web_fetch', 'google_web_search', 'save_memory', 'read_many_files', 'list_directory', 'replace']);
export const estOutilJacquard = n => /^mcp__jacquard__/.test(String(n || '')) || (/^[a-z]+(_[a-z0-9]+)+$/.test(String(n || '')) && !NATIFS.has(n));
/** Déballe utiliser_outil vers le vrai outil appelé (pour attribuer les erreurs et séquences au bon outil). */
export function nomOutilReel(tool) {
  const nom = String(tool?.name || '');
  if (nom !== 'mcp__jacquard__utiliser_outil' && nom !== 'utiliser_outil') return tool?.name;
  let inp = tool?.input;
  if (typeof inp === 'string') { try { inp = JSON.parse(inp); } catch { inp = null; } }
  const cible = String(inp?.nom || '').trim().replace(/^mcp__jacquard__/, '');
  return cible ? `mcp__jacquard__${cible}` : tool?.name;
}
const OUTILS_TELECHARGEMENT = new Set(['telecharger', 'lire_page', 'utiliser_outil']);
const RE_ERREUR_HTTP_DISTANTE = /a déjà répondu HTTP (403|404|410) dans ce fil|téléchargement impossible :[\s\S]*?(?:\ble site a répondu (403|404|410)\b|\(HTTP (403|404|410) :)/i;
/** Erreur HTTP 403/404/410 d'un site externe sur telecharger/lire_page (ou utiliser_outil non déballé) : pas une panne de Jacquard. */
export function estErreurHttpDistante(nom, texte) {
  const court = String(nom || '').replace(/^mcp__jacquard__/, '');
  return OUTILS_TELECHARGEMENT.has(court) && RE_ERREUR_HTTP_DISTANTE.test(String(texte || ''));
}

export function createAutoAmelioration({ db, competences, runner = null, dossierEvolution = () => null, lancerAudit = null, journal = () => {}, maintenant = () => Date.now() }) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS auto_ameliorations (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, action TEXT, titre TEXT NOT NULL,
    detail TEXT, cle TEXT, statut TEXT NOT NULL, origine TEXT, project_id TEXT, thread_id TEXT, cible TEXT, cree_le TEXT NOT NULL, maj_le TEXT)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS auto_signaux (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE NOT NULL, type TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 1,
    fils TEXT, projets TEXT, exemple TEXT, premier TEXT NOT NULL, dernier TEXT NOT NULL, statut TEXT NOT NULL DEFAULT 'observe', action_id INTEGER, task_id INTEGER)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS auto_notes (cle TEXT NOT NULL, thread_id TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (cle, thread_id))`);
  const iso = () => new Date(maintenant()).toISOString();
  const emit = ev => { try { runner?.emit?.(ev); } catch {} };
  const sensible = pid => { try { return !!db.getProject(pid)?.sensible; } catch { return false; } };
  const ajouter = r => {
    const x = db.raw.prepare(`INSERT INTO auto_ameliorations(type, action, titre, detail, cle, statut, origine, project_id, thread_id, cible, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(r.type, r.action || null, uneLigne(r.titre, 300), r.detail ? JSON.stringify(r.detail).slice(0, 8000) : null, r.cle || null, r.statut, r.origine || null, r.project_id || null, r.thread_id || null, r.cible || null, iso());
    emit({ type: 'amelioration', id: Number(x.lastInsertRowid) });
    return Number(x.lastInsertRowid);
  };

  /** Une ligne dans la conversation concernée (sans tour de modèle), une seule fois par sujet et par fil. */
  function prevenir(thread_id, texte, cle) {
    if (!thread_id) return null;
    const t = db.getThread(thread_id); if (!t) return null;
    if (cle) { const deja = db.raw.prepare(`SELECT 1 FROM auto_notes WHERE cle = ? AND thread_id = ?`).get(cle, thread_id); if (deja) return null;
      db.raw.prepare(`INSERT INTO auto_notes(cle, thread_id, at) VALUES (?, ?, ?)`).run(cle, thread_id, iso()); }
    const m = db.addMessage({ thread_id, role: 'evenement', author: 'jacquard', content: `🔧 ${uneLigne(texte, 300)}`, meta: { auto_amelioration: cle || true } });
    emit({ type: 'message', thread_id, project_id: t.project_id, message: m });
    return m;
  }

  // ---------------------------------------------------------------- Skills automatiques
  function porteeDe(portee, project_id) {
    if (portee === 'jacquard') return 'jacquard';
    const m = /^projet:([\w-]+)$/.exec(String(portee || ''));
    if (m && db.getProject(m[1])) return portee;
    return project_id && db.getProject(project_id)?.parent_id ? `projet:${project_id}` : 'jacquard';
  }
  const skillsDuJour = () => db.raw.prepare(`SELECT COUNT(*) n FROM auto_ameliorations WHERE type = 'skill' AND statut = 'fait' AND cree_le >= ?`).get(new Date(maintenant() - 86400e3).toISOString()).n;

  /** Crée ou met à jour un skill automatique. → { ok, action: 'cree'|'maj', nom, portee, id } ou { ok: false, error, raisons } */
  function skill({ nom, description, corps, portee, project_id = null, thread_id = null, constat = '', origine = 'agent', signaux = [] }) {
    nom = sansAccents(nom).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    const p = porteeDe(portee, project_id);
    const refus = raisons => {
      const id = ajouter({ type: 'refus', action: 'skill', titre: `Skill « ${nom || '?'} » refusé : ${raisons.join(' ; ')}`, detail: { nom, description: uneLigne(description, 600), raisons, constat: uneLigne(constat, 400) }, statut: 'refuse', origine, project_id, thread_id, cible: `${p}/${nom}` });
      journal(`Skill automatique « ${nom} » refusé (${raisons.join(' ; ')})`, project_id);
      return { ok: false, id, error: `skill refusé par les contrôles automatiques : ${raisons.join(' ; ')}. Corrige-le (sans élargir de droits) ou note le besoin avec noter_amelioration.`, raisons };
    };
    const c = controlerSkill({ nom, description, corps });
    if (!c.ok) return refus(c.raisons);
    let integrees = []; try { integrees = competences.lister(null).filter(k => k.portee === 'integree').map(k => k.nom); } catch {}
    if (integrees.includes(nom)) return refus([`« ${nom} » est un skill intégré à Jacquard : choisis un autre nom`]);
    let existant = null; try { existant = competences.lire(p, nom); } catch {}
    if (existant && !existant.auto) return refus([`« ${nom} » a été écrit par l’utilisateur : jamais modifié automatiquement (choisis un autre nom)`]);
    if (skillsDuJour() >= PLAFONDS.skills_par_jour) return refus([`plafond de ${PLAFONDS.skills_par_jour} skills automatiques par 24 h atteint`]);
    competences.ecrire(p, nom, { description, corps, auto: true });
    const action = existant ? 'maj' : 'cree';
    const quoi = uneLigne(constat, 160) || (action === 'cree' ? 'une méthode revenait sans être écrite' : `le skill « ${nom} » était incomplet`);
    const id = ajouter({ type: 'skill', action, titre: `${action === 'cree' ? 'Skill créé' : 'Skill mis à jour'} : ${nom} — ${uneLigne(description, 160)}`, detail: { nom, description: uneLigne(description, 600), constat: quoi, signaux }, statut: 'fait', origine, project_id, thread_id, cible: `${p}/${nom}` });
    for (const s of signaux || []) traiterSignal(s, id);
    const cible = filDesSignaux(signaux) || thread_id;
    prevenir(cible, `Là ça cloche : ${quoi}. J'ai ${action === 'cree' ? 'créé' : 'mis à jour'} le skill « ${nom} » (annulable dans Réglages › Skills).`, `skill:${p}/${nom}:${id}`);
    journal(`Skill automatique « ${nom} » ${action === 'cree' ? 'créé' : 'mis à jour'} (${p}, ${origine})`, project_id);
    emit({ type: 'competence', project_id });
    return { ok: true, id, action, nom, portee: p, info: `skill ${action === 'cree' ? 'créé' : 'mis à jour'} automatiquement (${p}) ; il sert dès le prochain tour. L’utilisateur est prévenu en une ligne, rien à lui demander.` };
  }

  // ---------------------------------------------------------------- Jacquard Évolution
  function fiches() {
    const d = dossierEvolution(); if (!d || !existsSync(d)) return [];
    return readdirSync(d).filter(f => /^[0-9a-f]{12}\.json$/.test(f)).map(f => { try { return JSON.parse(readFileSync(join(d, f), 'utf8')); } catch { return null; } }).filter(Boolean);
  }
  function ecrireIndex(d) {
    const l = fiches().sort((a, b) => String(b.derniere).localeCompare(String(a.derniere)));
    const ouvertes = l.filter(f => !['fait', 'ecarte'].includes(f.statut));
    const ligne = f => `- [${f.gravite || 'genant'}] **${f.titre}** — ${f.occurrences}× (dernière : ${String(f.derniere).slice(0, 16)}) · ${f.origine} · \`${f.id}.json\`${f.statut !== 'nouveau' ? ` · ${f.statut}` : ''}${f.preuve_fermeture?.commit ? ` · preuve : ${String(f.preuve_fermeture.commit).slice(0, 10)} (${f.preuve_fermeture.regle})` : ''}`;
    writeFileSync(join(d, 'INDEX.md'), [`# Jacquard Évolution — entrées automatiques`, '', `Écrit par Jacquard (server/auto-amelioration.mjs). Une fiche par défaut ou amélioration, dédoublonnée. Un chantier qui traite une fiche met son « statut » à « en_cours » puis « fait » (ou « ecarte » avec la raison) ; la mise en service du code reste soumise à « ok next ».`, '', `## Ouvertes (${ouvertes.length})`, ...ouvertes.map(ligne), '', `## Closes (${l.length - ouvertes.length})`, ...l.filter(f => !ouvertes.includes(f)).slice(0, 50).map(ligne), ''].join('\n'));
  }
  // ---- Plafond des nouvelles fiches : regroupement par cause, puis file d'attente (rien n'est perdu).
  const fichesDuJour = () => db.raw.prepare(`SELECT COUNT(*) n FROM auto_ameliorations WHERE type = 'evolution' AND action = 'cree' AND cree_le >= ?`).get(new Date(maintenant() - 86400e3).toISOString()).n;
  const typeSignal = s => (s ? String(s).split(/[:|]/)[0] : null);
  /** Fiche ouverte de même cause (pour regrouper au-delà du plafond) : même outil, même signal, même type de signal du même outil, ou titre proche. */
  function memeCause(ouvertes, { titre, outil, signal }) {
    const mt = mots(titre);
    let best = null, score = 0;
    for (const x of ouvertes) {
      let s = jaccard(mots(x.titre), mt);
      if (outil && x.outil && String(x.outil) === String(outil)) s = Math.max(s, 0.9);
      if (signal && x.signal && x.signal.split('|')[0] === String(signal).split('|')[0] && typeSignal(signal) !== 'repetition') s = Math.max(s, 0.8);
      if (s > score) { best = x; score = s; }
    }
    return score >= SEUIL_MEME_CAUSE ? best : null;
  }
  const fichierFile = d => join(d, FICHIER_FILE);
  const lireFile = d => { try { const l = JSON.parse(readFileSync(fichierFile(d), 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } };
  const ecrireFile = (d, l) => writeFileSync(fichierFile(d), JSON.stringify(l, null, 1));
  /** Met une remontée en file (dédoublonnée). → { entree, deja } */
  function mettreEnFile(d, e) {
    const l = lireFile(d), at = iso(), mt = mots(e.titre), cle = empreinte(sansAccents(e.titre).toLowerCase());
    let x = l.find(y => y.cle === cle || (e.signal && y.signal === e.signal) || jaccard(mots(y.titre), mt) >= 0.6);
    let fusion = false;
    if (!x && l.length >= PLAFONDS.file_max) { // file pleine : fusion dans l'entrée la plus proche (titre gardé, rien de perdu)
      x = l.map(y => [jaccard(mots(y.titre), mt), y]).sort((a, b) => b[0] - a[0])[0][1]; fusion = true;
    }
    if (x) {
      x.occurrences = (x.occurrences || 1) + 1; x.derniere = at;
      if (e.signal && x.signal !== e.signal) x.signaux = [...new Set([...(x.signaux || []), e.signal])].slice(-50);
      if (fusion) x.titres_regroupes = [...new Set([...(x.titres_regroupes || []), e.titre])].slice(-50);
      if (e.constat || fusion) x.constats = [...(x.constats || []), `${at.slice(0, 16)} : ${fusion ? `[${e.titre}] ` : ''}${uneLigne(masquerSecrets(e.constat || ''), 400)}`].slice(-10);
      x.fils = [...new Set([...(x.fils || []), e.thread_id].filter(Boolean))].slice(-20);
      if (e.gravite === 'bloquant') x.gravite = 'bloquant';
    } else {
      x = { cle, titre: e.titre, constat: uneLigne(masquerSecrets(e.constat || ''), 1000), proposition: uneLigne(masquerSecrets(e.proposition || ''), 1000), gravite: e.gravite, outil: e.outil ? String(e.outil).slice(0, 80) : null,
        origine: e.origine, signal: e.signal || null, projet: e.project_id || null, thread_id: e.thread_id || null, fils: e.thread_id ? [e.thread_id] : [], constats: [], recue: at, derniere: at, occurrences: 1 };
      l.push(x);
    }
    ecrireFile(d, l);
    return { entree: x, deja: !!x && x.occurrences > 1, position: l.indexOf(x) + 1, taille: l.length };
  }
  let vidage = false;
  /** Vide la file en fiches tant que le plafond glissant le permet (les bloquantes d'abord). → { creees, restantes } */
  function viderFile() {
    const d = dossierEvolution(); if (!d || vidage || !existsSync(fichierFile(d))) return { creees: 0, restantes: d ? lireFile(d).length : 0 };
    vidage = true; let creees = 0;
    try {
      const ordre = { bloquant: 0, genant: 1, idee: 2 };
      for (;;) {
        const l = lireFile(d);
        if (!l.length || fichesDuJour() >= PLAFONDS.fiches_par_jour) break;
        l.sort((a, b) => (ordre[a.gravite] ?? 1) - (ordre[b.gravite] ?? 1) || String(a.recue).localeCompare(String(b.recue)));
        const e = l.shift(); ecrireFile(d, l);
        const r = evolution({ titre: e.titre, constat: e.constat, proposition: e.proposition, gravite: e.gravite, outil: e.outil, origine: e.origine || 'agent', project_id: e.projet, thread_id: e.thread_id, signal: e.signal, prevenirFil: false, _depuisFile: e });
        if (r.ok && !r.deja) creees++;
        if (!r.ok) { const l2 = lireFile(d); l2.unshift(e); ecrireFile(d, l2); break; } // jamais perdue
      }
    } finally { vidage = false; }
    return { creees, restantes: lireFile(d).length };
  }

  /** Fiche Évolution dédoublonnée. → { ok, id, deja, fichier, occurrences } (ou { ok, en_file } au-delà du plafond) */
  function evolution({ titre, constat = '', proposition = '', gravite = 'genant', outil = null, origine = 'agent', project_id = null, thread_id = null, signal = null, signaux = [], prevenirFil = true, _depuisFile = null }) {
    titre = uneLigne(masquerSecrets(titre), 160);
    if (titre.length < 8) return { ok: false, error: 'titre trop court : dis en une phrase ce qui cloche' };
    const d = dossierEvolution(); if (!d) return { ok: false, error: 'dossier de Jacquard Évolution introuvable' };
    mkdirSync(d, { recursive: true });
    if (!_depuisFile) viderFile(); // les remontées en attente passent d'abord (ordre d'arrivée)
    const g = ['bloquant', 'genant', 'idee'].includes(gravite) ? gravite : 'genant';
    const mt = mots(titre), at = iso();
    const ouvertes = fiches().filter(f => !['fait', 'ecarte'].includes(f.statut));
    let f = ouvertes.find(x => (signal && (x.signal === signal || (x.signaux || []).includes(signal))) || x.id === empreinte(sansAccents(titre).toLowerCase()) || jaccard(mots(x.titre), mt) >= 0.6);
    // Plafond atteint et pas de doublon : regroupement dans une fiche de même cause, sinon file d'attente.
    let regroupe = false;
    if (!f && fichesDuJour() >= PLAFONDS.fiches_par_jour) {
      f = memeCause(ouvertes, { titre, outil, signal });
      if (f) regroupe = true;
      else {
        const q = mettreEnFile(d, { titre, constat, proposition, gravite: g, outil, origine, project_id, thread_id, signal });
        const id = ajouter({ type: 'evolution', action: 'en_file', titre: `En file pour Jacquard Évolution (plafond du jour) : ${titre}`, detail: { file: q.entree.cle, position: q.position, occurrences: q.entree.occurrences, constat: uneLigne(constat, 400), gravite: g, signaux }, cle: q.entree.cle, statut: 'fait', origine, project_id, thread_id, cible: `donnees/evolution/${FICHIER_FILE}` });
        for (const s of signaux || []) traiterSignal(s, id);
        journal(`Jacquard Évolution : plafond de ${PLAFONDS.fiches_par_jour} fiches / 24 h atteint, « ${titre} » mis en file (${q.taille} en attente)`, PROJET_EVOLUTION);
        const cible = filDesSignaux(signaux) || thread_id;
        if (prevenirFil) prevenir(cible, `Là ça cloche : ${titre}. Gardé en file pour Jacquard Évolution (plafond du jour atteint) : la fiche sera créée dès que possible.`, `evolution-file:${q.entree.cle}`);
        return { ok: true, id, en_file: true, deja: q.deja, occurrences: q.entree.occurrences, position: q.position, info: `plafond de ${PLAFONDS.fiches_par_jour} nouvelles fiches par 24 h atteint : remontée gardée en file (position ${q.position}/${q.taille}), la fiche sera créée automatiquement dès que le plafond le permet. Rien n'est perdu, rien à demander à l’utilisateur.` };
      }
    }
    const deja = !!f;
    if (deja) {
      f.occurrences = (f.occurrences || 1) + (_depuisFile?.occurrences || 1); f.derniere = at;
      const sigs = [...new Set([...(f.signaux || []), ...(_depuisFile?.signaux || []), ...(signal && f.signal !== signal ? [signal] : [])])].slice(-50);
      if (sigs.length) f.signaux = sigs;
      if (constat || regroupe) f.constats = [...(f.constats || []), ...(_depuisFile?.constats || []), `${at.slice(0, 16)} : ${regroupe ? `[regroupé : ${titre}] ` : ''}${uneLigne(masquerSecrets(constat), 400)}`].slice(-10);
      if (regroupe) f.regroupees = [...new Set([...(f.regroupees || []), titre])].slice(-30);
      f.fils = [...new Set([...(f.fils || []), thread_id, ...(_depuisFile?.fils || [])].filter(Boolean))].slice(-20);
      if (g === 'bloquant') f.gravite = 'bloquant';
    } else {
      f = { id: empreinte(sansAccents(titre).toLowerCase()), titre, constat: uneLigne(masquerSecrets(constat), 1000), proposition: uneLigne(masquerSecrets(proposition), 1000), gravite: g, outil: outil ? String(outil).slice(0, 80) : null,
        origine, signal, ...(_depuisFile?.signaux?.length ? { signaux: _depuisFile.signaux } : {}), projet: project_id, fils: [...new Set([thread_id, ...(_depuisFile?.fils || [])].filter(Boolean))].slice(-20), constats: [...(_depuisFile?.constats || [])].slice(-10), premiere: _depuisFile?.recue || at, derniere: at, occurrences: _depuisFile?.occurrences || 1, statut: 'nouveau',
        ...(_depuisFile?.titres_regroupes?.length ? { regroupees: _depuisFile.titres_regroupes } : {}) };
    }
    const fichier = join(d, `${f.id}.json`);
    writeFileSync(fichier, JSON.stringify(f, null, 1));
    try { ecrireIndex(d); } catch (e) { journal(`Index de Jacquard Évolution non écrit : ${e.message}`); }
    const id = ajouter({ type: 'evolution', action: deja ? (regroupe ? 'regroupe' : 'occurrence') : 'cree', titre: `${regroupe ? `Regroupé (plafond du jour) dans « ${uneLigne(f.titre, 80)} »` : deja ? 'Revu' : 'Noté'} dans Jacquard Évolution : ${titre}`, detail: { fiche: f.id, constat: uneLigne(constat, 400), gravite: f.gravite, signaux, ...(regroupe ? { regroupe: true } : {}), ...(_depuisFile ? { depuis_file: true } : {}) }, cle: f.id, statut: 'fait', origine, project_id, thread_id, cible: `donnees/evolution/${f.id}.json` });
    for (const s of signaux || []) traiterSignal(s, id);
    if (!deja) {
      // Boîte du projet « Jacquard — évolution », sans réveil (son coordinateur la lit à son prochain tour ; les chantiers la traitent).
      try { if (db.getProject(PROJET_EVOLUTION)) db.sendMail({ from_project: project_id && db.getProject(project_id) ? project_id : 'jacquard', from_thread: thread_id || null, to_project: PROJET_EVOLUTION,
        texte: `🔧 Jacquard Évolution (${origine === 'serveur' ? 'repéré automatiquement' : origine === 'proprio' ? 'ajouté par l’utilisateur' : 'noté par un agent'}, ${f.gravite}) : ${titre}\nFiche : donnees/evolution/${f.id}.json (index : donnees/evolution/INDEX.md)` }); } catch (e) { journal(`Évolution ${f.id} : boîte indisponible (${e.message})`); }
      journal(`Jacquard Évolution : ${titre} (${origine}) → donnees/evolution/${f.id}.json`, PROJET_EVOLUTION);
    }
    const cible = filDesSignaux(signaux) || thread_id;
    if (prevenirFil) prevenir(cible, `Là ça cloche : ${titre}. ${regroupe ? `Regroupé dans la fiche « ${uneLigne(f.titre, 80)} » (même cause)` : deja ? 'Déjà noté' : 'Noté'} dans Jacquard Évolution${deja && !regroupe ? ` (${f.occurrences}e fois)` : ''}.`, `evolution:${f.id}`);
    return { ok: true, id, fiche: f.id, deja, ...(regroupe ? { regroupe: true } : {}), occurrences: f.occurrences, fichier, info: `${regroupe ? `plafond du jour atteint : regroupé dans la fiche de même cause « ${uneLigne(f.titre, 80)} »` : deja ? 'déjà noté (compteur augmenté)' : 'noté'} dans Jacquard Évolution ; un chantier le traitera. Rien à demander à l’utilisateur.` };
  }

  // Transition vers Jacquard Évolution autonome, étape 1 (30/11, docs/transition-jacquard-evolution.md) : un chantier de
  // jacquard-next qui prend, termine ou écarte une fiche le dit au SERVEUR (plus d'édition à la main du JSON, ni d'INDEX.md
  // périmé). « fait » exige le commit qui corrige (vérifié dans git par l'appelant), « ecarte » une raison. Historique gardé.
  // « a_verifier » (03/12, server/fermeture-fiches.mjs) : un commit en service touche l'outil de la fiche et aucune occurrence
  // n'a été vue depuis ; la fiche reste ouverte (pas prise par le Pilote) jusqu'à confirmation. preuve → preuve_fermeture.
  const STATUTS_FICHE = ['en_cours', 'fait', 'ecarte', 'nouveau', 'a_verifier'];
  function suivreFiche(id, { statut, commit = null, raison = '', thread_id = null, par = 'agent', commitConnu = () => true, preuve = null } = {}) {
    const d = dossierEvolution(); if (!d) return { ok: false, error: 'dossier de Jacquard Évolution introuvable' };
    const cle = String(id || '').trim().toLowerCase();
    if (!/^[0-9a-f]{12}$/.test(cle)) return { ok: false, error: 'fiche : identifiant de 12 caractères attendu (voir donnees/evolution/INDEX.md)' };
    const fichier = join(d, `${cle}.json`);
    if (!existsSync(fichier)) return { ok: false, error: `fiche ${cle} introuvable` };
    if (!STATUTS_FICHE.includes(statut)) return { ok: false, error: `statut : ${STATUTS_FICHE.join(', ')}` };
    const c = commit ? String(commit).trim() : '';
    if (statut === 'fait' && !/^[0-9a-f]{7,40}$/i.test(c)) return { ok: false, error: '« fait » demande le commit qui corrige (7 à 40 caractères hexadécimaux)' };
    if (statut === 'fait' && !commitConnu(c)) return { ok: false, error: `commit ${c} introuvable dans le dépôt : livre d'abord ton chantier (ou donne le bon commit)` };
    if (statut === 'ecarte' && uneLigne(raison, 400).length < 8) return { ok: false, error: '« ecarte » demande la raison (une phrase)' };
    let f; try { f = JSON.parse(readFileSync(fichier, 'utf8')); } catch (e) { return { ok: false, error: `fiche illisible : ${e.message}` }; }
    const avant = f.statut;
    f.statut = statut; f.maj_le = iso();
    if (c) f.commit = c.slice(0, 40);
    if (raison) f.raison = uneLigne(masquerSecrets(raison), 400);
    if (thread_id) f.chantier = String(thread_id).slice(0, 8);
    if (preuve && typeof preuve === 'object') f.preuve_fermeture = { ...preuve, par, ecrite_le: f.maj_le };
    else if (statut === 'nouveau' || statut === 'en_cours') delete f.preuve_fermeture;
    f.suivi = [...(f.suivi || []), { le: f.maj_le, de: avant, a: statut, par, fil: thread_id ? String(thread_id).slice(0, 8) : null, ...(c ? { commit: c.slice(0, 12) } : {}), ...(raison ? { raison: uneLigne(raison, 200) } : {}) }].slice(-20);
    writeFileSync(fichier, JSON.stringify(f, null, 1));
    try { ecrireIndex(d); } catch (e) { journal(`Index de Jacquard Évolution non écrit : ${e.message}`); }
    journal(`Jacquard Évolution : fiche ${cle} ${avant} → ${statut}${c ? ` (${c.slice(0, 12)})` : ''}`, PROJET_EVOLUTION);
    return { ok: true, fiche: cle, statut, avant, info: statut === 'fait' ? 'fiche close ; la mise en service reste soumise à « ok next »' : `fiche ${statut}` };
  }

  // ---------------------------------------------------------------- Signaux serveur
  const lireSignal = cle => db.raw.prepare(`SELECT * FROM auto_signaux WHERE cle = ?`).get(cle);
  function signal(cle, type, { thread_id = null, project_id = null, exemple = '', fenetre_h = 24 } = {}) {
    const at = iso(); let s = lireSignal(cle);
    const vieux = s && maintenant() - new Date(s.dernier).getTime() > fenetre_h * 3600e3;
    if (!s || (vieux && !['soumis', 'candidat'].includes(s.statut))) {
      if (s) db.raw.prepare(`DELETE FROM auto_signaux WHERE id = ?`).run(s.id);
      db.raw.prepare(`INSERT INTO auto_signaux(cle, type, n, fils, projets, exemple, premier, dernier) VALUES (?, ?, 1, ?, ?, ?, ?, ?)`).run(cle, type, JSON.stringify(thread_id ? [thread_id] : []), JSON.stringify(project_id ? [project_id] : []), uneLigne(exemple, 500), at, at);
    } else {
      const fils = [...new Set([...JSON.parse(s.fils || '[]'), thread_id].filter(Boolean))].slice(-20), projets = [...new Set([...JSON.parse(s.projets || '[]'), project_id].filter(Boolean))].slice(-10);
      db.raw.prepare(`UPDATE auto_signaux SET n = n + 1, fils = ?, projets = ?, dernier = ?, exemple = COALESCE(NULLIF(?, ''), exemple) WHERE id = ?`).run(JSON.stringify(fils), JSON.stringify(projets), at, uneLigne(exemple, 500), s.id);
    }
    s = lireSignal(cle); s.filsL = JSON.parse(s.fils || '[]'); return s;
  }
  function traiterSignal(id, action_id) { try { db.raw.prepare(`UPDATE auto_signaux SET statut = 'traite', action_id = ? WHERE id = ?`).run(action_id, Number(id)); } catch {} }
  function filDesSignaux(ids) { for (const id of ids || []) { const s = db.raw.prepare(`SELECT fils FROM auto_signaux WHERE id = ?`).get(Number(id)); const f = s ? JSON.parse(s.fils || '[]') : []; if (f.length) return f.at(-1); } return null; }
  const marquer = (s, statut, action_id = null) => db.raw.prepare(`UPDATE auto_signaux SET statut = ?, action_id = COALESCE(?, action_id) WHERE id = ?`).run(statut, action_id, s.id);
  /** Un signal franchit son seuil : action immédiate (Évolution) ou candidat pour le passage périodique. */
  function agirSurSignal(s, { titre, constat, outil, gravite, project_id, thread_id }) {
    if (s.statut !== 'observe') return;
    if (titre) { const r = evolution({ titre, constat, outil, gravite, origine: 'serveur', project_id, thread_id, signal: s.cle }); marquer(s, 'traite', r.id || null); }
    else marquer(s, 'candidat');
  }

  // Bus du moteur : ce qui se passe dans les fils, sans tour de modèle.
  const outils = new Map(), sequences = new Map(), commandes = new Map();
  let recents = null; // dernières consignes de l’utilisateur : { thread_id, mots, cle, at }
  function chargerRecents(sauf) {
    recents = [];
    try {
      const depuis = new Date(maintenant() - SEUILS.repetition.fenetre_h * 3600e3).toISOString();
      for (const m of db.raw.prepare(`SELECT m.id, m.thread_id, m.content, m.created_at FROM messages m JOIN threads t ON t.id = m.thread_id JOIN projects p ON p.id = t.project_id
        WHERE m.role = 'user' AND m.author = 'proprio' AND m.created_at >= ? AND t.incognito = 0 AND p.sensible = 0 ORDER BY m.id DESC LIMIT 300`).all(depuis).reverse().filter(m => m.id !== sauf))
        recents.push({ thread_id: m.thread_id, mots: mots(m.content), cle: null, at: m.created_at });
    } catch { recents = []; }
  }
  function observer(ev) {
    if (!ev || !ev.type) return;
    const th = ev.thread_id ? db.getThread(ev.thread_id) : null;
    if (th?.incognito) return;
    const pid = th?.project_id || ev.project_id || null;
    if (ev.type === 'busy') {
      if (ev.busy) { sequences.set(ev.thread_id, []); return; }
      const seq = sequences.get(ev.thread_id); sequences.delete(ev.thread_id);
      const replie = (seq || []).filter((x, i, a) => i === 0 || x !== a[i - 1]);
      if (replie.length >= 4 && replie.length <= 12 && new Set(replie).size >= 3 && !sensible(pid)) {
        const s = signal(`sequence:${empreinte(replie.join('>'))}`, 'workflow_repete', { thread_id: ev.thread_id, project_id: pid, exemple: `Enchaînement d'outils refait à la main : ${replie.join(' → ')}`, fenetre_h: SEUILS.sequence.fenetre_h });
        if (s.filsL.length >= SEUILS.sequence.fils) agirSurSignal(s, {});
      }
      return;
    }
    if (ev.type === 'tool' && ev.tool) {
      const nomOutil = nomOutilReel(ev.tool);
      outils.set(`${ev.thread_id}|${ev.tool.id}`, nomOutil);
      if (outils.size > 2000) outils.delete(outils.keys().next().value);
      const cmd = ev.tool.input?.command;
      if (typeof cmd === 'string') { commandes.set(`${ev.thread_id}|${ev.tool.id}`, cmd.slice(0, 2000)); if (commandes.size > 2000) commandes.delete(commandes.keys().next().value); }
      sequences.get(ev.thread_id)?.push(String(nomOutil || '?').replace(/^mcp__jacquard__/, ''));
      return;
    }
    if (ev.type === 'tool_result' && ev.error) {
      const cleOutil = `${ev.thread_id}|${ev.id}`, nom = outils.get(cleOutil) || '?', texte = sansLignesInfo(ev.text || '');
      const cmd = commandes.get(cleOutil) || ''; commandes.delete(cleOutil);
      if (/Garde Jacquard|refus[ée] par (le|l’utilisateur)|interrompu|aborted|Matches user-configured deny rule/i.test(texte) || estErreurHttpDistante(nom, texte)) return; // refus, arrêts et 403/404/410 distants (telecharger/lire_page) : pas des pannes
      if (pid === PROJET_EVOLUTION && RE_COMMANDE_TEST.test(cmd)) return; // test d'un chantier qui échoue : boucle de correctif (fiche 6a12a281115a)
      const err = normaliserErreur(texte).slice(0, 160), court = nom.replace(/^mcp__jacquard__/, '');
      if (estOutilJacquard(nom)) {
        const s = signal(`outil:${court}|${empreinte(err)}`, 'outil_jacquard', { thread_id: ev.thread_id, project_id: pid, exemple: `${court} : ${uneLigne(texte, 300)}`, fenetre_h: SEUILS.outil_jacquard.fenetre_h });
        if (s.n >= SEUILS.outil_jacquard.n && s.filsL.length >= SEUILS.outil_jacquard.fils)
          agirSurSignal(s, { titre: `L'outil ${court} échoue souvent (${uneLigne(err, 80)})`, constat: `${s.n} échecs dans ${s.filsL.length} fils : ${uneLigne(texte, 300)}`, outil: court, gravite: 'genant', project_id: pid, thread_id: ev.thread_id });
      }
      const s2 = signal(`erreur:${ev.thread_id}|${court}|${empreinte(err)}`, 'erreur_repetee', { thread_id: ev.thread_id, project_id: pid, exemple: `${court} : ${uneLigne(texte, 300)}`, fenetre_h: SEUILS.erreur_fil.fenetre_h });
      if (s2.n >= SEUILS.erreur_fil.n && !sensible(pid)) agirSurSignal(s2, {});
      return;
    }
    if (ev.type === 'reprise' || ev.type === 'fallback') {
      const prov = ev.provider || ev.from || '?', cause = normaliserErreur(ev.cause || ev.error || '').slice(0, 80);
      const s = signal(`fournisseur:${prov}|${empreinte(cause)}`, 'fournisseur', { thread_id: ev.thread_id, project_id: pid, exemple: `${prov} : ${uneLigne(ev.cause || ev.error, 200)}`, fenetre_h: SEUILS.fournisseur.fenetre_h });
      if (s.n >= SEUILS.fournisseur.n) agirSurSignal(s, { titre: `Reprises répétées chez ${prov} (${uneLigne(cause, 70) || 'cause inconnue'})`, constat: `${s.n} reprises ou bascules en ${SEUILS.fournisseur.fenetre_h} h, ${s.filsL.length} fil(s)`, gravite: 'genant', project_id: pid, thread_id: ev.thread_id });
      return;
    }
    if (ev.type === 'preuve_fin' && ev.message) {
      let meta = ev.message.meta; try { if (typeof meta === 'string') meta = JSON.parse(meta); } catch { meta = null; }
      if (meta?.preuve && meta.preuve.verifie === false) {
        const s = signal(`faux_fait:${pid}`, 'faux_fait', { thread_id: ev.thread_id, project_id: pid, exemple: `Manque : ${uneLigne(meta.preuve.manque, 200)}`, fenetre_h: SEUILS.faux_fait.fenetre_h });
        if (s.n >= SEUILS.faux_fait.n) agirSurSignal(s, { titre: `Réponses annoncées « faites » sans preuve vérifiable (projet ${pid})`, constat: `${s.n} réponses non vérifiées en ${Math.round(SEUILS.faux_fait.fenetre_h / 24)} jours ; dernier manque : ${uneLigne(meta.preuve.manque, 200)}`, gravite: 'genant', project_id: pid, thread_id: ev.thread_id });
      }
      return;
    }
    if (ev.type === 'message' && ev.message?.role === 'user' && ev.message.author === 'proprio' && !sensible(pid)) {
      const texte = String(ev.message.content || '');
      if (CORRECTION.test(texte)) {
        const s = signal(`correction:${ev.thread_id}|${empreinte(uneLigne(texte, 80).toLowerCase())}`, 'correction', { thread_id: ev.thread_id, project_id: pid, exemple: uneLigne(texte, 400), fenetre_h: 336 });
        agirSurSignal(s, {});
      }
      const mt = mots(texte); if (mt.size < 4) return;
      if (!recents) chargerRecents(ev.message.id);
      const proche = recents.filter(r => jaccard(r.mots, mt) >= 0.6);
      const cle = proche.find(r => r.cle)?.cle || `repetition:${empreinte([...mt].sort().join(' '))}`;
      for (const r of proche) r.cle = cle;
      recents.push({ thread_id: ev.thread_id, mots: mt, cle, at: iso() }); if (recents.length > 400) recents.shift();
      if (proche.length) {
        const s = signal(cle, 'consigne_repetee', { thread_id: ev.thread_id, project_id: pid, exemple: uneLigne(texte, 400), fenetre_h: SEUILS.repetition.fenetre_h });
        if (s.n + 1 >= SEUILS.repetition.n) agirSurSignal(s, {}); // n compte les redites ; +1 pour la première fois
      }
    }
  }
  runner?.bus?.on?.('ev', ev => { try { observer(ev); } catch (e) { journal(`Auto-amélioration : signal non lu (${e.message})`); } });

  // ---------------------------------------------------------------- Passage périodique (Auditeur)
  const candidats = () => db.raw.prepare(`SELECT * FROM auto_signaux WHERE statut = 'candidat' ORDER BY dernier DESC LIMIT 30`).all().filter(s => !JSON.parse(s.projets || '[]').some(sensible));
  /** Faits donnés à l'Auditeur pour le sujet « auto-amelioration » (il n'a pas accès à la base). */
  function faits() {
    const c = candidats();
    return {
      'Signaux à traiter (donne leur numéro dans « signaux » de proposer_competence / noter_amelioration)': c.map(s => `#${s.id} [${s.type}] ${s.n}× dans ${JSON.parse(s.fils || '[]').length} fil(s) (${JSON.parse(s.projets || '[]').join(', ') || '-'}), du ${s.premier.slice(0, 16)} au ${s.dernier.slice(0, 16)} : ${s.exemple}`),
      'Skills automatiques déjà créés (ne pas les recréer ; mets-les à jour sous le même nom si besoin)': db.raw.prepare(`SELECT titre, cible, cree_le FROM auto_ameliorations WHERE type = 'skill' AND statut = 'fait' ORDER BY id DESC LIMIT 40`).all().map(x => `${x.cible} (${x.cree_le.slice(0, 10)}) : ${x.titre}`),
      'Jacquard Évolution : fiches ouvertes (ne pas les dupliquer)': fiches().filter(f => !['fait', 'ecarte'].includes(f.statut)).slice(0, 60).map(f => `${f.id} [${f.gravite}] ${f.titre} (${f.occurrences}×)`),
      'Refus récents des contrôles automatiques': db.raw.prepare(`SELECT titre FROM auto_ameliorations WHERE type = 'refus' ORDER BY id DESC LIMIT 15`).all().map(x => x.titre),
    };
  }
  /** Passage régulier : rien à juger → rien ne tourne ; sinon un audit « auto-amelioration » de l'Auditeur. */
  async function passage({ origine = 'routine' } = {}) {
    try { const v = viderFile(); if (v.creees) journal(`Jacquard Évolution : ${v.creees} fiche(s) créée(s) depuis la file (${v.restantes} encore en attente)`, PROJET_EVOLUTION); } catch (e) { journal(`File de Jacquard Évolution : ${e.message}`); }
    db.raw.prepare(`DELETE FROM auto_signaux WHERE statut IN ('observe', 'traite') AND dernier < ?`).run(new Date(maintenant() - 30 * 86400e3).toISOString());
    // Un signal confié à un passage qui s'est terminé est TRAITÉ, même si l'Auditeur a conclu « rien à faire » sans appeler
    // noter_amelioration (04/12, fiche 6a12a281115a : #133, traité le 01/12, revenait dans les faits du 04/12 par la remise
    // en candidat au bout de 3 jours). Passage arrêté ou annulé : le signal redevient candidat tout de suite.
    let clos = 0, rendus = 0;
    try {
      clos = db.raw.prepare(`UPDATE auto_signaux SET statut = 'traite' WHERE statut = 'soumis' AND task_id IN (SELECT id FROM tasks WHERE etat IN ('fait', 'verifie'))`).run().changes || 0;
      rendus = db.raw.prepare(`UPDATE auto_signaux SET statut = 'candidat' WHERE statut = 'soumis' AND task_id IN (SELECT id FROM tasks WHERE etat IN ('annule', 'bloque', 'alerte'))`).run().changes || 0;
    } catch (e) { journal(`Auto-amélioration : état des passages illisible (${e.message})`); }
    if (clos || rendus) journal(`Auto-amélioration : ${clos} signal(aux) traité(s) par un passage terminé${rendus ? `, ${rendus} rendu(s) après un passage arrêté` : ''}`, PROJET_EVOLUTION);
    // Passage introuvable ou toujours en cours au bout de 3 jours : le signal est rendu au passage suivant.
    db.raw.prepare(`UPDATE auto_signaux SET statut = 'candidat' WHERE statut = 'soumis' AND dernier < ? AND task_id IS NOT NULL`).run(new Date(maintenant() - 3 * 86400e3).toISOString());
    const c = candidats();
    if (!c.length) return { ok: true, rien: true, info: 'aucun signal à juger' };
    if (!lancerAudit) return { ok: false, error: 'Auditeur indisponible' };
    try {
      const r = await lancerAudit({ sujet: SUJET_AUTO, origine, consigne_en_plus: `${c.length} signal(aux) à traiter : rubrique « Signaux à traiter » du fichier de faits. Agis toi-même (proposer_competence, noter_amelioration) ; ne demande rien à l’utilisateur.` });
      for (const s of c) db.raw.prepare(`UPDATE auto_signaux SET statut = 'soumis', task_id = ? WHERE id = ?`).run(r?.task_id || null, s.id);
      journal(`Auto-amélioration : ${c.length} signal(aux) confiés à l'Auditeur (tâche #${r?.task_id})`, PROJET_EVOLUTION);
      return { ...r, signaux: c.length };
    } catch (e) { return { ok: false, reporte: true, error: e.message }; }
  }
  // Routine quotidienne, passée par le système de routines (type role_permanent, sujet « auto-amelioration »).
  const routines = () => db.getProject(PROJET_EVOLUTION) ? [{ id: 'auto-amelioration', nom: 'Auto-amélioration (signaux → skills / Jacquard Évolution)', actif: true, quand: 'tous les jours 07:40', type: 'role_permanent', role_permanent: 'auditeur', sujets: [SUJET_AUTO] }] : [];

  // ---------------------------------------------------------------- Liste consultable, ajout par l’utilisateur, retour arrière
  function liste({ limit = 100, visible = () => true } = {}) {
    const entrees = db.raw.prepare(`SELECT * FROM auto_ameliorations ORDER BY id DESC LIMIT ?`).all(Math.min(500, Number(limit) || 100)).filter(x => visible(x.project_id)).map(x => ({ ...x, detail: (() => { try { return JSON.parse(x.detail || 'null'); } catch { return null; } })() }));
    const sig = db.raw.prepare(`SELECT statut, COUNT(*) n FROM auto_signaux GROUP BY statut`).all();
    return { entrees, signaux: Object.fromEntries(sig.map(x => [x.statut, x.n])) };
  }
  function ajouterParUtilisateur(b = {}) {
    if (b.type === 'skill') return skill({ ...b, origine: 'proprio' });
    return evolution({ titre: b.titre, constat: b.constat || b.detail || '', proposition: b.proposition || '', gravite: b.gravite, origine: 'proprio', project_id: b.project_id || null, thread_id: b.thread_id || null });
  }
  function annuler(id) {
    const x = db.raw.prepare(`SELECT * FROM auto_ameliorations WHERE id = ?`).get(Number(id));
    if (!x) throw new Error('amélioration introuvable');
    if (x.statut === 'annule') return { ok: true, deja: true };
    let r = {};
    if (x.type === 'skill') {
      const [portee, nom] = [x.cible.slice(0, x.cible.lastIndexOf('/')), x.cible.slice(x.cible.lastIndexOf('/') + 1)];
      // Seulement la DERNIÈRE action automatique sur ce skill (sinon on défait une autre version que celle-ci).
      const derniere = db.raw.prepare(`SELECT id FROM auto_ameliorations WHERE type = 'skill' AND cible = ? AND statut = 'fait' ORDER BY id DESC LIMIT 1`).get(x.cible);
      if (derniere && derniere.id !== x.id) throw new Error('une version plus récente de ce skill existe : annule d’abord la plus récente');
      r = competences.restaurer(portee, nom);
    } else if (x.type === 'evolution' && x.action === 'cree') {
      const d = dossierEvolution(), f = d && join(d, `${x.cle}.json`);
      if (f && existsSync(f)) { const fi = JSON.parse(readFileSync(f, 'utf8')); fi.statut = 'ecarte'; fi.raison = 'écartée par l’utilisateur'; writeFileSync(f, JSON.stringify(fi, null, 1)); try { ecrireIndex(d); } catch {} }
      r = { ecartee: x.cle };
    }
    db.raw.prepare(`UPDATE auto_ameliorations SET statut = 'annule', maj_le = ? WHERE id = ?`).run(iso(), x.id);
    emit({ type: 'amelioration', id: x.id }); emit({ type: 'competence' });
    return { ok: true, ...r };
  }

  const fileAttente = () => { const d = dossierEvolution(); return d ? lireFile(d) : []; };
  return { controlerSkill, skill, evolution, suivreFiche, observer, signal, prevenir, passage, faits, routines, liste, ajouterParUtilisateur, annuler, fiches, candidats, viderFile, fileAttente };
}
