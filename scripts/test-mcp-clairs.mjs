// « Tous les MCP clairs dès le début » (consigne de l’utilisateur, nuit du 30/11) : pour CHAQUE profil d'outils et CHAQUE rôle de
// la bibliothèque, le serveur MCP jacquard (server/mcp.mjs) est lancé comme le fait le runner, et on contrôle ce que l'agent
// voit au premier tour :
//   - tools/list répond, sans doublon, et l'outil de permission (demander_permission) n'a jamais disparu ;
//   - chaque outil : nom simple, description compréhensible (ni vide ni tronquée), schéma JSON valide (objet, propriétés
//     typées et décrites, « required » ⊂ propriétés, aucun mot-clé inconnu) ;
//   - chaque outil listé est APPELABLE : un appel sans ses arguments obligatoires rend une erreur claire qui nomme l'argument
//     (jamais « outil inconnu », jamais un plantage) ;
//   - chaque nom d'outil promis par un rôle (outils_jacquard) existe vraiment.
// Sans modèle ni réseau : rapide, à lancer à chaque lot. Le même contrôle avec de vrais agents : banc réel, scénario « outils ».
import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chargerRoles, PROFILS, TOUJOURS } from '../server/roles.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) ok++; else { ko++; console.log('ÉCHEC', n, i ? '— ' + String(i).slice(0, 400) : ''); } };

function client(env) {
  const p = spawn(process.execPath, [join(ROOT, 'server', 'mcp.mjs')], { env: { ...process.env, JACQUARD_URL: 'http://127.0.0.1:9', JACQUARD_TOKEN: 'x', JACQUARD_PROJECT: 'jacquard', JACQUARD_THREAD: 'test', ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = ''; const att = new Map(); let n = 0;
  p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); att.get(m.id)?.(m); } catch {} } });
  const req = (method, params = {}) => new Promise((ok_, ko_) => { const id = ++n; const t = setTimeout(() => ko_(new Error(`délai ${method}`)), 15000); att.set(id, m => { clearTimeout(t); ok_(m); }); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  return { req, fin: () => p.kill() };
}

const EVIDENTS = new Set(['titre', 'texte', 'max', 'limite', 'objet', 'cc', 'description', 'nom', 'id', 'requete', 'recherche', 'question', 'raison', 'message', 'commande', 'projet', 'fil', 'lieu', 'notes', 'email', 'telephone', 'organisation', 'contenu', 'video_id', 'playlist_id', 'dossier_id', 'chemin', 'numero', 'liste', 'modele', 'corps']);
const MOTS_SCHEMA = new Set(['type', 'properties', 'required', 'description', 'items', 'enum', 'default', 'minimum', 'maximum', 'minItems', 'maxItems', 'minLength', 'maxLength', 'additionalProperties', 'oneOf', 'anyOf', 'pattern', 'format', 'examples', 'const']);
const TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']);
function schemaOk(s, chemin = '') {
  const pb = [];
  if (!s || typeof s !== 'object') return ['schéma absent'];
  for (const k of Object.keys(s)) if (!MOTS_SCHEMA.has(k)) pb.push(`${chemin}: mot-clé inconnu « ${k} »`);
  const ty = Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];
  for (const t of ty) if (!TYPES.has(t)) pb.push(`${chemin}: type inconnu « ${t} »`);
  if (!ty.length && !s.enum && !s.oneOf && !s.anyOf && !s.const) pb.push(`${chemin}: sans type`);
  if (s.properties) for (const [k, v] of Object.entries(s.properties)) pb.push(...schemaOk(v, `${chemin}.${k}`));
  if (s.items) pb.push(...schemaOk(s.items, `${chemin}[]`));
  if (s.required) { if (!Array.isArray(s.required)) pb.push(`${chemin}: required n'est pas une liste`); else for (const r of s.required) if (!s.properties?.[r]) pb.push(`${chemin}: « ${r} » requis mais pas décrit`); }
  return pb;
}

