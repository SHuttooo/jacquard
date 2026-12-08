// Bibliothèque parcourable (lot 7, 29/11) : rôles préconçus (server/roles.mjs) et skills de toutes origines — intégrées
// (plugin/ du code), de l’utilisateur (data/competences), automatiques (lot 6, « auto: true »), du projet et des dépôts —
// avec recherche par mot-clé et par rôle. Sert à l'interface (Réglages › Bibliothèque), à l'outil « bibliotheque » des
// agents et aux tests. Lecture seule : écrire une skill passe toujours par competences.ecrire / auto-amelioration.skill.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { chercherRoles } from './roles.mjs';
import { controlerSkill } from './auto-amelioration.mjs';
import { confAtelier } from './atelier-medias.mjs';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('..', import.meta.url));
/** Capacités de l'atelier (config/atelier.yaml) : par rôle et/ou par mots-clés. Pur hormis la lecture du fichier. */
export function chercherCapacites({ q = '', role = null, root = RACINE } = {}) {
  let l = confAtelier(root).capacites.map(c => ({ capacite: c.quoi, outil: c.outil, skill: c.skill || null, roles: c.roles || [], mots: c.mots || [] }));
  if (role) l = l.filter(c => c.roles.includes(role));
  const mots = sansAccents(q).split(/\s+/).filter(Boolean);
  if (!mots.length || role) return l;
  return l.filter(c => { const t = sansAccents(`${c.capacite} ${c.outil} ${c.mots.join(' ')} ${c.roles.join(' ')}`); return mots.some(w => t.includes(w)); });
}

const sansAccents = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export const ORIGINES = { integree: 'intégrée', auto: 'automatique', jacquard: 'de l’utilisateur', projet: 'du projet', depot: 'du dépôt', importe: 'importé' };
export const origineDe = k => k.importe ? 'importe' : k.auto ? 'auto' : k.portee === 'integree' ? 'integree' : k.portee === 'jacquard' ? 'jacquard' : k.portee === 'depot' ? 'depot' : 'projet';

/** Recherche dans des skills (nom, description, mots, rôles) ; tous les mots doivent figurer. Pur. */
export function chercherSkills(skills, { q = '', role = null, roleDef = null } = {}) {
  let l = skills;
  if (role) {
    const lies = new Set(roleDef?.skills || []);
    l = l.filter(k => lies.has(k.nom) || (k.roles || []).includes(role));
  }
  const mots = sansAccents(q).split(/\s+/).filter(Boolean);
  if (!mots.length) return l;
  return l.map(k => {
    const fort = sansAccents(`${k.nom} ${(k.mots || []).join(' ')} ${(k.roles || []).join(' ')}`), tout = `${fort} ${sansAccents(k.description)}`;
    const s = mots.reduce((n, w) => n + (tout.includes(w) ? (fort.includes(w) ? 2 : 1) : -100), 0);
    return [s, k];
  }).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).map(([, k]) => k);
}

/** Contrôles de sécurité (ceux des skills automatiques) sur chaque skill intégrée → [{ nom, raisons }] en échec. */
export function verifierSkillsIntegrees(root) {
  const d = join(root, 'plugin', 'skills');
  if (!existsSync(d)) return [];
  const out = [];
  for (const x of readdirSync(d, { withFileTypes: true })) {
    const f = join(d, x.name, 'SKILL.md');
    if (!x.isDirectory() || !existsSync(f)) continue;
    const t = readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
    const fm = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(t);
    const desc = fm && /^description:\s*(.*)$/m.exec(fm[1]);
    const c = controlerSkill({ nom: x.name, description: desc ? desc[1].trim() : '', corps: fm ? fm[2] : t });
    if (!c.ok) out.push({ nom: x.name, raisons: c.raisons });
  }
  return out;
}

