import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { lancer, tuerArbre } from '../server/providers/proc.mjs';
import { prevolParcoursCode, envBancCode, argumentsCliBanc, controlerProfilBanc } from './prevol-parcours-code.mjs';
import { armerPermisCode, MODELE_BANC_CODE } from '../server/permis-parcours-code.mjs';
import { mesurerParcours, validerRelecture } from './parcours-code-mesure.mjs';

const AIDE = `node scripts/parcours-code-reel.mjs --instantane <checkout figé> --base <copie SQLite de cet instantané> --url http://127.0.0.1:<port du banc> --commit <SHA complet de la tâche> --sortie <dossier hors dépôt accessible au serveur>
Démarrer le serveur isolé avec JACQUARD_TEST_DIR, JACQUARD_BANC_11=1 et JACQUARD_TEST_CODEX pointant vers le binaire du banc. Options obligatoires : --binaire-cli <exécutable absolu> et --profil-cli <profil isolé, sans config/plugins/skills>. Le prévol natif ne lance aucun modèle.
Les deux exécutants utilisent le même Codex Sol et le même effort (par défaut medium). --sandbox-windows mxc sélectionne le sandbox officiel de session sur les deux transports du banc Windows ; le serveur doit annoncer la même sélection via JACQUARD_BANC_WINDOWS_SANDBOX=mxc. --depot désigne le dépôt de la tâche (par défaut l'instantané). --ordre cli ou jacquard fixe le premier passage. --sortie-serveur traduit le dossier de sortie si le banc le monte sous un autre chemin. --sessions-cli et --sessions-jacquard permettent d'indiquer les dossiers sessions des CLI. JACQUARD_BANC_COOKIE fournit au besoin la session de l'instance d'essai.
Après relecture des deux diffs, utiliser --rapport <rapport.json> --diff-cli <SHA256> --diff-jacquard <SHA256> --avis <constats>. Les arbres et les preuves restent dans le dossier du rapport.`;

