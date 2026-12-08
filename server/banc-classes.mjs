// Évals en classes sur le banc réel (revue d'architecture, recommandation 11 ; amélioration autonome du 30/11).
// Chaque scénario du banc (scripts/banc-reel/robot.mjs) appartient à une CLASSE d'usage. Après chaque passage, lancer.sh
// ajoute une ligne à etat/banc-nuit/historique.jsonl (date, commit, réussite par scénario et par classe). On en tire :
//   - le taux de réussite par classe, nuit par nuit, et sa tendance (dernière nuit contre les nuits d'avant) ;
//   - la classe de stabilité de chaque scénario : « passe toujours » (100 % sur au moins 3 passages), « passe souvent »
//     (au moins 2 sur 3), « fragile » (moins) ;
//   - quelques lignes pour le point du matin (server/routines.mjs), sans appeler de modèle.
// Module pur (aucun accès réseau), utilisé par le robot, par lancer.sh (en ligne de commande) et par le serveur.
import { readFileSync, appendFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { METIERS } from './roles-juge.mjs';

export const CLASSES = {
  conversation: { nom: 'Conversation', scenarios: ['bonjour', 'pendant', 'interrompre', 'soir-tour', 'lot-e-fil', 'premier-mot', 'simu'] },
  accords: { nom: 'Accords et envois', scenarios: ['accord', 'envoi', 'boite'] },
  delegation: { nom: 'Délégation et rôles', scenarios: ['tp', 'roles', 'relancer', 'tout-arreter', 'parallele', 'chien', 'lot-e-reveil'] },
  donnees: { nom: 'Mails et données', scenarios: ['mails'] },
  modeles: { nom: 'Choix des modèles', scenarios: ['modeles'] },
  interface: { nom: 'Interface et téléphone', scenarios: ['pages', 'dictee', 'telephone', 'soir-reglages', 'soir-reactivite', 'soir-pj', 'soir-images', 'soir-panneau', 'soir-navigateur'] },
  // Classe « rôle » (#75, #78, 30/11) : réussite PAR RÔLE de la bibliothèque. Pas un scénario du robot : des
  // pseudo-scénarios « role:<id> » tirés des critères des scénarios qui font travailler des rôles (« roles », …),
  // un rôle réussi quand tous ses critères (dont le juge du métier, server/roles-juge.mjs) sont tenus.
  roles: { nom: 'Rôles (un par rôle)', scenarios: [], prefixe: 'role:' },
};
export const classeDe = id => (String(id).startsWith('role:') ? 'roles' : Object.keys(CLASSES).find(c => CLASSES[c].scenarios.includes(id)) || 'autres');

/** Réussite par rôle dans un scénario : critères nommés « <rôle> (…) : … » (scénario « roles » du robot). → { id: ok } */
export function resultatsParRole(scenario) {
  const par = {};
  for (const c of scenario?.criteres || []) {
    const m = /^([a-z][a-z0-9-]+) \(/.exec(String(c.nom || ''));
    if (!m || !METIERS[m[1]]) continue;
    par[m[1]] = (par[m[1]] ?? true) && !!c.ok;
  }
  return par;
}
const nomClasse = c => CLASSES[c]?.nom || 'Autres';

// Nuit d'un passage : un passage avant midi compte pour la nuit qui a commencé la veille (heure de Paris approchée, +1 h).
export const nuitDe = iso => new Date(Date.parse(iso) + 3600e3 - 12 * 3600e3).toISOString().slice(0, 10);

/** Résumé d'un passage (rapport.json du robot) : une ligne d'historique. */
export function resumerPassage(rapport, { commit = null } = {}) {
  const scenarios = {}, classes = {};
  const ajoute = (id, ok) => {
    scenarios[id] = !!ok;
    const c = classeDe(id);
    classes[c] = classes[c] || { ok: 0, total: 0 };
    classes[c].total++; if (ok) classes[c].ok++;
  };
  for (const s of rapport?.scenarios || []) {
    ajoute(s.id, s.ok);
    for (const [role, ok] of Object.entries(resultatsParRole(s))) if (!(`role:${role}` in scenarios)) ajoute(`role:${role}`, ok);
  }
  const l = Object.values(scenarios);
  return { debut: rapport?.debut || new Date().toISOString(), commit, total: l.length, reussis: l.filter(Boolean).length, scenarios, classes };
}

export function lireHistorique(fichier) {
  if (!existsSync(fichier)) return [];
  return readFileSync(fichier, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(x => x && x.debut && x.scenarios);
}
export function ajouterHistorique(fichier, ligne) {
  mkdirSync(dirname(fichier), { recursive: true });
  appendFileSync(fichier, JSON.stringify(ligne) + '\n');
}

const taux = (ok, total) => (total ? Math.round(100 * ok / total) : null);
function cumuler(passages) {
  const classes = {}, scenarios = {};
  for (const p of passages) {
    for (const [id, ok] of Object.entries(p.scenarios)) {
      const c = classeDe(id);
      classes[c] = classes[c] || { ok: 0, total: 0 }; classes[c].total++; if (ok) classes[c].ok++;
      scenarios[id] = scenarios[id] || { ok: 0, total: 0 }; scenarios[id].total++; if (ok) scenarios[id].ok++;
    }
  }
  for (const x of [...Object.values(classes), ...Object.values(scenarios)]) x.taux = taux(x.ok, x.total);
  return { classes, scenarios };
}
export const stabilite = s => (!s || s.total < 3 ? 'trop tôt' : s.ok === s.total ? 'passe toujours' : s.ok / s.total >= 2 / 3 ? 'passe souvent' : 'fragile');

/** Tendance : dernière nuit contre les `nuits` d'avant ; stabilité des scénarios sur les `nuits` + 1 dernières nuits. */
export function tendance(historique, { nuits = 7 } = {}) {
  const parNuit = new Map();
  for (const p of [...historique].sort((a, b) => a.debut.localeCompare(b.debut))) { const k = nuitDe(p.debut); parNuit.set(k, [...(parNuit.get(k) || []), p]); }
  const cles = [...parNuit.keys()];
  if (!cles.length) return null;
  const derniere = cles.at(-1), avant = cles.slice(-1 - nuits, -1);
  const d = cumuler(parNuit.get(derniere)), a = cumuler(avant.flatMap(k => parNuit.get(k)));
  const fenetre = cumuler(cles.slice(-1 - nuits).flatMap(k => parNuit.get(k)));
  const classes = Object.keys({ ...d.classes, ...a.classes }).map(c => {
    const t = d.classes[c]?.taux ?? null, t0 = a.classes[c]?.taux ?? null;
    const sens = t == null || t0 == null ? '' : t > t0 ? '↑' : t < t0 ? '↓' : '=';
    return { classe: c, nom: nomClasse(c), ok: d.classes[c]?.ok || 0, total: d.classes[c]?.total || 0, taux: t, avant: t0, sens };
  });
  const scenarios = Object.fromEntries(Object.entries(fenetre.scenarios).map(([id, s]) => [id, { ...s, classe: classeDe(id), stabilite: stabilite(s) }]));
  const pd = parNuit.get(derniere);
  return { nuit: derniere, passages: pd.length, reussis: pd.reduce((n, p) => n + p.reussis, 0), total: pd.reduce((n, p) => n + p.total, 0),
    commit: pd.at(-1).commit || null, fin: pd.at(-1).debut, nuits_avant: avant.length, classes, scenarios };
}

/** Lignes courtes pour le point du matin (ou null s'il n'y a rien de récent). */
export function texteTendance(t, { maintenant = Date.now(), fraicheurH = 36 } = {}) {
  if (!t || maintenant - Date.parse(t.fin) > fraicheurH * 3600e3) return null;
  const pct = x => (x == null ? '—' : `${x} %`);
  const cl = t.classes.filter(c => c.total).map(c => `${c.nom} ${pct(c.taux)}${c.sens && c.sens !== '=' ? ` ${c.sens} (avant ${pct(c.avant)})` : ''}`).join(' ; ');
  const fragiles = Object.entries(t.scenarios).filter(([, s]) => s.stabilite === 'fragile').map(([id]) => id);
  const souvent = Object.entries(t.scenarios).filter(([, s]) => s.stabilite === 'passe souvent').map(([id]) => id);
  const stab = [fragiles.length ? `fragiles : ${fragiles.join(', ')}` : '', souvent.length ? `passent souvent (pas toujours) : ${souvent.join(', ')}` : ''].filter(Boolean).join(' ; ');
  return [
    `Banc réel (nuit du ${t.nuit.slice(8, 10)}/${t.nuit.slice(5, 7)}, ${t.passages} passage${t.passages > 1 ? 's' : ''}${t.commit ? `, code ${t.commit}` : ''}) : ${t.reussis}/${t.total} scénarios réussis. Par classe : ${cl}.`,
    stab ? `Stabilité sur ${t.nuits_avant + 1} nuit(s) : ${stab}.` : '',
  ].filter(Boolean);
}

// ---------- Ligne de commande (lancer.sh, sur l'hôte NAS dans un conteneur jetable) ----------
//   node server/banc-classes.mjs ajouter <rapport.json> <historique.jsonl> [commit]
//   node server/banc-classes.mjs reconstruire <dossier banc-nuit> <historique.jsonl>   (passages déjà gardés, sans commit)
//   node server/banc-classes.mjs tendance <historique.jsonl>
if (process.argv[1] && /(^|[\\/])banc-classes\.mjs$/.test(process.argv[1])) {
  const [cmd, a, b, c] = process.argv.slice(2);
  if (cmd === 'ajouter') { const r = JSON.parse(readFileSync(a, 'utf8')); const l = resumerPassage(r, { commit: c || null }); ajouterHistorique(b, l); console.log(`historique : ${l.reussis}/${l.total} ajouté à ${b}`); }
  else if (cmd === 'reconstruire') {
    const deja = new Set(lireHistorique(b).map(x => x.debut));
    let n = 0;
    for (const d of readdirSync(a).filter(x => /^run-/.test(x)).sort()) {
      const f = join(a, d, 'sortie', 'rapport.json');
      if (!existsSync(f)) continue;
      let r; try { r = JSON.parse(readFileSync(f, 'utf8')); } catch { continue; }
      if (!r.scenarios?.length || deja.has(r.debut)) continue;
      ajouterHistorique(b, resumerPassage(r)); n++;
    }
    console.log(`historique : ${n} passage(s) repris`);
  } else if (cmd === 'tendance') { const t = tendance(lireHistorique(a)); console.log(JSON.stringify(t, null, 1)); console.log((texteTendance(t, { fraicheurH: 1e9 }) || []).join('\n')); }
  else { console.error('usage : ajouter <rapport> <historique> [commit] | reconstruire <dossier> <historique> | tendance <historique>'); process.exit(2); }
}
