// Cadrage automatique d'une demande de livrable (01/12/2026, demande de l’utilisateur après l'oral d'anglais).
// Constat : « fais-moi la présentation de mon oral » donnait un travail bâclé (repartir de zéro, skills ignorées, pas de
// sous-agents, « terminé » sans contrôle) ; le même agent faisait un très bon travail quand un brief détaillé lui était
// écrit à la main (lire les skills et l'audit, partir de la v5, format, thème, contrôle de la planche, durée, designer +
// relecteur). Ce module écrit ce brief à sa place, comme le mode plan de Claude Code ou les « task specs » de Codex :
//   1. type de livrable reconnu SANS modèle (config/cadrage.yaml : présentation, rapport de TP, document, classeur…) ;
//   2. contexte DÉJÀ présent cherché sur le disque (dossiers et fichiers du projet dont le nom recoupe la demande :
//      dernière version vN, audit, consignes ; pièces jointes ; dossiers de l’utilisateur) et fils proches (titres) ;
//   3. bloc <cadrage> pour CE tour : skills à lire, rôles à qui déléguer, critères de fin vérifiables, questions
//      seulement bloquantes. La version courte (rappel) sert aux messages suivants du même fil sur le même livrable.
// Zéro token de modèle, recherche bornée en temps. Rien n'est imposé à l’utilisateur ; ce qu'il écrit passe avant.
import { readFileSync, readdirSync, statSync, existsSync, mkdirSync } from 'node:fs';
import { join, relative, isAbsolute, sep } from 'node:path';
import YAML from 'yaml';

const sansAccents = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// Mots vides et mots de demande (ils ne disent rien du sujet).
const VIDES = new Set(('avec aussi avoir bien cela celle celui cest cette comme dans donc elle elles encore entre est etre fais faire fait '
  + 'faut leur leurs mais meme mien mienne mon moi mes notre nous pour pourrais pourrait quand que quel quelle quels qui sans sera '
  + 'serait sont sous suis tout toute toutes tous tres une vers voila voudrais veux vais vous votre etc peut peux pouvoir maintenant '
  + 'merci stp svp petit petite petits plus moins mieux belle beau bonne bon nouveau nouvelle ensuite apres avant deja juste vraiment '
  + 'prepare preparer refais refaire reprends reprendre reprenne continue ameliore ameliorer termine finir produis produire cree creer '
  + 'ecris ecrire redige rediger genere generer construis construire realise realiser donne donner montre montrer regarde regarder '
  + 'utilise utiliser agent agents sous-agent sous-agents claude jacquard proprio fichier fichiers dossier dossiers version '
  + 'pourrait pourrais chose choses trois deux quatre marcher marche sais rien structure debrouilles debrouille voudrait '
  + 'besoin truc trucs genre ducoup coup comment pourquoi lire avoir tous toutes alors aller allez '
  // Mots de liaison d'une phrase, pas un sujet (fiche d7d62d6e6e75 : dossier « donnees/situation-actuelle-concernant/ »).
  + 'situation actuelle actuel actuellement concernant concerne propos niveau partie point points fois quelque quelques '
  + 'renforce renforcer peut-etre plutot surtout vite rapidement simplement certain certaine certains autre autres').split(' '));
// Poids d'un mot : 1 pour un mot du sujet (« anglais », « rob4 »), ½ pour un mot du livrable (« présentation », « rapport »),
// trop courant pour désigner un dossier à lui seul. Une piste doit peser 1 au moins.
const poids = (mots, generiques) => mots.map(m => ({ m, p: generiques.has(m) ? 0.5 : 1 }));
const recoupe = (nom, mp) => { const parts = sansAccents(nom).split(/[^a-z0-9]+/).filter(Boolean); return mp.reduce((s, { m, p }) => s + (parts.some(x => x === m || (x.length >= 4 && m.length >= 4 && (x.startsWith(m) || m.startsWith(x)))) ? p : 0), 0); };
/** Mots « génériques » d'un type : ceux que son expression reconnaît (présentation, oral, rapport, excel…). Pur. */
export function motsGeneriques(mots = [], def = {}) {
  let re; try { re = new RegExp(def.detecter || '$^'); } catch { return new Set(); }
  return new Set(mots.filter(m => re.test(m)));
}

