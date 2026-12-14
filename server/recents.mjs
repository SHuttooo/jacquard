// Vue « Récents » (30/11/2026, demande de l’utilisateur) : toutes les dernières conversations, TOUS projets confondus et
// sous-fils compris, regroupées par état réel, pour ne plus avoir à fouiller projet par projet.
//   - « Attend ta réponse » : une demande ouverte pour l’utilisateur sur le fil (accord, question, carte de choix, message à
//     valider, geste), une tâche bloquée qui attend son avis, un fil mis en pause (filet, budget), ou un tour fini sur
//     une question posée à l’utilisateur ;
//   - « En cours » : le fil travaille, attend son tour (file d'orchestration, message en file) ou repart tout seul
//     (suite automatique) ;
//   - « En échec » : dernier tour en échec ou interrompu, ou demande restée sans réponse ;
//     (01/12, l’utilisateur : « il a été mis dans échec » — un tour « pas fini » n'est PAS un échec : il a marché, il reste
//     du travail. Il va dans « À toi » s'il finit sur une question, sinon dans « Finis » avec « Pas fini : à reprendre ».)
//   - « Fini » : le reste.
// Aucune lecture de l'historique : pour chaque fil, le dernier message (index messages_thread) et le dernier message de
// l'agent suffisent. Les règles d'accès sont celles du reste de l'interface : visible(project_id) (compte propriétaire),
// projets et fils archivés exclus. Fil d'un projet sensible ou incognito : listé pour son propriétaire, mais sans aucun
// extrait (ni texte de question ni dernière ligne), seulement l'état.
import { statutFinTour } from './statut-tour.mjs';
import { estQuotaTache } from '../web/attente-tri.js';

export const ETATS_RECENTS = ['attend', 'en_cours', 'echec', 'fini'];
export const NOMS_ETATS = { attend: 'Attend ta réponse', en_cours: 'En cours', echec: 'En échec', fini: 'Fini' };
const TYPE_DEMANDE = { permission: 'Accord à donner', suppression: 'Suppression à autoriser', envoi: 'Message à valider', choix: 'Choix à faire', question: 'Question pour toi', geste: 'Geste à faire', relecture: 'À relire', accord: 'Accord à donner' };
const SUITE_MAX_MS = 30 * 60e3;   // « continue tout seul » : au-delà, la suite n'est plus crédible
const SANS_REPONSE_MS = 2 * 60e3; // message de l’utilisateur resté sans réponse (serveur redémarré, panne) : à relancer

const parse = s => { if (!s) return {}; if (typeof s === 'object') return s; try { return JSON.parse(s) || {}; } catch { return {}; } };

