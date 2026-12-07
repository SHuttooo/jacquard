// Messagerie unifiée (30/11) : tâches automatiques. Elles LISENT, RÉSUMENT, PRÉPARENT ; elles n'envoient JAMAIS.
// - Exécutées par le serveur, en code (pas de modèle d'IA) : le contenu d'un message ne peut donc rien « ordonner ».
// - Seuls les types de REGLES_TYPES existent ; toute autre action (envoyer, transférer, répondre…) est refusée à la création.
// - Le résultat reste dans la page Messagerie (onglet Résumés) ; la notification éventuelle ne contient AUCUN contenu de
//   message (« 3 conversations attendent une réponse »), ni nom pour une conversation N3.
// - Rien n'est créé dans la table « envois » : aucun brouillon, aucune carte d'envoi n'est fabriqué par une tâche.
import { RESEAUX, detecterInjection } from './messages-modele.mjs';

// Un titre vient de l'extérieur (nom de groupe, objet de mail) : s'il ressemble à une consigne, il n'est pas recopié.
const titreSur = t => (detecterInjection(t).length ? '[titre suspect masqué]' : String(t || '').replace(/\s+/g, ' ').slice(0, 80));

export const REGLES_TYPES = {
  resume_non_repondus: { nom: 'Résumé des conversations à répondre', params: { heure: '19:00', jours_max: 30 } },
  rappel_sans_reponse: { nom: 'Rappel : sans réponse depuis N jours', params: { jours: 3, heure: '09:00' } },
  etiqueter_contact: { nom: 'Ranger un contact (niveau)', params: { contact: '', niveau: 'N1' } },
};
const INTERDIT = /envo|send|transf|forward|r[ée]pon|reply|supprim|delete|publi|post|partag|share|ex[ée]cut|lance|run|t[ée]l[ée]charg|download|ouvr|open/i;

export function validerRegle({ nom, type, params = {}, actif = true } = {}) {
  if (!REGLES_TYPES[type]) throw new Error(`tâche inconnue « ${String(type).slice(0, 40)} » : seules ${Object.keys(REGLES_TYPES).join(', ')} existent (lire, résumer, ranger ; jamais envoyer)`);
  const p = { ...REGLES_TYPES[type].params };
  const inconnus = Object.keys(params || {}).filter(k => !(k in p));
  if (inconnus.length) throw new Error(`${inconnus.some(k => INTERDIT.test(k) || INTERDIT.test(String(params[k]))) ? 'une tâche automatique ne peut ni envoyer, ni répondre, ni transférer, ni ouvrir quoi que ce soit' : 'réglage inconnu'} (${inconnus.join(', ').slice(0, 80)})`);
  for (const k of Object.keys(p)) if (params[k] !== undefined) p[k] = typeof p[k] === 'number' ? Math.max(0, Math.min(365, Number(params[k]) || 0)) : String(params[k]).slice(0, 100);
  if (p.heure && !/^([01]\d|2[0-3]):[0-5]\d$/.test(p.heure)) throw new Error('heure : HH:MM');
  if (p.niveau && !['N1', 'N2', 'N3'].includes(p.niveau)) throw new Error('niveau : N1, N2 ou N3');
  return { nom: String(nom || REGLES_TYPES[type].nom).slice(0, 120), type, params: p, actif: !!actif };
}

const heureParis = d => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
const jourParis = d => new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' }).format(d);
const age = (iso, n) => (iso ? Math.floor((n - new Date(iso)) / 86400e3) : null);