async function traceSession(dossier, id) {
  if (!/^[\da-f-]{36}$/i.test(id || '')) throw new Error('Identifiant de session Codex absent ou invalide.');
  // Parcourir uniquement les noms des deux derniers jours (calendriers local et UTC).
  // Lire exclusivement les champs de mesure du fichier de cette nouvelle session.
  const jours = new Set();
  for (const t of [Date.now(), Date.now() - 86400e3]) {
    const d = new Date(t);
    jours.add(d.toISOString().slice(0, 10));
    jours.add([d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'));
  }
  for (const jour of jours) {
    const dir = join(dossier, ...jour.split('-'));
    if (!existsSync(dir)) continue;
    const nom = readdirSync(dir).find(n => n.startsWith('rollout-') && n.endsWith('-' + id + '.jsonl'));
    if (!nom) continue;
    const lignes = createInterface({ input: createReadStream(join(dir, nom), 'utf8') });
    const selections = new Set();
    for await (const l of lignes) {
      if (!l.includes('turn_context')) continue;
      const o = JSON.parse(l);
      if (o.type !== 'turn_context') continue;
      const p = o.payload || {};
      selections.add(JSON.stringify([p.model, p.effort ?? p.collaboration_mode?.settings?.reasoning_effort, p.sandbox_policy?.type, p.approval_policy]));
    }
    if (selections.size === 1) {
      const [modele, effort, sandbox, approbation] = JSON.parse([...selections][0]);
      if (sandbox !== 'workspace-write') throw new Error('Le tour du banc ne confirme pas workspace-write : ' + String(sandbox));
      if (modele && effort) return { modele, effort, sandbox, approbation };
    }
  }
  throw new Error('Le journal de la session ne confirme pas un modèle et un effort uniques.');
}

export function apiLocale(adresse) {
  const u = new URL(adresse);
  if (!['http:', 'https:'].includes(u.protocol) || !['127.0.0.1', '[::1]', 'localhost'].includes(u.hostname)
      || !u.port || ['7777', '8444'].includes(u.port) || u.username || u.password || u.pathname !== '/' || u.search || u.hash) {
    throw new Error('URL locale avec le port dédié de l’instantané requise.');
  }
  return async (p, method = 'GET', body) => {
    // La copie synchrone des arbres peut durer au-delà du keep-alive du serveur.
    const headers = { 'x-jacquard-client': '1', 'content-type': 'application/json', connection: 'close' };
    if (process.env.JACQUARD_BANC_COOKIE) headers.cookie = process.env.JACQUARD_BANC_COOKIE;
    const r = await fetch(new URL(p, u), { method, headers, body: body && JSON.stringify(body),
      redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(method + ' ' + p + ' : HTTP ' + r.status);
    return r.json();
  };
}

function lancerDirect(bin, sessions, delai, profil) {
  return async ({ cwd, modele, effort, consigne }) => {
    controlerProfilBanc(profil);
    const enfant = lancer(bin, argumentsCliBanc({ modele, effort, cwd }), { cwd, env: envBancCode(profil), sansClesApi: true });
    const sortie = new Promise((ok, ko) => { enfant.once('error', ko); enfant.once('close', ok); });
    // Lire les événements de la tâche, sans enregistrer le contenu de la conversation.
    let session, termine = false, erreur = false;
    const timer = setTimeout(() => tuerArbre(enfant), delai);
    enfant.stderr.resume();
    enfant.stdin.on('error', () => { erreur = true; });
    const flux = (async () => {
      for await (const ligne of createInterface({ input: enfant.stdout })) {
        if (!ligne.trim()) continue;
        const ev = JSON.parse(ligne);
        if (ev.type === 'thread.started') session = ev.thread_id;
        if (ev.type === 'turn.completed') termine = true;
        if (ev.type === 'turn.failed' || ev.type === 'error') erreur = true;
      }
    })();
    enfant.stdin.end(consigne + '\n');
    try {
      const [code] = await Promise.all([sortie, flux]);
      if (code !== 0 || !termine || erreur) throw new Error('Codex CLI n’a pas confirmé le succès du tour.');
      return { ...(await traceSession(sessions, session)), session };
    } catch (e) {
      if (enfant.exitCode == null && enfant.signalCode == null) tuerArbre(enfant);
      await sortie.catch(() => {});
      throw e;
    } finally { clearTimeout(timer); }
  };
}

export async function mesurerReel(o) {
  for (const nom of ['instantane', 'base', 'url', 'commit', 'sortie']) if (!o[nom]) throw new Error('Option requise : --' + nom);
  const instantane = realpathSync(o.instantane);
  const shaServeur = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: instantane, encoding: 'utf8', windowsHide: true }).trim();
  const branche = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: instantane, encoding: 'utf8', windowsHide: true }).trim();
  if (branche !== 'HEAD') throw new Error('Le checkout du serveur doit être figé en HEAD détachée.');
  const modifs = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: instantane, encoding: 'utf8', windowsHide: true }).trim();
  if (modifs) throw new Error('Le code de l’instantané contient des modifications locales.');
  const dbPath = realpathSync(o.base);
  const relatif = relative(instantane, dbPath);
  if (!relatif || relatif.startsWith('..' + sep) || resolve(instantane, relatif) !== dbPath || /^[a-z]:|^[/\\]/i.test(relatif)) throw new Error('La base doit être la copie de travail de l’instantané.');
  const api = apiLocale(o.url);
  const version = await api('/api/version-en-service');
  if (version.commit !== shaServeur) throw new Error('L’API et le checkout de l’instantané annoncent des commits différents.');
  if (version.permis_parcours_11 !== true) throw new Error('Le serveur d’essai doit activer JACQUARD_BANC_11=1 avec JACQUARD_TEST_CODEX.');
  if (o['sandbox-windows']) {
    if (o['sandbox-windows'] !== 'mxc' || process.platform !== 'win32') throw new Error('Sélection Windows du banc : mxc uniquement.');
    if (version.sandbox_windows !== o['sandbox-windows']) throw new Error('La CLI et le serveur doivent sélectionner le même sandbox Windows du banc.');
    Object.assign(process.env, { JACQUARD_BANC_11: '1', JACQUARD_TEST_DIR: dirname(dbPath), JACQUARD_BANC_WINDOWS_SANDBOX: 'mxc' });
  }
  else if (version.sandbox_windows) throw new Error('La sélection du sandbox Windows du serveur doit être explicite dans la mesure.');
  const modele = MODELE_BANC_CODE, effort = o.effort || 'medium';
  if (!['low', 'medium', 'high', 'xhigh', 'max'].includes(effort)) throw new Error('Effort inconnu.');
  const delai = Number(o['delai-s'] || 1800) * 1000;
  if (!Number.isInteger(delai) || delai < 1000 || delai > 2147483647) throw new Error('Délai de test invalide.');
  if (o.ordre && !['cli','jacquard'].includes(o.ordre)) throw new Error('Ordre invalide.');
  const prevol = prevolParcoursCode({ binaire: o['binaire-cli'], profil: o['profil-cli'], travail: instantane });
  const sessions = join(prevol.profil, 'sessions'), bin = prevol.binaire;
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const tour = db.prepare('SELECT etat, provider, effort FROM tours WHERE thread_id=? ORDER BY id DESC LIMIT 1');
  const runs = db.prepare('SELECT provider, modele_exact, session_id, ok, duree_ms, ttft_ms, premier_evt FROM runs WHERE thread_id=? ORDER BY id');
  try {
    return await mesurerParcours({ depot: o.depot || instantane, commit: o.commit, sortie: o.sortie, modele, effort, reel: true,
      ordre: o.ordre === 'jacquard' ? ['jacquard','cli'] : ['cli','jacquard'],
      preparer: async (dossiers, rapport) => {
        rapport.instantane = shaServeur;
        rapport.prevol_cli = prevol;
        const nouv = await api('/api/projects', 'POST', { name: 'Banc code ' + basename(rapport.racine), kind: 'code', niveau: 'execution', architecture: 'solo', rediger: false });
        const projet = nouv.project?.id;
        if (!projet || !db.prepare('SELECT id FROM projects WHERE id=? AND name=? AND kind=?').get(projet, nouv.project.name, 'code')) throw new Error('Le projet témoin ne se trouve pas dans la copie SQLite.');
        const travail = o['sortie-serveur'] ? o['sortie-serveur'].replace(/[\\/]$/, '') + '/' + basename(rapport.racine) + '/jacquard' : dossiers.jacquard;
        await api('/api/projects/' + projet, 'PATCH', { dossiers: [{ chemin: travail, ecriture: true, base: true }] });
        const bases = JSON.parse(db.prepare('SELECT dossiers FROM projects WHERE id=?').get(projet).dossiers);
        if (!bases.some(b => b.base && b.chemin === travail)) throw new Error('Le fil ne travaillerait pas dans le checkout du banc.');
        const fil = await api('/api/threads', 'POST', { project_id: projet, niveau: 'execution', hors_pilote: true });
        if (!fil.id) throw new Error('Création du fil de code impossible.');
        return { fil: fil.id, cwd: travail };
      },
      commandeurs: {
        cli: lancerDirect(bin, o['sessions-cli'] || sessions, delai, prevol.profil),
        jacquard: async ({ consigne, contexte }) => {
          const id = contexte.fil;
          const fermer = armerPermisCode(dirname(dbPath), { fil: id, cwd: contexte.cwd, modele, effort, consigne });
          const fin = performance.now() + delai;
          try {
            await api('/api/threads/' + id + '/messages', 'POST', { text: consigne, sel: 'codex:' + modele, effort, origine: 'test' });
            while (performance.now() < fin) {
              const t = tour.get(id);
              if (t && t.etat !== 'en_cours') {
                if (t.etat !== 'fini' || t.provider !== 'codex' || t.effort !== effort) throw new Error('Fin du fil ou effort non conforme : ' + t.etat);
                const lignes = runs.all(id);
                const r = lignes[0];
                if (lignes.length !== 1 || r?.ok !== 1 || r.provider !== 'codex' || r.modele_exact !== modele) throw new Error('Le registre du fil ne confirme pas un unique tour Codex Sol réussi.');
                return { ...(await traceSession(o['sessions-jacquard'] || sessions, r.session_id)), fil: id, session: r.session_id,
                  duree_run_ms: r.duree_ms, premier_evenement_ms: r.ttft_ms, premier_evenement: r.premier_evt };
              }
              await pause(100);
            }
            throw new Error('Délai du parcours écoulé.');
          } catch (e) {
            await api('/api/threads/' + id + '/stop', 'POST', {});
            throw e;
          } finally { fermer(); }
        },
      },
    });
  } finally { db.close(); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const noms = ['instantane','base','url','commit','sortie','sortie-serveur','depot','effort','ordre','sessions-cli','sessions-jacquard','delai-s','rapport','diff-cli','diff-jacquard','avis','binaire-cli','profil-cli','sandbox-windows'];
    const options = Object.fromEntries(noms.map(n => [n, { type: 'string' }]));
    const { values: o } = parseArgs({ options: { ...options, help: { type: 'boolean' } } });
    if (o.help) console.log(AIDE);
    else {
      const r = o.rapport ? validerRelecture(o.rapport, { cli: o['diff-cli'], jacquard: o['diff-jacquard'], avis: o.avis }) : await mesurerReel(o);
      console.log(r.statut, join(r.racine, 'rapport.json'));
      if (r.erreur) console.error(r.erreur);
      if (!['vert','a_relire'].includes(r.statut)) process.exitCode = 1;
    }
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