/** Le dernier message de l'agent se termine-t-il sur une question posée à l’utilisateur ? */
// Lignes du bilan de fin de tour (« Bilan : … », « Statut : PAS FINI », « - Fait : … », « - Reste à faire : … ») : elles
// ne comptent pas pour savoir si la réponse finit sur une question.
const BILAN = /^(bilan|statut|fait|reste(\s+à\s+faire)?|v[ée]rifi[ée]|non v[ée]rifi[ée])\s*:|^#+\s*bilan\b|^⏸|^⚠/i;
export function finitParQuestion(contenu) {
  const lignes = String(contenu || '').replace(/```[\s\S]*?```/g, '').split('\n')
    .map(l => l.replace(/^[\s>*_#-]+|[\s*_`)]+$/g, '').trim()).filter(Boolean);
  while (lignes.length > 1 && BILAN.test(lignes.at(-1))) lignes.pop();
  const der = lignes.at(-1) || '';
  // « Laquelle tu préfères ? Je fais ensuite toute la présentation dans ce style. » : la question est dans la dernière
  // ligne utile, suivie d'une phrase : elle compte aussi.
  return der.length >= 6 && (/\?$/.test(der) || /\S{2,}\s?\?\s+\S/.test(der));
}

/**
 * État d'un fil, à partir de faits déjà lus (fonction pure, testée à part).
 * f = { travaille, enFile, demandes: [{ type, titre }], tache: { etat } | null, etatFil, dernier: { role, created_at },
 *       dernierAgent: { content, meta, created_at } | null, maintenant }
 */
export function etatDuFil(f) {
  const now = f.maintenant ?? Date.now();
  if (f.travaille) return { etat: 'en_cours', detail: 'travaille' };
  if (f.enFile) return { etat: 'en_cours', detail: 'attend son tour' };
  if (f.demandes?.length) {
    const d = f.demandes[0];
    return { etat: 'attend', detail: `${TYPE_DEMANDE[d.type] || 'Demande'}${f.demandes.length > 1 ? ` (+${f.demandes.length - 1})` : ''}`, question: d.titre || null };
  }
  if (f.tache?.etat === 'bloque') return { etat: 'attend', detail: 'Tâche bloquée : ton avis' };
  if (['pause_filet', 'budget_atteint', 'pause'].includes(f.etatFil)) return { etat: 'attend', detail: 'En pause : continuer ?' };
  if (f.tache?.etat === 'alerte') return { etat: 'echec', detail: 'Tâche arrêtée', relancer: 'tache' };
  if (['en_cours', 'verification'].includes(f.tache?.etat)) return { etat: 'en_cours', detail: f.tache.etat === 'verification' ? 'vérification' : 'tâche en cours' };
  const der = f.dernier;
  // Message de l’utilisateur resté sans réponse (un avis rangé par Jacquard dans le fil, auteur « jacquard », ne compte pas).
  if (der?.role === 'user' && (!f.auteur || der.author === f.auteur) && now - Date.parse(der.created_at) > SANS_REPONSE_MS) return { etat: 'echec', detail: 'Sans réponse', relancer: 'fil' };
  const a = f.dernierAgent;
  if (!a) return der ? { etat: 'en_cours', detail: 'démarre' } : { etat: 'fini', detail: '' };
  const st = statutFinTour(a);
  const recent = now - Date.parse(a.created_at) < SUITE_MAX_MS;
  if (st.suite && recent && der?.role !== 'user') return { etat: 'en_cours', detail: 'continue tout seul' };
  if (st.statut === 'echec') return { etat: 'echec', detail: 'Échec', relancer: 'fil' };
  // Arrêté par l’utilisateur (bouton Arrêter : « ⏹ Interrompu. » seul, sans cause) : c'est son choix, pas un échec.
  if (st.statut === 'interrompu' && !parse(a.meta).interrompu && !parse(a.meta).echec && /⏹ Interrompu\.\s*$/.test(String(a.content || ''))) return { etat: 'fini', detail: 'Arrêté par toi' };
  if (st.statut === 'interrompu') return { etat: 'echec', detail: 'Interrompu avant la fin', relancer: 'fil' };
  if (st.statut === 'pas_fini' && !st.suite) {
    if (der?.role === 'assistant' && finitParQuestion(a.content)) return { etat: 'attend', detail: 'Te pose une question', question: derniereLigne(a.content) };
    return { etat: 'fini', detail: 'Pas fini : à reprendre' };
  }
  if (der?.role === 'assistant' && finitParQuestion(a.content)) return { etat: 'attend', detail: 'Te pose une question', question: derniereLigne(a.content) };
  return { etat: 'fini', detail: '' };
}
// Dernière ligne utile (sans le bilan « Statut : … », qui n'est pas la question posée).
const derniereLigne = c => { const l = String(c || '').split('\n').map(l => l.replace(/^[\s>*_#-]+|[\s*_`]+$/g, '').trim()).filter(Boolean); while (l.length > 1 && BILAN.test(l.at(-1))) l.pop(); return (l.at(-1) || '').slice(0, 200); };

export function createRecents({ db, runner, orchestration = null }) {
  const R = db.raw || db;
  // Masquer des Récents (01/12, l’utilisateur : « il faut qu'on puisse dégager ce qu'on ne veut plus voir ») : une date sur le
  // fil, rien n'est supprimé ni archivé. Le fil revient tout seul s'il s'y passe quelque chose de nouveau après (nouveau
  // message, question, échec), et « Tout voir › Montrer les masqués » le remet à la main.
  try { R.exec(`ALTER TABLE threads ADD COLUMN recents_masque TEXT`); } catch {}
  const tous = (sql, ...a) => { try { return R.prepare(sql).all(...a); } catch { return []; } };
  const un = (sql, ...a) => { try { return R.prepare(sql).get(...a); } catch { return null; } };
  const cols = new Set(tous(`PRAGMA table_info(threads)`).map(c => c.name));
  const col = (c, def = 'NULL') => cols.has(c) ? `t.${c}` : `${def}`;

  /**
   * Liste des fils récents du compte. visible(project_id) : règles d'accès du serveur ; auteur : identifiant du compte.
   * Règle (précision de l’utilisateur, 30/11) : par défaut, seulement les conversations où LUI a écrit ; un fil où il n'a
   * jamais écrit (sous-fil lancé par un agent, tâche de routine, Pilote) n'apparaît que s'il attend sa réponse ou est en
   * échec récent, rattaché à son fil parent. agents = true (« Tout voir », case « fils des agents ») : tout.
   * { limite, q, etat, decalage, tout } : tout = vue complète paginée ; sinon la barre latérale.
   */
  function lister(visible = () => true, { auteur = 'proprio', limite = 15, q = '', etat = null, decalage = 0, tout = false, agents = false, masques = false, jours = 90, maintenant = Date.now() } = {}) {
    limite = Math.max(1, Math.min(200, Number(limite) || 15));
    decalage = Math.max(0, Number(decalage) || 0);
    const depuis = new Date(maintenant - jours * 86400e3).toISOString();
    const recent = h => new Date(maintenant - h * 3600e3).toISOString();
    const travaillent = new Set(runner?.running?.keys?.() || []);
    let file = new Set(); try { file = new Set((orchestration?.enFile?.() || []).map(r => r.thread_id)); } catch {}
    const demandes = new Map();
    for (const d of tous(`SELECT thread_id, type, titre FROM demandes WHERE statut = 'ouverte' AND thread_id IS NOT NULL ORDER BY id`)) {
      if (!demandes.has(d.thread_id)) demandes.set(d.thread_id, []); demandes.get(d.thread_id).push(d);
    }
    const vivants = new Set([...travaillent, ...file, ...demandes.keys()]);
    // Candidats : fils non archivés de projets non archivés, actifs depuis `jours` (ou vivants), avec leur dernier message
    // et « L’utilisateur y a-t-il écrit ? » (lectures d'index, jamais l'historique).
    const enPlus = [...vivants];
    const rows = tous(`SELECT t.id, t.project_id, t.title, t.kind, t.parent_thread_id, ${col('etat')} etat, ${col('incognito', '0')} incognito, ${col('vu_at')} vu_at, ${col('recents_masque')} recents_masque,
        t.created_at, t.updated_at, p.name projet,
        (SELECT m.id FROM messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) dernier_id,
        EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = t.id AND m.role = 'user' AND m.author = ?) ecrit
      FROM threads t JOIN projects p ON p.id = t.project_id
      WHERE t.archive = 0 AND COALESCE(p.archive, 0) = 0 AND (t.updated_at >= ?${enPlus.length ? ` OR t.id IN (${enPlus.map(() => '?').join(',')})` : ''})`, String(auteur || ''), depuis, ...enPlus);
    const sensibles = new Set(tous(`SELECT id FROM projects WHERE sensible = 1`).map(r => r.id));
    const parents = new Map(tous(`SELECT id, parent_id FROM projects`).map(r => [r.id, r.parent_id]));
    const sousSensible = pid => { let p = pid, n = 0; while (p && n++ < 30) { if (sensibles.has(p)) return true; p = parents.get(p); } return false; };
    const msg = R.prepare(`SELECT id, role, author, content, meta, created_at FROM messages WHERE id = ?`);
    const derAgent = R.prepare(`SELECT id, content, meta, created_at FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1`);
    const tacheDe = R.prepare(`SELECT id, etat, verdict FROM tasks WHERE thread_id = ? ORDER BY id DESC LIMIT 1`);
    const titres = new Map();
    const titreDe = id => { if (!titres.has(id)) titres.set(id, un(`SELECT title, kind, project_id FROM threads WHERE id = ?`, id)); return titres.get(id); };
    const nomFil = t => t.kind === 'coordinateur' ? (t.project_id === 'jacquard' ? 'Conversation principale' : `Pilote · ${t.projet}`) : t.title;

    const filtre = String(q || '').trim().toLowerCase();
    const liste = [];
    for (const t of rows) {
      if (!visible(t.project_id)) continue;
      if (!t.dernier_id && !vivants.has(t.id)) continue;               // fil vide (Pilote jamais utilisé) : rien à montrer
      if (filtre && !`${nomFil(t)} ${t.projet}`.toLowerCase().includes(filtre)) continue;
      const dernier = t.dernier_id ? msg.get(t.dernier_id) : null;
      const activite = dernier?.created_at || t.updated_at || t.created_at;
      // Masqué, et rien de neuf depuis : hors de la liste (sauf « Montrer les masqués »). Un fil au travail n'est jamais caché.
      const cache = !!t.recents_masque && String(t.recents_masque) >= String(activite) && !travaillent.has(t.id);
      if (cache && !masques) continue;
      liste.push({ t, dernier, activite, cache });
    }
    liste.sort((a, b) => String(b.activite).localeCompare(String(a.activite)));

    const calculer = ({ t, dernier, activite, cache }) => {
      const agent = dernier?.role === 'assistant' ? dernier : derAgent.get(t.id);
      const tache = t.kind === 'tache' ? tacheDe.get(t.id) : null;
      const travaille = travaillent.has(t.id), enFile = file.has(t.id) || !!runner?.attenteDe?.(t.id)?.length;
      const e = etatDuFil({ travaille, enFile, demandes: demandes.get(t.id) || [],
        tache, etatFil: t.etat, dernier, dernierAgent: agent, auteur, maintenant });
      let statut = e.etat;
      if (!travaille) {
        if (enFile) statut = 'file';
        else if (t.etat === 'budget_atteint') statut = 'budget';
        else if (['pause_filet', 'pause'].includes(t.etat)) statut = 'pause';
        else if (tache?.etat === 'bloque' && e.detail === 'Tâche bloquée : ton avis') statut = estQuotaTache(tache) ? 'quota' : 'bloque';
        else if (e.etat === 'en_cours' && tache?.etat === 'verification') statut = 'verification';
        else if (e.etat === 'en_cours' && tache?.etat !== 'en_cours') statut = 'file';
        else if (e.etat === 'fini' && e.detail === 'Arrêté par toi') statut = 'arrete';
        else if (e.etat === 'fini' && (e.detail === 'Pas fini : à reprendre' || (agent && (!t.vu_at || t.vu_at < agent.created_at)))) statut = 'a_relire';
      }
      const sens = sousSensible(t.project_id), prive = !!t.incognito || sens || !!db.filDeLigneePrivee?.(t);
      const parent = t.parent_thread_id ? titreDe(t.parent_thread_id) : null;
      return {
        id: t.id, project_id: t.project_id, projet: t.projet, titre: nomFil(t), kind: t.kind, de_proprio: !!t.ecrit,
        sous_fil: !!t.parent_thread_id, parent: parent ? { id: t.parent_thread_id, project_id: parent.project_id, titre: parent.kind === 'coordinateur' ? (parent.project_id === 'jacquard' ? 'Conversation principale' : 'Pilote') : parent.title } : null,
        etat: e.etat, statut, detail: e.detail, ...(e.question && !prive ? { question: String(e.question).slice(0, 200) } : {}),
        ...(e.relancer ? { relancer: e.relancer, ...(e.relancer === 'tache' && tache ? { tache: tache.id } : {}) } : {}),
        activite, non_lu: !!agent && e.etat !== 'en_cours' && (!t.vu_at || t.vu_at < agent.created_at),
        ...(prive ? { prive: true } : {}), ...(sens ? { sensible: true } : {}), ...(cache ? { masque: true } : {}),
      };
    };
    // Un fil où l’utilisateur n'a jamais écrit ne vaut d'être montré que s'il a besoin de lui : il attend sa réponse, ou il a
    // échoué récemment (3 jours). On ne calcule son état que s'il a une chance d'être dans ce cas.
    const peutConcerner = x => vivants.has(x.t.id) || x.t.kind === 'tache' || !!x.t.etat || String(x.activite) >= recent(72);
    const aMontrer = c => c.etat === 'attend' || (c.etat === 'echec' && String(c.activite) >= recent(72));
    const rang = Object.fromEntries(ETATS_RECENTS.map((k, i) => [k, i]));
    const compter = l => Object.fromEntries(ETATS_RECENTS.map(k => [k, l.filter(x => x.etat === k).length]));

    if (tout) {
      // Vue complète : état calculé pour les candidats (bornés), filtre d'état, pages.
      const calc = [];
      for (const x of liste.slice(0, 600)) {
        if (agents || x.t.ecrit) { calc.push(calculer(x)); continue; }
        if (!peutConcerner(x)) continue;
        const c = calculer(x); if (aMontrer(c)) calc.push(c);
      }
      const filtres = etat && ETATS_RECENTS.includes(etat) ? calc.filter(x => x.etat === etat) : calc;
      return { a: new Date(maintenant).toISOString(), total: filtres.length, compteurs: compter(calc), fils: filtres.slice(decalage, decalage + limite) };
    }
    // Barre latérale : les `limite` dernières conversations de l’utilisateur + les fils (même anciens, même lancés par un
    // agent) qui attendent sa réponse ou viennent d'échouer. Groupés par état, les plus récents d'abord.
    const choisis = []; let siens = 0;
    for (const x of liste.slice(0, 400)) {
      if (x.t.ecrit) {
        if (siens >= limite && !vivants.has(x.t.id) && !x.t.etat) continue;
        const c = calculer(x);
        if (siens < limite) { choisis.push(c); siens++; } else if (c.etat === 'attend' || c.etat === 'en_cours') choisis.push(c);
      } else if (peutConcerner(x)) {
        const c = calculer(x); if (aMontrer(c)) choisis.push(c);
      }
      if (choisis.length >= limite + 25) break;
    }
    // Barre de gauche : ordre chronologique (le plus récent en haut), plus par état (01/12).
    choisis.sort((a, b) => String(b.activite).localeCompare(String(a.activite)));
    return { a: new Date(maintenant).toISOString(), total: liste.length, compteurs: compter(choisis), fils: choisis };
  }

  /** Masque (ou remet, afficher = true) des fils dans les Récents. Seulement les fils visibles du compte. Rend le nombre. */
  function masquer(ids, visible = () => true, { afficher = false, maintenant = Date.now() } = {}) {
    let n = 0;
    const lire = R.prepare(`SELECT id, project_id FROM threads WHERE id = ?`);
    const maj = R.prepare(`UPDATE threads SET recents_masque = ? WHERE id = ?`);
    for (const id of [...new Set((Array.isArray(ids) ? ids : [ids]).map(String))].slice(0, 500)) {
      const t = lire.get(id); if (!t || !visible(t.project_id)) continue;
      maj.run(afficher ? null : new Date(maintenant).toISOString(), id); n++;
    }
    return n;
  }

  return { lister, masquer };
}