export function creerTaches(boite, { maintenant = () => new Date(), notifier = () => {} } = {}) {
  const db = boite.db;
  const lire = () => db.prepare('SELECT * FROM regles ORDER BY id').all().map(r => ({ ...r, params: JSON.parse(r.params || '{}'), actif: !!r.actif }));
  function creer(b) { const r = validerRegle(b); const x = db.prepare('INSERT INTO regles (nom, type, params, actif, cree_le) VALUES (?, ?, ?, ?, ?)').run(r.nom, r.type, JSON.stringify(r.params), r.actif ? 1 : 0, maintenant().toISOString()); boite.journaliser('regle_creee', { id: Number(x.lastInsertRowid), type: r.type }); return lire().find(y => y.id === Number(x.lastInsertRowid)); }
  function modifier(id, b) { const ex = lire().find(r => r.id === Number(id)); if (!ex) throw new Error('tâche introuvable'); const r = validerRegle({ ...ex, ...b, params: { ...ex.params, ...(b.params || {}) } }); db.prepare('UPDATE regles SET nom = ?, params = ?, actif = ? WHERE id = ?').run(r.nom, JSON.stringify(r.params), r.actif ? 1 : 0, ex.id); return lire().find(y => y.id === ex.id); }
  function retirer(id) { db.prepare('DELETE FROM regles WHERE id = ?').run(Number(id)); }

  // Une exécution : texte composé par du code, à partir des MÉTADONNÉES (réseau, contact, date, nombre) ; pas d'extrait de
  // message (un extrait pourrait contenir une consigne piégée lue plus tard par un agent qui ouvrirait le résumé).
  function executer(regle) {
    const n = maintenant();
    let titre = '', lignes = [], donnees = {};
    if (regle.type === 'resume_non_repondus' || regle.type === 'rappel_sans_reponse') {
      const seuil = regle.type === 'rappel_sans_reponse' ? regle.params.jours : 0;
      const l = db.prepare('SELECT * FROM conversations WHERE a_repondre = 1 ORDER BY dernier').all()
        .filter(c => { const a = age(c.dernier, n); return a == null || (a >= seuil && (regle.type !== 'resume_non_repondus' || a <= (regle.params.jours_max || 30))); });
      const privees = l.filter(c => c.niveau === 'N3');
      const visibles = l.filter(c => c.niveau !== 'N3');
      titre = regle.type === 'rappel_sans_reponse' ? `${l.length} conversation(s) sans réponse depuis ${seuil} jour(s) ou plus` : `${l.length} conversation(s) attendent ta réponse`;
      const parReseau = {}; for (const c of l) parReseau[c.reseau] = (parReseau[c.reseau] || 0) + 1;
      lignes = [
        Object.entries(parReseau).map(([r, k]) => `${RESEAUX[r]?.nom || r} : ${k}`).join(' · '),
        ...visibles.slice(0, 30).map(c => `- ${RESEAUX[c.reseau]?.nom || c.reseau} · ${titreSur(c.titre)} · ${c.non_lus} non lu(s) · dernier message il y a ${age(c.dernier, n) ?? '?'} j${c.suspects ? ' · ⚠ message(s) suspect(s)' : ''}`),
        ...(privees.length ? [`- ${privees.length} conversation(s) privée(s) (N3), non nommée(s) ici`] : []),
      ].filter(Boolean);
      donnees = { convs: visibles.map(c => c.conv), n3: privees.length, par_reseau: parReseau };
      if (l.length) notifier({ titre: 'Messagerie', texte: titre, lien: '#/messagerie' }); // aucun contenu de message
    } else if (regle.type === 'etiqueter_contact') {
      const c = String(regle.params.contact || '').trim();
      const l = c ? db.prepare('SELECT conv FROM conversations WHERE (participants LIKE ? OR titre LIKE ?) AND (niveau_force IS NULL OR niveau_force != ?)').all(`%${c}%`, `%${c}%`, regle.params.niveau) : [];
      for (const x of l) boite.marquer(x.conv, { niveau: regle.params.niveau });
      titre = `${l.length} conversation(s) avec « ${c} » rangée(s) en ${regle.params.niveau}`;
      donnees = { convs: l.map(x => x.conv) };
    }
    const texte = [titre, ...lignes].join('\n');
    const r = db.prepare('INSERT INTO resumes (regle, quand, titre, texte, donnees) VALUES (?, ?, ?, ?, ?)').run(regle.id ?? null, n.toISOString(), titre, texte, JSON.stringify(donnees));
    if (regle.id != null) db.prepare('UPDATE regles SET derniere = ? WHERE id = ?').run(n.toISOString(), regle.id);
    boite.journaliser('tache', { regle: regle.id ?? null, type: regle.type });
    return { id: Number(r.lastInsertRowid), titre, texte, donnees };
  }
  // Appelée toutes les quelques minutes : chaque règle active passe une fois par jour, à son heure (Paris).
  function tourner() {
    const n = maintenant(), h = heureParis(n), j = jourParis(n), faits = [];
    for (const r of lire().filter(x => x.actif)) {
      const heure = r.params.heure || '00:00';
      if (h < heure) continue;
      if (r.derniere && jourParis(new Date(r.derniere)) === j) continue;
      try { faits.push(executer(r)); } catch (e) { boite.journaliser('tache_erreur', { regle: r.id, erreur: e.message }); }
    }
    return faits;
  }
  const resumes = (k = 20) => db.prepare('SELECT * FROM resumes ORDER BY id DESC LIMIT ?').all(k).map(r => ({ ...r, donnees: JSON.parse(r.donnees || '{}') }));
  return { lire, creer, modifier, retirer, executer, tourner, resumes };
}