/** Lecture de config/cadrage.yaml (vide si absent ou illisible). */
export function lireConfigCadrage(root) {
  try { return YAML.parse(readFileSync(join(root, 'config', 'cadrage.yaml'), 'utf8')) || {}; } catch { return {}; }
}

/** Mots-clés du sujet (sans accents, ≥ 4 lettres, ou avec chiffres comme « rob4 », « tp4 »). Pur. */
export function motsCles(...textes) {
  const out = [];
  for (const t of textes) for (const w of sansAccents(t).split(/[^a-z0-9]+/)) {
    if (!w || VIDES.has(w) || out.some(x => x === w || (x.length >= 4 && w.length >= 4 && (x.startsWith(w) || w.startsWith(x))))) continue; // rapport = rapports
    if (w.length >= 4 || (/\d/.test(w) && /[a-z]/.test(w) && w.length >= 3)) out.push(w);
  }
  return out.slice(0, 14);
}

/**
 * La demande parle-t-elle de code ou du dépôt ? (config/cadrage.yaml › code, 03/12) Un indice « fort » (fichier source,
 * dossier du dépôt) suffit ; sinon il faut au moins « min » indices DIFFÉRENTS. Texte déjà sans accents. Pur.
 */
export function parleDeCode(t, def) {
  if (!def) return false;
  try { if (def.fort && new RegExp(def.fort).test(t)) return true; } catch {}
  let re; try { re = new RegExp(def.detecter || '$^', 'g'); } catch { return false; }
  return new Set(t.match(re) || []).size >= (Number(def.min) || 2);
}

/** Retire d'un message ce qui est collé plutôt que demandé : lignes de tableau, citations, adresses web. Pur. */
export function demandePropre(t = '') {
  return String(t).split('\n')
    .filter(l => !(/\|[^|\n]*\|/.test(l) || /\t[^\t\n]*\t/.test(l) || /^\s*>/.test(l)))
    .join('\n').replace(/https?:\/\/\S+/g, ' ');
}

/**
 * Type de livrable reconnu. → { type, def, score, motifs } ou null.
 * Il faut une demande de travail (un verbe de config.verbes, ou le premier message d'un fil délégué) ET au moins un mot du
 * type dans le message lui-même ; le titre du fil et le nom du projet départagent. À égalité, l'ordre du fichier gagne.
 */
export function detecterLivrable({ texte = '', titre = '', projet = '', conf = {}, delegue = false } = {}) {
  if (!conf?.types) return null;
  // Les tableaux collés, les citations (« > ») et les adresses web ne sont pas la demande : un « rend » ou un « rapport »
  // dedans ne doit pas déclencher le cadrage d'un livrable (fiche 6ca6d91d86a3, 06/12).
  const t = demandePropre(sansAccents(texte)).slice(0, 6000);
  if (!t.trim()) return null;
  let verbe = false; try { verbe = new RegExp(conf.verbes || '$^', 'i').test(t); } catch {}
  if (!verbe && !delegue) return null;
  const autour = `${sansAccents(titre)} ${sansAccents(projet)}`;
  // Indices de code prioritaires (03/12) : un travail sur du code n'est pas un livrable (document, mail, rapport…).
  if (parleDeCode(t, conf.code)) return null;
  let best = null;
  for (const [type, def] of Object.entries(conf.types)) {
    let re; try { re = new RegExp(def.detecter, 'g'); } catch { continue; }
    // « exige » : expression qui doit AUSSI être trouvée dans le message (ex. achat : une intention d'achat, pas un seul objet).
    if (def.exige) { let ex = null; try { ex = new RegExp(def.exige); } catch {} if (!ex || !ex.test(t)) continue; }
    const dans = new Set(t.match(re) || []);
    if (!dans.size) continue;
    const en_plus = new Set((autour.match(re) || []).filter(m => !dans.has(m)));
    const score = dans.size * 2 + en_plus.size;
    if (!best || score > best.score) best = { type, def, score, motifs: [...dans, ...en_plus].slice(0, 6) };
  }
  return best;
}

const SAUTER = /^(\.|node_modules$|__pycache__$|retirees$|\.git$|_src)|corbeille/i;
const NOTABLE = /(audit|consigne|sujet|lisezmoi|readme|brief|cadrage|plan|script|notes?)/i;
const VERSION = /^v(\d{1,3})$/i;

