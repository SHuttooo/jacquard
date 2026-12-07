// Barre de gauche modifiable (27/11, demande de l’utilisateur : « tout doit être modifiable ») : ordre des entrées choisi en
// glissant-déposant, gardé par personne côté serveur (le même sur le PC, le téléphone et l'appli), et déplacement d'un
// projet dans un autre. Rien n'est supprimé : l'ordre n'est qu'une préférence d'affichage, un déplacement se défait en
// redéplaçant.
//
// Ordre enregistré (JSON, une ligne par personne) :
//   nav      : ['manager', 'carte', …]                 entrées du haut (Manager, Architecture, Base…)
//   onglets  : ['conv', 'taches', …]                    onglets du haut de la vue (Conversation, Tâches…)
//   epingles : ['astrolab', …]                           projets épinglés
//   projets  : { '<projet parent>': ['<id>', …] }       sous-projets de chaque projet
//   fils     : { '<projet>': ['<id de fil>', …] }        fils de chaque projet (le Pilote reste toujours en tête)
//   menu     : 2                                       version du menu de gauche (2 = liste avec libellés, 01/12)
//   nav_masques : ['bourse', …]                          icônes du haut masquées (01/12) ; le module reste dans « ⋯ »,
//                                                        la palette (Ctrl+K) et son adresse
//   nav_manuel  : true                                   épingles changées à la main (punaise, case, remise à zéro) :
//                                                        aucune migration automatique n'y touche plus (01/12)

const ID = /^[\w:.-]{1,80}$/;
const MAX_LISTE = 500, MAX_CLES = 300, MAX_OCTETS = 200_000;

function liste(v) {
  if (!Array.isArray(v)) return [];
  const vu = new Set();
  return v.filter(x => typeof x === 'string' && ID.test(x) && !vu.has(x) && vu.add(x)).slice(0, MAX_LISTE);
}
function carte(v) {
  const o = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return o;
  for (const [k, l] of Object.entries(v).slice(0, MAX_CLES)) if (ID.test(k)) { const x = liste(l); if (x.length) o[k] = x; }
  return o;
}
// Ne garde que ce qui a la bonne forme : l'interface ne peut rien glisser d'autre dans la base.
export function nettoyerOrdre(b = {}) {
  return { menu: Number.isInteger(b.menu) && b.menu >= 0 && b.menu < 100 ? b.menu : 0, nav: liste(b.nav), nav_masques: liste(b.nav_masques), nav_manuel: b.nav_manuel === true, onglets: liste(b.onglets), epingles: liste(b.epingles), projets: carte(b.projets), fils: carte(b.fils) };
}

export function creerOrdreBarre(db) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS ordre_barre (user_id TEXT PRIMARY KEY, data TEXT NOT NULL, at TEXT NOT NULL)`);
  return {
    lire(uid) {
      const r = db.raw.prepare(`SELECT data, at FROM ordre_barre WHERE user_id = ?`).get(uid);
      if (!r) return { ordre: nettoyerOrdre(), at: null };
      let o = {}; try { o = JSON.parse(r.data); } catch {}
      return { ordre: nettoyerOrdre(o), at: r.at };
    },
    ecrire(uid, b) {
      const ordre = nettoyerOrdre(b);
      const data = JSON.stringify(ordre);
      if (data.length > MAX_OCTETS) throw Object.assign(new Error('ordre trop grand'), { status: 413 });
      const at = new Date().toISOString();
      db.raw.prepare(`INSERT OR REPLACE INTO ordre_barre(user_id, data, at) VALUES (?, ?, ?)`).run(uid, data, at);
      return { ordre, at };
    },
  };
}

// Déplacer un projet sous un autre parent. Refusé : Jacquard lui-même, « Jacquard — évolution », un projet dans lui-même
// ou dans un de ses descendants (boucle), un parent archivé ou inconnu, un projet ou parent d'une autre personne.
// Le dossier du projet ne bouge pas (il dépend de son identifiant, pas de sa place dans l'arbre).
export function deplacerProjet(db, { id, parent_id, peut = () => true }) {
  const err = (m, status = 400) => Object.assign(new Error(m), { status });
  const p = db.getProject(id), cible = db.getProject(parent_id);
  if (!p || !peut(p.id)) throw err('projet introuvable', 404);
  if (!cible || cible.archive || !peut(cible.id)) throw err('projet de destination introuvable', 404);
  if (!p.parent_id) throw err('Jacquard reste tout en haut');
  if (p.id === 'jacquard-next') throw err('« Jacquard — évolution » reste sous Jacquard');
  if (cible.id === p.id) throw err('un projet ne peut pas aller dans lui-même');
  for (let x = cible; x; x = x.parent_id ? db.getProject(x.parent_id) : null) if (x.id === p.id) throw err(`« ${cible.name} » est déjà sous « ${p.name} »`);
  if (p.parent_id === cible.id) return { projet: p, avant: p.parent_id, inchange: true };
  if ((p.owner_id ?? null) !== (cible.owner_id ?? null)) throw err('ce projet appartient à une autre personne', 403);
  const avant = p.parent_id;
  return { projet: db.updateProject(p.id, { parent_id: cible.id }), avant };
}
