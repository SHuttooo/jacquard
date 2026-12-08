// Exécutants interchangeables (axe A13) : une seule interface — lancer / etat / arreter / journal — quel que soit
// l'endroit où la commande tourne (bac à sable du NAS, PC de l’utilisateur, processus local, cloud plus tard).
// Le choix se fait par capacités demandées (config/executeurs.yaml), avec repli sur le suivant si l'un ne répond pas.
// Ce module n'autorise rien : le garde et la carte d'accord passent AVANT (index.mjs, outil executer_code).
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { tmpdir, platform } from 'node:os';
import YAML from 'yaml';

const CAPACITES = ['gpu', 'blender', 'docker', 'internet', 'donnees_sensibles', 'isolation', 'ros2', 'cuda', 'rocm'];
export const OS = ['windows', 'ubuntu', 'linux'];
const borne = s => s.length > 60000 ? s.slice(0, 20000) + '\n…\n' + s.slice(-40000) : s;

// ---------- Types d'exécutants ----------
// Chaque type rend { disponible(), demarrer(tache, travail) } ; le registre commun gère état, journal et arrêt.
const TYPES = {
  // Bac à sable HTTP (server/bac-a-sable.mjs) : conteneur sans Internet ni connexions.
  'bac-a-sable': (e, env) => {
    const url = e.url || env[e.url_env || 'JACQUARD_BAC_URL'], jeton = e.jeton || env[e.jeton_env || 'JACQUARD_BAC_JETON'] || '';
    return {
      // Contrôle /sante (07/12) : 8 s (NAS chargé : 3 s faisait tomber le bac à tort), un 2e essai, l'échec tracé.
      disponible: async () => {
        if (!url) return false;
        let raison = '';
        for (let essai = 1; essai <= 2; essai++) {
          try { const r = await fetch(`${url}/sante`, { signal: AbortSignal.timeout(8000) }); if (r.ok) return true; raison = `HTTP ${r.status}`; }
          catch (err) { raison = err?.name === 'TimeoutError' ? 'pas de réponse en 8 s' : String(err?.message || err); }
        }
        console.error(`executeurs : bac à sable indisponible (${url}/sante, 2 essais) : ${raison}`);
        return false;
      },
      async demarrer(t, w) {
        const ac = new AbortController(); w.arreter = () => ac.abort();
        const r = await fetch(`${url}/executer`, { method: 'POST', signal: ac.signal, headers: { 'content-type': 'application/json', 'x-bac-jeton': jeton }, body: JSON.stringify({ projet: t.projet, dossier: t.dossier || '.', commande: t.commande, delai_s: t.delai_s }) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || `bac à sable : HTTP ${r.status}`);
        return j;
      },
    };
  },
  // Processus direct sur la machine de l'instance, dans le dossier du projet, environnement réduit (aucune variable
  // de Jacquard ni de compte). Pas d'isolation : désactivé pour les agents par défaut.
  local: (e, env) => {
    const racine = e.racine || env.JACQUARD_EXEC_RACINE;
    return {
      disponible: async () => !!racine && existsSync(racine),
      demarrer: (t, w) => new Promise((ok, ko) => {
        const R = resolve(racine), cwd = resolve(R, String(t.projet || ''), String(t.dossier || '.'));
        const rel = relative(R, cwd);
        if (!rel || rel.startsWith('..') || isAbsolute(rel) || !existsSync(cwd)) return ko(new Error('dossier hors des projets'));
        const t0 = Date.now(), delai = Math.min(Math.max(Number(t.delai_s) || 120, 5), 900) * 1000;
        const home = join(tmpdir(), 'jacquard-exec-home');
        const c = spawn('sh', ['-c', t.commande], { cwd, env: { PATH: env.PATH || env.Path, HOME: home, USERPROFILE: home, LANG: 'C.UTF-8', CI: '1', SystemRoot: env.SystemRoot }, stdio: ['ignore', 'pipe', 'pipe'], detached: platform() !== 'win32', windowsHide: true });
        let sortie = '', erreurs = '', hors = false;
        c.stdout.on('data', d => { sortie = borne(sortie + d); w.journal = sortie; });
        c.stderr.on('data', d => { erreurs = borne(erreurs + d); });
        const tuer = () => { try { platform() === 'win32' ? spawn('taskkill', ['/pid', String(c.pid), '/T', '/F']) : process.kill(-c.pid, 'SIGKILL'); } catch {} };
        w.arreter = tuer;
        const m = setTimeout(() => { hors = true; tuer(); }, delai);
        c.on('error', e2 => { clearTimeout(m); ko(e2); });
        c.on('close', (code, signal) => { clearTimeout(m); ok({ code, signal, duree_ms: Date.now() - t0, sortie, erreurs, hors_delai: hors }); });
      }),
    };
  },
  // PC de l’utilisateur : file pc_travaux (l'appli du PC vient chercher le travail autorisé). Fonction fournie par index.mjs.
  'pc-agent': (e, env, deps) => ({
    disponible: async () => !!deps.pc && deps.pc.disponible(e),
    demarrer: (t, w) => deps.pc.executer({ ...t, dossier_pc: t.dossier_pc || e.dossier }, w), // dossier par défaut propre au système
  }),
  cloud: () => ({ disponible: async () => false, demarrer: async () => { throw new Error('exécutant cloud pas encore branché'); } }),
};

export function lireExecuteurs(root, fichier = join(root, 'config', 'executeurs.yaml')) {
  const y = existsSync(fichier) ? (YAML.parse(readFileSync(fichier, 'utf8')) || {}) : {};
  return (y.executeurs || []).map(e => {
    if (!TYPES[e.type]) throw new Error(`executeurs.yaml : type inconnu « ${e.type} » (${e.id})`);
    for (const k of Object.keys(e.capacites || {})) if (!CAPACITES.includes(k)) throw new Error(`executeurs.yaml : capacité inconnue « ${k} » (${e.id})`);
    if (e.os && !OS.includes(e.os)) throw new Error(`executeurs.yaml : os inconnu « ${e.os} » (${e.id})`);
    return { priorite: 5, actif: true, ...e, capacites: { ...Object.fromEntries(CAPACITES.map(c => [c, false])), ...(e.capacites || {}) } };
  });
}

// Commande écrite pour un shell Linux/POSIX (boucle for…do…done, $( ), chemins /mnt/…, ~/…) : jamais sur un exécutant
// Windows (oral d'anglais du 01/12 : « for i in …; do cp /mnt/nas/… » envoyé au PC Windows, échec PowerShell).
export const estShellPosix = c => { const t = String(c || ''); return /\bfor\s+\w+\s+in\b[\s\S]*?;\s*do\b|\bdone\s*(;|$)|\$\(|(^|[\s"'=])\/(mnt|home|volume1|tmp|app)\/|(^|\s)~\/|\|\s*(grep|xargs|awk|sed|head|tail)\b/m.test(t); };

export function createExecuteurs({ root, liste = null, machine = null, env = process.env, deps = {} } = {}) {
  const defs = (liste || lireExecuteurs(root)).filter(e => !e.machines || !machine || e.machines.includes(machine));
  const impl = Object.fromEntries(defs.map(e => [e.id, TYPES[e.type](e, env, deps)]));
  const travaux = new Map();

  // Candidats : actifs, avec toutes les capacités demandées, par priorité. `besoins` : ['gpu', 'blender', …].
  // `os` : système exigé par le projet (environnement.yaml) ; `os_prefere` : à priorité égale, celui-là d'abord.
  function candidats({ besoins = [], sensible = false, exclure = [], os = null, os_prefere = null } = {}) {
    for (const b of besoins) if (!CAPACITES.includes(b)) throw new Error(`capacité inconnue : ${b}`);
    const osOk = e => !os || os === 'indifferent' || !e.os || e.os === os || (os === 'linux' && e.os === 'ubuntu');
    return defs.filter(e => e.actif !== false && !exclure.includes(e.id) && besoins.every(b => e.capacites[b]) && (!sensible || e.capacites.donnees_sensibles) && osOk(e))
      .sort((a, b) => (a.priorite - b.priorite) || (os_prefere ? (a.os === os_prefere ? 0 : 1) - (b.os === os_prefere ? 0 : 1) : 0));
  }
  async function choisir(o = {}) {
    const essais = [];
    for (const e of candidats(o)) { if (await impl[e.id].disponible()) return { executeur: e, essais }; essais.push(`${e.id} indisponible`); }
    return { executeur: null, essais };
  }

  // lancer → id ; la tâche tourne en arrière-plan. Repli : si l'exécutant choisi échoue à démarrer, on essaie le suivant.
  async function lancer(tache, o = {}) {
    const id = `x-${randomBytes(6).toString('hex')}`;
    const w = { id, statut: 'choix', executeur: null, journal: '', debut: new Date().toISOString(), essais: [], commande: String(tache?.commande || '').slice(0, 300), fil: tache?.fil || o.fil || null };
    travaux.set(id, w);
    const dejà = [];
    const sansWindows = !o.os && estShellPosix(tache?.commande) ? defs.filter(e => e.os === 'windows').map(e => e.id) : [];
    const tenter = async () => {
      const { executeur, essais } = await choisir({ ...o, exclure: [...(o.exclure || []), ...dejà, ...sansWindows] });
      w.essais.push(...essais);
      if (!executeur) { w.statut = 'aucun_executeur'; w.erreur = `aucun exécutant disponible pour ${JSON.stringify(o.besoins || [])}${w.essais.length ? ' (' + w.essais.join(', ') + ')' : ''}${sansWindows.length ? ' — commande écrite pour Linux : jamais sur le PC Windows ; fais-la côté NAS (outils de fichiers Read/Write/Glob, ou bac à sable) ou réécris-la en PowerShell avec os: windows' : ''}`; return; }
      w.executeur = executeur.id; w.statut = 'en_cours';
      try { w.resultat = await impl[executeur.id].demarrer(tache, w); w.statut = w.arrete ? 'arrete' : 'fini'; w.journal = w.resultat?.sortie ?? w.journal; }
      catch (err) {
        if (w.arrete) { w.statut = 'arrete'; return; }
        w.essais.push(`${executeur.id} : ${err.message}`); dejà.push(executeur.id);
        if (o.repli !== false) return tenter();
        w.statut = 'erreur'; w.erreur = err.message;
      }
    };
    w.promesse = tenter().finally(() => { w.fin = new Date().toISOString(); });
    return id;
  }
  const etat = id => { const w = travaux.get(id); if (!w) return null; const { promesse, arreter, ...pub } = w; return { ...pub, resultat: w.resultat ? { code: w.resultat.code, duree_ms: w.resultat.duree_ms, hors_delai: w.resultat.hors_delai, statut: w.resultat.statut } : undefined }; };
  const journal = id => { const w = travaux.get(id); return w ? (w.resultat ? `${w.resultat.sortie || ''}${w.resultat.erreurs ? '\n[erreurs]\n' + w.resultat.erreurs : ''}` : w.journal) : null; };
  function arreter(id) { const w = travaux.get(id); if (!w || w.fin) return false; w.arrete = true; try { w.arreter?.(); } catch {} return true; }
  // Raccourci : lancer et attendre le résultat complet.
  async function executer(tache, o = {}) { const id = await lancer(tache, o); await travaux.get(id).promesse; const w = travaux.get(id); return { id, executeur: w.executeur, statut: w.statut, erreur: w.erreur, essais: w.essais, ...(w.resultat || {}) }; }

  // Panneau « En cours » : travaux pas encore finis.
  const enCours = () => [...travaux.values()].filter(w => !w.fin).map(w => ({ id: w.id, statut: w.statut, executeur: w.executeur, commande: w.commande, fil: w.fil, debut: w.debut }));
  return { enCours, liste: () => defs.map(({ id, nom, type, priorite, actif, capacites, os, machine_physique }) => ({ id, nom, type, priorite, actif: actif !== false, capacites, os: os || null, machine_physique: machine_physique || null })), candidats, choisir, lancer, etat, arreter, journal, executer };
}