// Skills vivants (30/11) : vivants (server/skills-vivants.mjs, facultatif) ajoute note, rang dans le groupe, usages,
// tendance ; sans mot-clé, la liste est triée par classement (sortis de la sélection en dernier).
export function createCatalogue({ competences, roles, vivants = null }) {
  // agent: true → seulement les skills et rôles ACTIFS (module « Skills et rôles ») ; sinon tout, marqué actif / statut.
  function skills(project_id = null, { trier = false, agent = false } = {}) {
    let l = []; try { l = competences.lister(project_id, { toutes: !agent }); } catch {}
    const out = l.map(k => ({ nom: k.nom, description: k.description, portee: k.portee, origine: origineDe(k), origine_nom: ORIGINES[origineDe(k)], roles: k.roles || [], mots: k.mots || [], modifiable: !!k.modifiable, ...(k.auto ? { auto: true } : {}),
      ...(k.categorie ? { categorie: k.categorie } : {}), ...(k.importe ? { source: k.source, licence: k.licence } : {}),
      ...(k.competences?.length ? { competences: k.competences } : {}), ...(k.moteur ? { moteur: k.moteur } : {}), ...(k.effort ? { effort: k.effort } : {}), actif: k.actif !== false, ...(k.statut ? { statut: k.statut } : {}), ...(k.maj_le ? { maj_le: k.maj_le } : {}) }));
    if (!vivants) return out;
    try { return vivants.enrichir(out, { trier }); } catch { return out; }
  }
  /** Rôles et skills, filtrés par mot-clé (q) et/ou par rôle. */
  // Sans limite donnée (Réglages › Bibliothèque, /api/bibliotheque) : tout le catalogue ; l outil des agents passe 20 ou 60.
  function chercher({ q = '', role = null, project_id = null, limite = 500, agent = false } = {}) {
    const { roles: tous0, erreurs } = roles.tous(project_id);
    const tous = agent ? tous0.filter(r => r.actif !== false) : tous0;
    const rd = role ? tous.find(r => r.id === role) || null : null;
    const ks = skills(project_id, { trier: true, agent });
    // Skills attachées à chaque rôle (liées dans role.yaml, ou qui citent le rôle dans leur en-tête).
    const lies = r => ks.filter(k => r.skills.includes(k.nom) || k.roles.includes(r.id)).map(k => k.nom);
    const rs = (role ? tous.filter(r => r.id === role) : chercherRoles(tous, q)).map(r => ({
      id: r.id, nom: r.nom, court: r.court, description: r.description, quand: r.quand, pas_quand: r.pas_quand || undefined,
      profil: r.droits.profil, niveau_max: r.droits.niveau_max || 'celui du fil', reseau: r.droits.reseau || 'celui du projet',
      outils_retires: r.droits.outils_natifs_retires, outils_jacquard: r.droits.outils_jacquard ? r.droits.outils_jacquard.length : 'profil entier',
      modele: r.modele, effort: r.effort, skills: lies(r), brief: r.brief, compte_rendu: r.compte_rendu, fin: r.fin, permanent: r.permanent || undefined,
      pour: r.pour, herite: r.herite || [], source: r.source, surcharge: r.surcharge || undefined, outils_jacquard_retires: r.droits.outils_jacquard_retires?.length ? r.droits.outils_jacquard_retires : undefined,
      competences: r.competences?.length ? r.competences : undefined, actif: r.actif !== false,
    }));
    let affectations = null; try { affectations = roles.affectations?.(project_id) || null; } catch {}
    return { affectations, roles: rs.slice(0, limite), outils: chercherCapacites({ q, role }), skills: chercherSkills(ks, { q: role ? '' : q, role, roleDef: rd }).slice(0, limite), total: { roles: tous.length, skills: ks.length }, erreurs: erreurs.length ? erreurs : undefined };
  }
  function role(id, project_id = null) {
    const r = roles.get(id, project_id); if (!r) return null;
    return { ...r, skills_lies: skills().filter(k => r.skills.includes(k.nom) || k.roles.includes(r.id)).map(k => k.nom) };
  }
  return { chercher, skills, role };
}
