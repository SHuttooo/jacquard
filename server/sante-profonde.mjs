// Santé profonde (01/12/2026, audit Évolution, point E4) : /api/sante/profonde. /api/sante (appelé chaque minute) dit
// seulement « la base, l'interface et la config se lisent » ; un Jacquard peut répondre ok et ne plus savoir faire un tour.
// Ici, en plus : le serveur MCP de Jacquard démarre et liste ses outils, la file des tours avance, le Pilote Évolution et
// le chien de garde sont chargés, et un VRAI mini-tour d'agent (petit modèle, « réponds ok », 60 s au plus) aboutit.
// Le mini-tour coûte : au plus un toutes les 10 min, résultat gardé en cache (les appels entre-temps le relisent).
// Rend { ok, controles: { nom: { ok, detail } }, le } ; ok = tous les contrôles ok. Aucune donnée personnelle dans la réponse.
import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { ipcNas } from './providers/client-codex-nas.mjs';
import { erreurMontageProc } from './fiabilite.mjs';

const court = (t, n = 160) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// Échec du mini-tour (02/12, demande du coordinateur) : seule une panne de la MACHINERIE de Jacquard rend ko (CLI introuvable
// ou qui plante au lancement, module manquant, droits). Quota épuisé, limite passagère, surcharge, panne ou lenteur du
// fournisseur, réponse inattendue : Jacquard lui-même va bien → ok avec etat « degrade » et la raison (maj.sh ne revient
// pas en arrière sur une version saine quand Claude est indisponible).
const RE_MACHINERIE = /ENOENT|EACCES|introuvable|not found|command not found|cannot find module|ERR_MODULE_NOT_FOUND|SyntaxError|ReferenceError|TypeError|spawn|plant[ée]|crash|mini-tour indisponible/i;
const RE_PASSAGER = /quota|limit|rate|\b429\b|overload|surcharg|usage|cr[ée]dit/i;   // fournisseur limité : jamais « machinerie »
/**
 * Cause d'un échec du mini-tour : 'machinerie' (ko), 'isolement' ou 'fournisseur' (dégradés). Inconnue : fournisseur.
 * Isolement (11/12) : le bac natif de Codex refuse /proc. maj.sh le contrôle à part (sonde native) et décide seul entre
 * livraison complète et conversationnelle ; le compter ici aussi rendait toute livraison conversationnelle impossible.
 */
export function causeEchecTour(detail) {
  const d = String(detail || '');
  if (/^Route conversationnelle Codex/.test(d) && !RE_PASSAGER.test(d)) return 'machinerie';
  if (erreurMontageProc(d)) return 'isolement';
  if (RE_MACHINERIE.test(d) && !RE_PASSAGER.test(d)) return 'machinerie';
  return 'fournisseur';
}

/** Le serveur MCP de Jacquard démarre-t-il et liste-t-il ses outils ? → { ok, detail, outils }. */
export function verifierMcp({ mcp, env = {}, node = process.execPath, delaiMs = 20000 }) {
  return new Promise(res => {
    let fini = false, buf = '', err = '';
    const p = spawn(node, [mcp], { env: { ...process.env, ...env, JACQUARD_OUTILS_MODE: 'differe' }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const finir = r => { if (fini) return; fini = true; clearTimeout(t); try { p.kill(); } catch {} res(r); };
    const t = setTimeout(() => finir({ ok: false, detail: `pas de réponse à tools/list en ${Math.round(delaiMs / 1000)} s` }), delaiMs);
    p.on('error', e => finir({ ok: false, detail: court(e.message) }));
    p.on('exit', c => finir({ ok: false, detail: `serveur MCP arrêté (code ${c}) ${court(err, 200)}` }));
    p.stderr.on('data', d => { err = (err + d).slice(-2000); });
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', d => {
      buf += d; const l = buf.split('\n'); buf = l.pop();
      for (const x of l) {
        let m; try { m = JSON.parse(x); } catch { continue; }
        if (m.id === 1) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
        if (m.id === 2) { const n = (m.result?.tools || []).length; finir(n ? { ok: true, detail: `${n} outil(s) listé(s)`, outils: n } : { ok: false, detail: court(m.error?.message || 'aucun outil listé') }); }
      }
    });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'jacquard-sante', version: '1' } } }) + '\n');
  });
}

// Un connect seul peut aboutir dans la file du noyau même si le service est figé.
// Attendre sa fermeture en réponse à EOF, sans envoyer de demande de tour.
function sondeSuperviseur(socket, delai) {
  return new Promise(resolve => {
    const client = connect(socket, () => client.end());
    const timer = setTimeout(() => finir(false), delai);
    function finir(ok) {
      clearTimeout(timer);
      client.destroy();
      resolve(ok);
    }
    client.once('error', () => finir(false));
    client.once('end', () => finir(true));
  });
}