async function verifier(nom, env) {
  const c = client(env);
  try {
    await c.req('initialize', { protocolVersion: '2025-06-18' });
    const l = (await c.req('tools/list')).result?.tools || [];
    check(`${nom} : tools/list répond`, l.length > 0, JSON.stringify(l).slice(0, 200));
    const noms = l.map(t => t.name);
    check(`${nom} : pas d'outil en double`, new Set(noms).size === noms.length, noms.filter((x, i) => noms.indexOf(x) !== i).join(','));
    for (const t of l) {
      check(`${nom}/${t.name} : nom simple`, /^[a-z][a-z0-9_]{1,63}$/.test(t.name), t.name);
      const d = String(t.description || '');
      check(`${nom}/${t.name} : description compréhensible`, d.length >= 25 && d.length <= 4000 && !/undefined|TODO|\[object/.test(d), d.slice(0, 120));
      const s = t.inputSchema;
      check(`${nom}/${t.name} : schéma d'entrée objet`, s?.type === 'object', JSON.stringify(s).slice(0, 120));
      const pb = schemaOk(s, t.name);
      check(`${nom}/${t.name} : schéma JSON valide`, !pb.length, pb.join(' ; '));
      // Argument au nom évident (titre, texte, max…) : la description est facultative ; les autres doivent dire ce qu'on attend.
      // demander_permission : schéma imposé par Claude Code (outil de permission), pas par Jacquard.
      if (t.name !== 'demander_permission') for (const [k, v] of Object.entries(s?.properties || {})) if (!EVIDENTS.has(k)) check(`${nom}/${t.name}.${k} : argument décrit`, String(v.description || '').length >= 3 || !!v.enum, JSON.stringify(v).slice(0, 100));
      // Appel sans ses arguments obligatoires : erreur claire qui nomme l'argument (et jamais « outil inconnu »).
      if (s?.required?.length) {
        const r = (await c.req('tools/call', { name: t.name, arguments: {} })).result || {};
        const txt = (r.content || []).map(x => x.text).join(' ');
        check(`${nom}/${t.name} : appel incomplet → erreur claire`, r.isError && !/outil inconnu/.test(txt) && s.required.some(a => txt.includes(a)), txt.slice(0, 200));
      }
    }
    return noms;
  } catch (e) { check(`${nom} : serveur MCP joignable`, false, e.message); return []; }
  finally { c.fin(); }
}

const tous = new Set();
for (const prof of [...PROFILS, 'patron', 'coordination']) {
  const noms = await verifier(`profil ${prof}`, { JACQUARD_ROLE: prof });
  noms.forEach(n => tous.add(n));
}
// Catalogue complet (outils différés compris) : mode « complet ».
const complet = new Set(await verifier('catalogue complet', { JACQUARD_OUTILS_MODE: 'complet' }));
const { roles = [], erreurs = [] } = chargerRoles(ROOT) || {};
check('Bibliothèque : aucun rôle en erreur', !erreurs.length, JSON.stringify(erreurs).slice(0, 300));
check('Bibliothèque de rôles chargée', roles.length >= 10, roles.length);
for (const r of roles) {
  const prof = r.droits?.profil || 'fil';
  const env = { JACQUARD_ROLE: prof, JACQUARD_ROLE_OUTILS: (r.droits?.outils_jacquard || []).join(','), JACQUARD_ROLE_RETIRES: (r.droits?.outils_jacquard_retires || []).join(',') };
  for (const o of r.droits?.outils_jacquard || []) check(`rôle ${r.id} : l'outil promis « ${o} » existe`, complet.has(o) || tous.has(o) || TOUJOURS.includes(o), o);
  await verifier(`rôle ${r.id}`, env);
  // Fil sous Jacquard (patron, ou conversation principale) avec ce rôle : Claude Code y utilise demander_permission comme
  // outil de permission ; s'il manque, le fil plante au premier accord (bug du 30/11).
  for (const cadre of ['patron', 'coordination', 'plan']) {
    const n2 = await verifier(`rôle ${r.id} sous Jacquard (${cadre})`, { ...env, JACQUARD_ROLE: cadre });
    check(`rôle ${r.id} sous Jacquard (${cadre}) : demander_permission toujours là`, n2.includes('demander_permission'), n2.join(','));
  }
}
console.log(`\n${ok} / ${ok + ko} contrôles OK`);
process.exit(ko ? 1 : 0);
