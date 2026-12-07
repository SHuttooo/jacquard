// Outils de Jacquard appelables depuis du code (lot 2, 29/11 ; méthode « code execution with MCP » d'Anthropic). Première
// version, volontairement LIMITÉE : l'agent écrit un script JavaScript (Node) qui tourne dans le bac à sable (conteneur
// sans Internet ni secrets) et qui appelle des outils de Jacquard en LECTURE SEULE par l'objet global `jacquard` :
//     const r = await jacquard.outil('chercher_archive', { question: 'TP4 rapport' });
// Les gros résultats restent dans le script (filtrer, compter, croiser) ; seul ce que le script affiche (console.log)
// revient dans le contexte de l'agent, borné comme toute sortie d'outil.
//
// Pas de réseau entre le bac et Jacquard : un relais par FICHIERS dans un dossier jetable du projet
// (<projet>/.scripts-jacquard/<id>/), que le bac et Jacquard voient tous deux. Le script dépose req-<n>.json ; le serveur MCP
// de l'agent (server/mcp.mjs, même identité de fil et de projet que ses appels directs) exécute l'outil et répond
// rep-<n>.json. Le dossier est supprimé à la fin. Bornes : outils de SCRIPT_PERMIS seulement (lecture), 40 appels,
// 200 Ko par résultat. La commande lancée dans le bac (« node .scripts-jacquard/<id>/lanceur.mjs ») passe par l'outil
// executer du serveur : garde du bac (gardeBac), quotas, copie de sécurité, comme executer_code.
// Limites connues : un autre processus du bac (exécution simultanée d'un autre projet de l’utilisateur) pourrait déposer une
// demande dans ce dossier pendant le script ; il n'obtiendrait que ce que des outils de lecture rendent à n'importe quel
// agent de l’utilisateur (pas de mails, pas de privé N3, pas d'écriture).
import { mkdirSync, writeFileSync, readdirSync, readFileSync, renameSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

export const DOSSIER_SCRIPTS = '.scripts-jacquard';
// Lecture seule, sans données privées ni mails : ce qu'un script peut enchaîner sans carte de l’utilisateur.
export const SCRIPT_PERMIS = ['chercher_archive', 'lire_fil', 'lister_fils', 'lister_taches', 'lister_projets', 'fiche_projet', 'lire_contexte_projet',
  'lire_memoire', 'lire_skill', 'lire_instructions', 'chercher_lecons', 'lister_images', 'etat_chantiers', 'voir_attente', 'lire_boite', 'chercher_conversations', 'limites_delegation', 'lister_workflows'];
// Paramètres refusés même sur un outil permis (levée du masque privé, réservée aux routines).
const PARAMS_INTERDITS = { chercher_conversations: ['demander_acces_prive', 'tout_voir'] };
export const MAX_APPELS = 40, MAX_RESULTAT = 200 * 1024;

const lanceur = (permis, max) => `// Écrit par Jacquard pour ce script seulement (supprimé à la fin).
import { writeFileSync, renameSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const D = dirname(fileURLToPath(import.meta.url));
const PERMIS = ${JSON.stringify(permis)};
let n = 0;
const pause = ms => new Promise(r => setTimeout(r, ms));
globalThis.jacquard = Object.freeze({
  outils: PERMIS,
  async outil(nom, args = {}) {
    nom = String(nom || '').replace(/^mcp__jacquard__/, '');
    if (!PERMIS.includes(nom)) throw new Error('outil non permis dans un script : ' + nom + ' (permis : ' + PERMIS.join(', ') + ')');
    const k = ++n;
    if (k > ${max}) throw new Error('trop d\\'appels d\\'outils dans ce script (${max} au plus)');
    const f = join(D, 'req-' + k + '.json');
    writeFileSync(f + '.tmp', JSON.stringify({ n: k, outil: nom, args }));
    renameSync(f + '.tmp', f);
    const rep = join(D, 'rep-' + k + '.json');
    const t0 = Date.now();
    while (!existsSync(rep)) { if (Date.now() - t0 > 180000) throw new Error('pas de réponse de Jacquard pour ' + nom); await pause(40); }
    const r = JSON.parse(readFileSync(rep, 'utf8'));
    try { rmSync(rep, { force: true }); } catch {}
    if (r.erreur) throw new Error(nom + ' : ' + r.erreur);
    return r.resultat;
  },
});
try { await import('./script.mjs'); }
catch (e) { console.error('Erreur du script :', e && e.stack || e); process.exitCode = 1; }
`;

/** Prépare le dossier du script dans le projet. Rend { id, dossier, commande } (commande relative au projet). */
export function preparerScript(dossierProjet, code, { permis = SCRIPT_PERMIS, max = MAX_APPELS } = {}) {
  if (!dossierProjet || !existsSync(dossierProjet)) throw new Error('dossier du projet inconnu : script impossible ici');
  const src = String(code || '');
  if (!src.trim()) throw new Error('code vide');
  if (src.length > 60000) throw new Error('script trop long (60 000 caractères au plus)');
  const id = `${Date.now().toString(36)}-${randomBytes(6).toString('hex')}`;
  const dossier = join(dossierProjet, DOSSIER_SCRIPTS, id);
  mkdirSync(dossier, { recursive: true });
  writeFileSync(join(dossier, 'script.mjs'), src);
  writeFileSync(join(dossier, 'lanceur.mjs'), lanceur(permis, max));
  return { id, dossier, commande: `node ${DOSSIER_SCRIPTS}/${id}/lanceur.mjs` };
}

/**
 * Relais : surveille le dossier et répond aux demandes du script. executer(nom, args) appelle l'outil (même chemin que
 * l'appel direct de l'agent). Rend { arreter: () => Promise, appels: [{ outil, ok, ms }] }.
 */
export function relais(dossier, executer, { permis = SCRIPT_PERMIS, max = MAX_APPELS, periodeMs = 60 } = {}) {
  const appels = [], enCours = new Set();
  let fini = false;
  const repondre = (k, o) => { const f = join(dossier, `rep-${k}.json`); try { writeFileSync(f + '.tmp', JSON.stringify(o)); renameSync(f + '.tmp', f); } catch {} };
  async function traiter(nomFichier) {
    const pris = join(dossier, nomFichier + '.pris');
    try { renameSync(join(dossier, nomFichier), pris); } catch { return; }
    let req; try { req = JSON.parse(readFileSync(pris, 'utf8')); } catch { return; }
    const k = Number(req.n) || 0, t0 = Date.now();
    const outil = String(req.outil || '');
    try {
      if (!k) throw new Error('demande illisible');
      if (appels.length >= max) throw new Error(`trop d'appels (${max} au plus)`);
      if (!permis.includes(outil)) throw new Error(`outil non permis dans un script : ${outil}`);
      const args = req.args && typeof req.args === 'object' && !Array.isArray(req.args) ? { ...req.args } : {};
      for (const p of PARAMS_INTERDITS[outil] || []) if (p in args) throw new Error(`paramètre ${p} interdit dans un script`);
      appels.push({ outil, ok: null, ms: 0 });
      const i = appels.length - 1;
      const r = await executer(outil, args);
      let resultat = r;
      const taille = Buffer.byteLength(typeof r === 'string' ? r : JSON.stringify(r ?? null), 'utf8');
      if (taille > MAX_RESULTAT) resultat = { tronque: true, taille_octets: taille, debut: (typeof r === 'string' ? r : JSON.stringify(r)).slice(0, MAX_RESULTAT / 2) };
      appels[i] = { outil, ok: true, ms: Date.now() - t0 };
      repondre(k, { resultat });
    } catch (e) {
      const i = appels.findLastIndex(a => a.outil === outil && a.ok === null);
      if (i >= 0) appels[i] = { outil, ok: false, ms: Date.now() - t0 };
      repondre(k, { erreur: String(e?.message || e).slice(0, 2000) });
    }
  }
  const tour = () => {
    if (fini) return;
    let noms = [];
    try { noms = readdirSync(dossier).filter(f => /^req-\d+\.json$/.test(f)); } catch {}
    for (const f of noms) { const p = traiter(f).finally(() => enCours.delete(p)); enCours.add(p); }
  };
  const minuteur = setInterval(tour, periodeMs);
  minuteur.unref?.();
  return {
    appels,
    async arreter() { tour(); await Promise.allSettled([...enCours]); fini = true; clearInterval(minuteur); },
  };
}

export function nettoyer(dossier) { try { rmSync(dossier, { recursive: true, force: true }); } catch {} }

/** Texte rendu à l'agent : sortie du script (bornée ensuite par borneSortie) et bilan des appels. */
export function compteRendu(r, appels) {
  const o = r || {};
  if (o.en_attente) return `Script NON exécuté : la commande attend l'accord de l’utilisateur (${o.demande || ''}). ${o.info || ''}`.trim();
  if (o.error) return `Script non exécuté : ${o.error}`;
  const bilan = appels.length ? `${appels.length} appel(s) d'outils : ${Object.entries(appels.reduce((m, a) => (m[a.outil] = (m[a.outil] || 0) + 1, m), {})).map(([k, v]) => `${k}×${v}`).join(', ')}${appels.some(a => !a.ok) ? ` (${appels.filter(a => !a.ok).length} en erreur)` : ''}` : 'aucun appel d’outil';
  return [`Code de sortie ${o.code ?? '?'}${o.hors_delai ? ' (délai dépassé)' : ''} · ${bilan}${o.duree_ms != null ? ` · ${Math.round(o.duree_ms / 100) / 10} s` : ''}`,
    o.sortie ? `--- sortie ---\n${o.sortie}` : '(aucune sortie : affiche le résultat avec console.log)',
    o.erreurs ? `--- erreurs ---\n${o.erreurs}` : ''].filter(Boolean).join('\n');
}