/** Ce que contient un dossier trouvé : dernière version vN, fichiers notables (audit, consignes…), le plus récent. */
function resumeDossier(dir) {
  let l = []; try { l = readdirSync(dir, { withFileTypes: true }).filter(e => !SAUTER.test(e.name)); } catch { return ''; }
  const parts = [];
  const versions = l.filter(e => e.isDirectory() && VERSION.test(e.name)).sort((a, b) => Number(VERSION.exec(b.name)[1]) - Number(VERSION.exec(a.name)[1]));
  if (versions.length) parts.push(`dernière version \`${versions[0].name}/\` (${versions.length} versions)`);
  const notables = l.filter(e => e.isFile() && NOTABLE.test(e.name)).map(e => e.name).slice(0, 4);
  if (notables.length) parts.push(notables.map(n => `\`${n}\``).join(', '));
  if (!versions.length) {
    const fichiers = l.filter(e => e.isFile()).map(e => { try { return { n: e.name, m: statSync(join(dir, e.name)).mtimeMs }; } catch { return null; } }).filter(Boolean).sort((a, b) => b.m - a.m);
    if (fichiers[0] && !notables.includes(fichiers[0].n)) parts.push(`le plus récent : \`${fichiers[0].n}\``);
  }
  return parts.join(' ; ');
}

/**
 * Pistes de contexte sur le disque : entrées dont le NOM recoupe les mots-clés, dans les dossiers donnés (projet, dossiers du
 * projet, dossiers de l’utilisateur). Parcours en largeur, borné (profondeur, nombre d'entrées, temps). Lecture des noms seulement.
 * bases : [{ dir, prof, affichage(chemin) }]. → [{ chemin, dossier, score, mtime, resume }]
 */
export function chercherContexte({ bases = [], mots = [], generiques = new Set(), exclure = [], max = 8, budgetMs = 400, maxEntrees = 6000 } = {}) {
  if (!mots.length) return [];
  const t0 = Date.now();
  const trouves = [], vusChemins = new Set();
  let vus = 0;
  const mp = poids(mots, generiques);
  const exclus = exclure.map(x => { try { return new RegExp(x); } catch { return null; } }).filter(Boolean);
  // Un mot du livrable seul (½) suffit dans le projet lui-même (+½ : ses donnees/, pièces jointes, dossiers donnés).
  const scoreNom = (nom, proche) => { const s = recoupe(nom, mp); const t = s ? s + (proche ? 0.5 : 0) : 0; return t >= 1 ? t : 0; };
  for (const base of bases) {
    if (!base?.dir || !existsSync(base.dir)) continue;
    const file = [{ dir: base.dir, prof: 0, couvert: false }];
    while (file.length && Date.now() - t0 < budgetMs && vus < maxEntrees) {
      const { dir, prof, couvert } = file.shift();
      let l = []; try { l = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const e of l.slice(0, 400)) {
        vus++;
        if (SAUTER.test(e.name)) continue;
        const p = join(dir, e.name);
        if (exclus.some(r => r.test(p.split(sep).join('/')))) continue;
        const s = scoreNom(e.name, base.proche);
        if (s && !couvert && !vusChemins.has(p)) {
          vusChemins.add(p);
          let mtime = 0; try { mtime = statSync(p).mtimeMs; } catch {}
          // Bonus au projet lui-même (ses donnees/, ses dossiers) : c'est là que vivent les versions précédentes.
          trouves.push({ chemin: p, affiche: base.affichage ? base.affichage(p) : p, dossier: e.isDirectory(), score: s, mtime, proche: !!base.proche });
        }
        if (e.isDirectory() && prof + 1 < (base.prof ?? 3)) file.push({ dir: p, prof: prof + 1, couvert: couvert || !!s });
      }
    }
  }
  trouves.sort((a, b) => b.score - a.score || (b.dossier - a.dossier) || b.mtime - a.mtime);
  // Au plus 3 pistes hors du projet (dossiers de l’utilisateur) : un mot du sujet comme « stage » y revient partout.
  let loin = 0;
  const garde = trouves.filter(x => x.proche || ++loin <= 3);
  return garde.slice(0, max).map(x => ({ ...x, resume: x.dossier ? resumeDossier(x.chemin) : '' }));
}

