// Santé profonde (01/12/2026, audit Évolution, point E4) : /api/sante/profonde. /api/sante (appelé chaque minute) dit
// seulement « la base, l'interface et la config se lisent » ; un Jacquard peut répondre ok et ne plus savoir faire un tour.
// Ici, en plus : le serveur MCP de Jacquard démarre et liste ses outils, la file des tours avance, le Pilote Évolution et
// le chien de garde sont chargés, et un VRAI mini-tour d'agent (petit modèle, « réponds ok », 60 s au plus) aboutit.
// Le mini-tour coûte : au plus un toutes les 10 min, résultat gardé en cache (les appels entre-temps le relisent).
// Rend { ok, controles: { nom: { ok, detail } }, le } ; ok = tous les contrôles ok. Aucune donnée personnelle dans la réponse.
import { spawn } from 'node:child_process';

const court = (t, n = 160) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// Échec du mini-tour (02/12, demande du coordinateur) : seule une panne de la MACHINERIE de Jacquard rend ko (CLI introuvable
// ou qui plante au lancement, module manquant, droits). Quota épuisé, limite passagère, surcharge, panne ou lenteur du
// fournisseur, réponse inattendue : Jacquard lui-même va bien → ok avec etat « degrade » et la raison (maj.sh ne revient
// pas en arrière sur une version saine quand Claude est indisponible).
const RE_MACHINERIE = /ENOENT|EACCES|introuvable|not found|command not found|cannot find module|ERR_MODULE_NOT_FOUND|SyntaxError|ReferenceError|TypeError|spawn|plant[ée]|crash|mini-tour indisponible/i;
const RE_PASSAGER = /quota|limit|rate|\b429\b|overload|surcharg|usage|cr[ée]dit/i;   // fournisseur limité : jamais « machinerie »
/** Cause d'un échec du mini-tour : 'machinerie' (ko) ou 'fournisseur' (dégradé). Inconnue : fournisseur (pas de faux retour arrière). Pur. */
export function causeEchecTour(detail) {
  const d = String(detail || '');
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

/**
 * controles : { base, config, file, pilote, chien } fonctions synchrones → { ok, detail } (ou lèvent) ;
 * mcp() → Promise<{ ok, detail }> ; miniTour() → Promise<texte> (doit contenir « ok »).
 */
export function createSanteProfonde({ controles = {}, mcp = null, miniTour = null, intervalleTourMs = 10 * 60e3, delaiTourMs = 60e3, cacheMs = 30e3, maintenant = () => Date.now() }) {
  let tour = null, tourEnCours = null, dernier = null, enCours = null;
  const sur = (fn, nom) => { try { const r = fn(); return r && typeof r === 'object' && 'ok' in r ? { ok: !!r.ok, detail: court(r.detail || (r.ok ? 'ok' : 'ko')) } : { ok: !!r, detail: r ? 'ok' : 'ko' }; } catch (e) { return { ok: false, detail: `${nom} : ${court(e.message)}` }; } };
  async function faireTour() {
    if (!miniTour) return { ok: false, detail: 'mini-tour indisponible' };
    const t0 = maintenant();
    try {
      const texte = await Promise.race([miniTour(), new Promise((_, rej) => setTimeout(() => rej(new Error(`pas de réponse en ${Math.round(delaiTourMs / 1000)} s`)), delaiTourMs))]);
      const ok = /\bok\b/i.test(String(texte || ''));
      return { ok, detail: ok ? `réponse en ${Math.round((maintenant() - t0) / 100) / 10} s` : `réponse inattendue : ${court(texte, 80)}`, le: new Date(t0).toISOString() };
    } catch (e) { return { ok: false, detail: court(e.message), le: new Date(t0).toISOString() }; }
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
      const [m, t] = await Promise.all([
        mcp ? mcp().catch(e => ({ ok: false, detail: court(e.message) })) : Promise.resolve({ ok: false, detail: 'contrôle MCP indisponible' }),
        tourCache(),
      ]);
      c.mcp = { ok: !!m.ok, detail: court(m.detail) };
      const cause = t.ok ? null : causeEchecTour(t.detail);
      c.mini_tour = { ok: t.ok || cause === 'fournisseur', ...(cause === 'fournisseur' ? { etat: 'degrade', raison: `fournisseur du modèle indisponible ou limité : ${t.detail}` } : {}), detail: t.detail, le: t.le, ...(t.en_cache ? { en_cache: true } : {}) };
      const ok = Object.values(c).every(x => x.ok);
      const r = { ok, etat: !ok ? 'ko' : Object.values(c).some(x => x.etat === 'degrade') ? 'degrade' : 'ok', controles: c, le: new Date(maintenant()).toISOString() };
      dernier = { t: maintenant(), r };
      return r;
    })().finally(() => { enCours = null; });
    return enCours;
  }
  return { verifier, tourCache };
}