/**
 * controles : { base, config, file, pilote, chien } fonctions synchrones → { ok, detail } (ou lèvent) ;
 * mcp() → Promise<{ ok, detail }> ; miniTour() → Promise<texte> (doit contenir « ok »).
 */
export function createSanteProfonde({ controles = {}, mcp = null, miniTour = null, intervalleTourMs = 10 * 60e3, delaiTourMs = 60e3, cacheMs = 30e3, maintenant = () => Date.now(),
  socketSuperviseur = process.platform === 'linux' && process.env.HOME === '/home/node' && !process.env.JACQUARD_TEST_DIR ? ipcNas + '/socket' : null,
  delaiSuperviseurMs = 1500, conversationCodexDemandee = () => false } = {}) {
  let tour = null, tourEnCours = null, dernier = null, enCours = null;
  const sur = (fn, nom) => { try { const r = fn(); return r && typeof r === 'object' && 'ok' in r ? { ok: !!r.ok, detail: court(r.detail || (r.ok ? 'ok' : 'ko')) } : { ok: !!r, detail: r ? 'ok' : 'ko' }; } catch (e) { return { ok: false, detail: `${nom} : ${court(e.message)}` }; } };
  async function faireTour() {
    if (!miniTour) return { ok: false, detail: 'mini-tour indisponible' };
    const t0 = maintenant();
    let minuterie;
    try {
      const prefixe = conversationCodexDemandee() ? 'Route conversationnelle Codex : ' : '';
      const texte = await Promise.race([miniTour(), new Promise((_, rej) => {
        minuterie = setTimeout(() => rej(new Error(`${prefixe}pas de réponse en ${Math.round(delaiTourMs / 1000)} s`)), delaiTourMs);
      })]);
      const ok = /\bok\b/i.test(String(texte || ''));
      return { ok, detail: ok ? `réponse en ${Math.round((maintenant() - t0) / 100) / 10} s` : `réponse inattendue : ${court(texte, 80)}`, le: new Date(t0).toISOString() };
    } catch (e) { return { ok: false, detail: court(e.message), le: new Date(t0).toISOString() }; }
    finally { clearTimeout(minuterie); }
  }
  /** Mini-tour : au plus un par intervalle ; les appels entre-temps rendent le dernier résultat (en_cache). */
  async function tourCache() {
    // Un échec n'est gardé qu'une minute (un premier tour raté juste après un redémarrage ne fait pas échouer 10 min).
    if (tour && maintenant() - Date.parse(tour.le) < (tour.ok ? intervalleTourMs : Math.min(intervalleTourMs, 60e3))) return { ...tour, en_cache: true };
    if (!tourEnCours) tourEnCours = faireTour().then(r => { tour = r; return r; }).finally(() => { tourEnCours = null; });
    return tourEnCours;
  }
  async function verifier() {
    if (dernier && maintenant() - dernier.t < cacheMs) return dernier.r;
    if (enCours) return enCours;
    enCours = (async () => {
      const c = {};
      for (const [nom, fn] of Object.entries(controles)) c[nom] = sur(fn, nom);
      const [m, t, actif] = await Promise.all([
        mcp ? mcp().catch(e => ({ ok: false, detail: court(e.message) })) : Promise.resolve({ ok: false, detail: 'contrôle MCP indisponible' }),
        tourCache(),
        socketSuperviseur ? sondeSuperviseur(socketSuperviseur, delaiSuperviseurMs) : null,
      ]);
      // Le dernier mini-tour peut encore être en cache quand le superviseur s'arrête.
      if (socketSuperviseur) c.superviseur_codex = actif
        ? { ok: true, detail: 'superviseur Codex actif' }
        : { ok: !conversationCodexDemandee(), detail: 'superviseur Codex arrêté — sur le NAS, lancer systemctl --user daemon-reload puis systemctl --user start superviseur-codex.service' };
      if (c.superviseur_codex && !actif) c.superviseur_codex.etat = c.superviseur_codex.ok ? 'degrade' : 'ko';
      c.mcp = { ok: !!m.ok, detail: court(m.detail) };
      const cause = t.ok ? null : causeEchecTour(t.detail);
      const raison = cause === 'fournisseur' ? `fournisseur du modèle indisponible ou limité : ${t.detail}`
        : cause === 'isolement' ? `commandes natives Codex indisponibles sur cette machine (sonde native séparée) : ${t.detail}` : null;
      c.mini_tour = { ok: t.ok || !!raison, ...(raison ? { etat: 'degrade', raison } : {}), detail: t.detail, le: t.le, ...(t.en_cache ? { en_cache: true } : {}) };
      const ok = Object.values(c).every(x => x.ok);
      const r = { ok, etat: !ok ? 'ko' : Object.values(c).some(x => x.etat === 'degrade') ? 'degrade' : 'ok', controles: c, le: new Date(maintenant()).toISOString() };
      dernier = { t: maintenant(), r };
      return r;
    })().finally(() => { enCours = null; });
    return enCours;
  }
  return { verifier, tourCache };
}