/** Fils proches (même racine de compte, titre qui recoupe les mots-clés), du plus pertinent au plus récent. */
export function filsProches(db, { thread_id = null, project_id = null, mots = [], generiques = new Set(), max = 3, jours = 45 } = {}) {
  if (!mots.length) return [];
  const racine = (() => { try { return db.ancestors(project_id)[0]?.id || null; } catch { return null; } })();
  const depuis = new Date(Date.now() - jours * 86400e3).toISOString();
  let rows = [];
  try { rows = db.raw.prepare(`SELECT id, project_id, title, updated_at FROM threads WHERE id != ? AND updated_at > ? AND COALESCE(archive, 0) = 0 ORDER BY updated_at DESC LIMIT 400`).all(String(thread_id || ''), depuis); }
  catch { try { rows = db.raw.prepare(`SELECT id, project_id, title, updated_at FROM threads WHERE id != ? AND updated_at > ? ORDER BY updated_at DESC LIMIT 400`).all(String(thread_id || ''), depuis); } catch { return []; } }
  const mp = poids(mots, generiques);
  // Demande riche : deux mots au moins en commun ; demande nue (« fais-moi la présentation de mon oral ») : un mot du livrable suffit.
  const total = mp.reduce((s, x) => s + x.p, 0);
  const seuil = total >= 2.5 ? 1.5 : mp.some(x => x.p === 1) ? 1 : 0.5;
  const out = [];
  for (const r of rows) {
    const s = recoupe(r.title, mp);
    if (s < seuil) continue;
    if (racine) { try { if (db.ancestors(r.project_id)[0]?.id !== racine) continue; } catch { continue; } }
    out.push({ ...r, score: s });
  }
  return out.sort((a, b) => b.score - a.score || String(b.updated_at).localeCompare(String(a.updated_at))).slice(0, max);
}

/** Nom de dossier pour un livrable neuf : un mot du livrable puis les mots du sujet (« oral-anglais-stage »). Pur. */
export function slugSujet(mots = [], generiques = new Set(), type = 'livrable') {
  const sujet = mots.filter(m => !generiques.has(m) && !/^\d+$/.test(m)).slice(0, 3);
  const l = sujet.length ? [...mots.filter(m => generiques.has(m)).slice(0, 1), ...sujet] : [String(type).replace(/_/g, '-')];
  return l.join('-').replace(/[^a-z0-9-]/g, '').slice(0, 48) || null;
}

const jour = ms => { try { return new Date(ms).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit' }); } catch { return ''; } };

/** Lignes « contexte trouvé » (pistes + fils proches). Pur. */
export function lignesContexte(pistes = [], fils = []) {
  const l = pistes.map(p => `- \`${p.affiche}${p.dossier ? '/' : ''}\`${p.mtime ? ` (modifié le ${jour(p.mtime)})` : ''}${p.resume ? ` : ${p.resume}` : ''}`);
  for (const f of fils) l.push(`- fil « ${f.title} » (lire_fil ${f.id}, dernière activité le ${jour(Date.parse(f.updated_at))})`);
  return l;
}

// Critère écrit en YAML avec deux-points (« aucun fait inventé : … ») : lu comme un objet, il s'affichait « [object Object] »
// (06/12, fiche 6ca6d91d86a3). Toujours rendu en texte.
export const texteCritere = c => (c && typeof c === 'object' ? Object.entries(c).map(([k, v]) => (v == null || v === '' ? k : `${k} : ${typeof v === 'object' ? JSON.stringify(v) : v}`)).join(' ; ') : String(c ?? ''));
const criteresDe = d => [].concat(d?.criteres || []).map(texteCritere).filter(Boolean);
/** Bloc complet pour un fil de travail (premier cadrage de ce livrable dans le fil). Pur. */
export function blocCadrage({ det, pistes = [], fils = [], skills = [], roles = [], dossier = null }) {
  const d = det.def || {};
  const ctx = lignesContexte(pistes, fils);
  const crit = criteresDe(d);
  const rolesTxt = Object.entries(d.roles || {}).filter(([r]) => !roles.length || roles.includes(r)).map(([r, quoi]) => `${r} (${quoi})`);
  return `<cadrage>
Demande de livrable reconnue par Jacquard : ${d.nom || det.type}. Avant de produire quoi que ce soit, cadre-la toi-même (comme le mode plan de Claude Code), sans la renvoyer à l’utilisateur :
1. Contexte existant, à lire d'abord (ne repars jamais de zéro si une version existe ; pars de la dernière et de son audit) :
${ctx.length ? ctx.join('\n') : '- rien trouvé sur le disque par le nom : cherche (chercher_archive, mémoire du projet, pièces jointes, dossiers de l’utilisateur)'}
   À trouver aussi : ${d.a_chercher || 'consignes, sources, version précédente'}. Leçons déjà apprises : chercher_lecons.
2. Skills à lire AVANT d'écrire (lire_skill ou Skill) : ${skills.length ? skills.join(', ') : '(aucune skill dédiée : dis-le)'}.
3. Livrable attendu : ${d.livrable || 'au format demandé'}. Range-le ${dossier ? `dans \`${dossier}/\` (ton Bash peut y écrire), dans un sous-dossier vN+1 s'il y a déjà des versions` : 'dans un dossier `donnees/<sujet>/` du projet, ou celui où l’utilisateur range ce sujet'} : ton dossier de fil ne sert qu'aux brouillons.
4. Écris le brief complet en tête du plan du fil (plan_du_fil ou TodoWrite) : livrable et format, public, durée ou taille, sources exactes (chemins), contraintes de l’utilisateur (dans ses mots et dans les versions précédentes), critères de fin, ce qui part aux sous-fils. Donne-le à l’utilisateur en 3 à 5 lignes au début de ta réponse, puis continue sans attendre.
5. Délégation${rolesTxt.length ? ` : ${rolesTxt.join(' ; ')}` : ' : seulement si un morceau est indépendant'}. Chaque sous-fil reçoit un brief complet (but, contexte avec les chemins, fini_quand) ; les morceaux indépendants partent en parallèle. ${d.deleguer === 'obligatoire' && rolesTxt.length ? 'Pour ce livrable, ces sous-fils sont OBLIGATOIRES (lancer_fil avec role) : tu écris le contenu, ils font leur part ; ne les remplace pas par ton propre travail, même pour gagner du temps ou du quota. Si le quota Claude manque, lance-les sur un autre moteur disponible (modele de lancer_fil : Gemini, ou Codex si le projet n’est pas confidentiel) ; si aucun ne peut, dis-le à l’utilisateur AVANT de commencer et laisse-lui le choix (proposer_choix), jamais après coup.' : 'Si tu ne délègues pas, dis pourquoi AVANT de commencer.'}
6. Critères de fin, vérifiés par toi avant d'écrire « terminé » :
${crit.map(c => `   - ${c}`).join('\n') || '   - le livrable existe, ouvert et contrôlé'}
7. Question à l’utilisateur seulement si elle bloque et que rien ne la tranche (consignes, versions précédentes, mémoire) : ${d.questions || 'proposer_choix avec ta recommandation'} ; avec proposer_choix, puis continue sur l'option recommandée.
Ce que l’utilisateur écrit dans le fil passe avant ce cadrage.
</cadrage>`;
}

/** Rappel court (même livrable déjà cadré dans ce fil). Pur. */
export function rappelCadrage({ det, pistes = [], skills = [], dossier = null }) {
  const d = det.def || {};
  const v = pistes.find(p => p.resume && /derni[eè]re version/.test(p.resume));
  return `<cadrage>Même livrable que plus haut (${d.nom || det.type}) : repars de la dernière version${v ? ` (\`${v.affiche}/\` : ${v.resume})` : ''}${dossier ? `, range la nouvelle dans \`${dossier}/\`` : ''}, garde le brief et les critères de fin déjà posés (${criteresDe(d).slice(0, 2).join(' ; ')}), relis ${skills.slice(0, 2).join(' et ') || 'les skills'} si la forme change, et ne dis « terminé » qu'après le contrôle.</cadrage>`;
}

/** Bloc court d'un travail léger (« leger: true », ex. comparatif d'achat) : réponse directe, ni sous-fil ni dossier. Pur. */
export function blocLeger({ det }) {
  const d = det.def || {};
  return `<cadrage>Travail simple : ${d.nom || det.type}. Réponds toi-même, directement, sans lancer de fil ni de sous-agent et sans créer de dossier${d.livrable ? ` : ${d.livrable}` : ''}.${[].concat(d.criteres || []).length ? ` Avant de répondre : ${criteresDe(d).join(' ; ')}.` : ''}</cadrage>`;
}

/** Bloc pour la conversation principale ou un Pilote (ils délèguent : le fil fera le cadrage complet). Pur. */
export function blocCoordinateur({ det, pistes = [], fils = [] }) {
  const d = det.def || {};
  const ctx = lignesContexte(pistes.slice(0, 4), fils);
  const actif = fils[0];
  return `<cadrage>Demande de livrable : ${d.nom || det.type}. ${actif ? `Un fil existe déjà sur ce sujet (« ${actif.title} », ${actif.id}) : écris-lui (ecrire_a_un_fil avec message_proprio: true) plutôt que d'en lancer un autre, sauf si l’utilisateur veut repartir à neuf. ` : ''}Sinon délègue à UN fil (lancer_fil ou ouvrir_fil) avec message_proprio: true : le fil fera lui-même le cadrage complet (skills, contexte, critères, sous-agents). Dans le brief, donne le contexte que tu connais déjà${ctx.length ? ` :\n${ctx.join('\n')}\n` : ' '}et le critère de fin : ${criteresDe(d).slice(0, 2).join(' ; ') || 'le livrable contrôlé'}.</cadrage>`;
}

/**
 * Cadrage branché sur le moteur (server/runner.mjs, crochets.cadrage).
 * contexte : server/contexte.mjs (projectDir, dossiersProjet, racines) ; competences : server/competences.mjs (lister).
 */
export function createCadrage({ db, root, contexte, competences, journal = () => {} }) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS cadrages (thread_id TEXT NOT NULL, type TEXT NOT NULL, at TEXT NOT NULL, pistes TEXT, PRIMARY KEY (thread_id, type))`);
  try { db.raw.exec(`ALTER TABLE cadrages ADD COLUMN dossier TEXT`); } catch {} // dossier du livrable (écriture du bac d'un fil direct)
  /** Dossier où ranger le livrable de ce fil (le dernier cadré), ou null. */
  const dossierLivrable = th => { try { return db.raw.prepare(`SELECT dossier FROM cadrages WHERE thread_id = ? AND dossier IS NOT NULL ORDER BY at DESC LIMIT 1`).get(String(th))?.dossier || null; } catch { return null; } };
  // Cadrage déjà fait pour ce livrable dans ce fil : ses pistes (chemins) servent au rappel, résumées de nouveau (une v7 a pu naître).
  const deja = (th, type) => { const r = db.raw.prepare(`SELECT pistes FROM cadrages WHERE thread_id = ? AND type = ?`).get(String(th), type); if (!r) return null; try { return JSON.parse(r.pistes || '[]'); } catch { return []; } };

  /** Ce que reçoit l'agent pour ce tour ('' si rien). author : proprio, projet:<id> (délégation), fil:<id> (relais). */
  function pourTour(thread, texte, { author = 'proprio' } = {}) {
    const conf = lireConfigCadrage(root);
    if (!conf.actif || !thread?.id || thread.incognito) return '';
    if (!(author === 'proprio' || /^(projet|fil):/.test(String(author || '')))) return '';
    let premier = false;
    try { premier = (db.raw.prepare(`SELECT COUNT(*) n FROM messages WHERE thread_id = ? AND role = 'user'`).get(thread.id)?.n || 0) <= 1; } catch {}
    const chain = (() => { try { return db.ancestors(thread.project_id); } catch { return []; } })();
    const proj = chain[chain.length - 1];
    const det = detecterLivrable({ texte, titre: thread.title || '', projet: chain.map(p => p.name).join(' '), conf, delegue: premier && /^projet:/.test(String(author)) });
    if (!det) return '';
    if (det.def?.leger) { try { journal({ thread, texte: `Cadrage : ${det.def.nom || det.type} (travail léger, réponse directe)`, detail: { type: det.type, motifs: det.motifs, leger: true } }); } catch {} return blocLeger({ det }); }
    const mots = motsCles(texte, thread.title === 'Nouveau fil' ? '' : thread.title);
    // Où chercher : dossier du projet (et donnees/), dossiers donnés au projet, dossiers de l’utilisateur (projets non sensibles).
    const bases = [];
    const dirP = (() => { try { return contexte.projectDir(thread.project_id); } catch { return null; } })();
    const rel = p => { if (dirP && !relative(dirP, p).startsWith('..') && !isAbsolute(relative(dirP, p))) return relative(dirP, p).split(sep).join('/'); return p; };
    if (dirP) bases.push({ dir: join(dirP, 'donnees'), prof: conf.profondeur ?? 3, affichage: rel, proche: true });
    try { for (const d of contexte.dossiersProjet(thread.project_id) || []) bases.push({ dir: d.reel, prof: conf.profondeur ?? 3, affichage: rel, proche: true }); } catch {}
    const racinesOk = chain[0]?.owner_id === 'proprio' && !chain.some(p => p.sensible);
    if (racinesOk) for (const r of contexte.racines || []) if (r?.reel) bases.push({ dir: r.reel, prof: conf.profondeur_racines ?? 2 });
    const generiques = motsGeneriques(mots, det.def);
    const pistes = chercherContexte({ bases, mots, generiques, exclure: [].concat(conf.exclure || []), max: conf.max_contexte || 8, budgetMs: conf.budget_ms || 400 });
    const fils = filsProches(db, { thread_id: thread.id, project_id: thread.project_id, mots, generiques, max: conf.max_fils || 3 });
    let dispo = []; try { dispo = competences.lister(thread.project_id).map(k => k.nom); } catch {}
    const skills = [].concat(det.def.skills || []).filter(s => !dispo.length || dispo.includes(s));
    const coord = thread.kind === 'coordinateur';
    const avant = coord ? null : deja(thread.id, det.type);
    const rappel = !!avant;
    if (rappel) for (const p of avant.slice().reverse()) if (p?.chemin && existsSync(p.chemin) && !pistes.some(x => x.chemin === p.chemin)) pistes.unshift({ ...p, resume: p.dossier ? resumeDossier(p.chemin) : '' });
    // Dossier du livrable : le dossier du sujet trouvé dans donnees/ (hors pièces jointes), sinon donnees/<sujet>/ créé ici.
    let dossier = coord ? null : (rappel ? dossierLivrable(thread.id) : null);
    if (!coord && !dossier && dirP) {
      const don = join(dirP, 'donnees');
      const sous = p => { const r = relative(don, p); return !!r && !r.startsWith('..') && !isAbsolute(r) && !/^(pieces-jointes|fils|\.)/.test(r); };
      dossier = pistes.find(p => p.dossier && sous(p.chemin))?.chemin || null;
      if (!dossier) {
        const nom = slugSujet(mots, generiques, det.type);
        if (nom) { dossier = join(don, nom); try { mkdirSync(dossier, { recursive: true }); } catch { dossier = null; } }
      }
    }
    const ou = dossier ? rel(dossier) : null;
    const texteBloc = coord ? blocCoordinateur({ det, pistes, fils }) : rappel ? rappelCadrage({ det, pistes, skills, dossier: ou }) : blocCadrage({ det, pistes, fils, skills, dossier: ou });
    if (!coord && !rappel) db.raw.prepare(`INSERT OR IGNORE INTO cadrages(thread_id, type, at, pistes, dossier) VALUES (?, ?, ?, ?, ?)`).run(String(thread.id), det.type, new Date().toISOString(), JSON.stringify(pistes.map(({ chemin, affiche, dossier: d }) => ({ chemin, affiche, dossier: d }))), dossier);
    try { journal({ thread, texte: `Cadrage ${rappel ? '(rappel) ' : ''}: ${det.def.nom || det.type} — ${pistes.length} piste(s) de contexte, ${fils.length} fil(s) proche(s), skills ${skills.join(', ') || 'aucune'}`, detail: { type: det.type, motifs: det.motifs, mots, pistes: pistes.map(p => p.affiche), fils: fils.map(f => f.id), coordinateur: coord, rappel } }); } catch {}
    return texteBloc;
  }
  return { pourTour, dossierLivrable };
}
