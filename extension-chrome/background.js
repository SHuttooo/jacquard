// Extension « Jacquard » : relie ce Chrome au serveur Jacquard (attente longue en HTTPS, aucune porte ouverte sur le PC).
// Le serveur envoie une commande (voir, aller, infos, agir, defiler, onglet, fermer, retour) ; l'extension l'exécute
// SEULEMENT dans le groupe d'onglets « Jacquard » et rend le résultat. Interrupteur coupé : plus aucune requête.
import { GROUPE, bloque, PAIEMENT, champSecret } from './regles.js';
import { numeroter, infosElement, agirElement } from './pages.js';

const VERSION = chrome.runtime.getManifest().version;
let boucle = false, arret = null, motifs = [], dernierEtat = { erreur: null, vu: null };

const lire = () => chrome.storage.local.get({ serveur: '', jeton: '', actif: true });
const noter = async x => { dernierEtat = { ...dernierEtat, ...x }; await chrome.storage.session.set({ etat: dernierEtat }).catch(() => {}); };
const pause = ms => new Promise(r => setTimeout(r, ms));
const entetes = (c) => ({ 'content-type': 'application/json', 'x-jacquard-client': '1', 'x-chrome-jeton': c.jeton, 'x-chrome-actif': c.actif ? '1' : '0', 'x-chrome-version': VERSION, 'x-chrome-navigateur': (navigator.userAgentData?.brands || []).map(b => b.brand).find(b => /chrome|edge|brave/i.test(b)) || 'Chrome' });

// ---------- Groupe « Jacquard » ----------
async function groupe() { const g = await chrome.tabGroups.query({ title: GROUPE }); return g[0] || null; }
async function ongletsAgent() { const g = await groupe(); return g ? chrome.tabs.query({ groupId: g.id }) : []; }
async function ongletCourant(id) {
  const tabs = await ongletsAgent();
  if (id != null) { const t = tabs.find(x => x.id === Number(id)); if (!t) throw new Error(`onglet ${id} hors du groupe Jacquard (l’agent ne touche qu’à ce groupe)`); await chrome.storage.session.set({ courant: t.id }); return t; }
  const { courant } = await chrome.storage.session.get('courant');
  return tabs.find(x => x.id === courant) || tabs.find(x => x.active) || tabs[0] || null;
}
async function rangerDansGroupe(tabId) {
  const g = await groupe();
  if (g) await chrome.tabs.group({ tabIds: [tabId], groupId: g.id });
  else { const gid = await chrome.tabs.group({ tabIds: [tabId] }); await chrome.tabGroups.update(gid, { title: GROUPE, color: 'cyan' }); }
}
async function nouvelOnglet(url) {
  // En arrière-plan, sans voler le premier plan (L’utilisateur joue peut-être) : jamais active, jamais de fenêtre au premier plan.
  const g = await groupe();
  let windowId = g?.windowId;
  if (windowId == null) { try { windowId = (await chrome.windows.getLastFocused({ windowTypes: ['normal'] })).id; } catch {} }
  let t;
  if (windowId == null) { const w = await chrome.windows.create({ url, focused: false, state: 'minimized' }); t = w.tabs[0]; }
  else t = await chrome.tabs.create({ url, active: false, windowId });
  await rangerDansGroupe(t.id);
  await chrome.storage.session.set({ courant: t.id });
  return t;
}
function chargement(tabId, ms = 15000) {
  return new Promise(res => {
    const fin = () => { chrome.tabs.onUpdated.removeListener(ecoute); clearTimeout(t); setTimeout(res, 600); };
    const ecoute = (id, ch) => { if (id === tabId && ch.status === 'complete') fin(); };
    const t = setTimeout(fin, ms);
    chrome.tabs.onUpdated.addListener(ecoute);
    chrome.tabs.get(tabId).then(x => { if (x.status === 'complete') fin(); }).catch(fin);
  });
}
const verifier = tab => { const h = bloque(tab?.url || tab?.pendingUrl, motifs); if (h) throw Object.assign(new Error(`${h} : page interdite à l’agent`), { code: 403 }); };
async function dansPage(tabId, func, args = []) {
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, func, args, world: 'ISOLATED' });
  return r?.result;
}
async function liste(courantId) { return (await ongletsAgent()).map(t => ({ id: t.id, titre: (t.title || '').slice(0, 120), url: bloque(t.url, motifs) ? '' : (t.url || '').slice(0, 500), actif: t.id === courantId })); }
async function voir(tab) {
  verifier(tab);
  const v = await dansPage(tab.id, numeroter);
  verifier({ url: v?.url });
  return { ...v, onglet: tab.id, onglets: await liste(tab.id) };
}

// ---------- Commandes du serveur ----------
async function executer(c) {
  const a = c.args || {};
  switch (c.type) {
    case 'voir': { const t = await ongletCourant(a.onglet); if (!t) return { titre: '', url: '', texte: 'Aucun onglet dans le groupe Jacquard : ouvre une page avec navigateur_aller.', elements: [], onglets: [] }; return voir(t); }
    case 'aller': {
      if (bloque(a.url, motifs)) throw Object.assign(new Error(`${bloque(a.url, motifs)} : interdit à l’agent`), { code: 403 });
      let t = a.nouvel ? null : await ongletCourant(a.onglet);
      if (t) { await chrome.tabs.update(t.id, { url: a.url }); } else t = await nouvelOnglet(a.url);
      await chargement(t.id);
      return voir(await chrome.tabs.get(t.id));
    }
    case 'infos': {
      const t = await ongletCourant(a.onglet); if (!t) throw new Error('aucun onglet Jacquard');
      verifier(t);
      const i = await dansPage(t.id, infosElement, [a.n]);
      if (!i) throw Object.assign(new Error(`élément n° ${a.n} introuvable : appelle navigateur_voir pour renuméroter la page`), { code: 404 });
      return { ...i, onglet: t.id };
    }
    case 'agir': {
      const t = await ongletCourant(a.onglet); if (!t) throw new Error('aucun onglet Jacquard');
      verifier(t);
      const i = await dansPage(t.id, infosElement, [a.n]);
      if (i && a.action === 'taper' && champSecret(i)) throw Object.assign(new Error('champ secret : jamais tapé par un agent'), { code: 403 });
      if (i && a.action !== 'taper' && PAIEMENT.test(i.texte || '')) throw Object.assign(new Error('paiement : jamais par un agent'), { code: 403 });
      const r = await dansPage(t.id, agirElement, [{ action: a.action, n: a.n, texte: a.texte, touche: a.touche, attendu: a.attendu }]);
      if (r?.erreur) throw Object.assign(new Error(r.erreur), { code: 409 });
      await pause(700);
      return { ok: true, url: (await chrome.tabs.get(t.id)).url };
    }
    case 'defiler': { const t = await ongletCourant(a.onglet); if (!t) throw new Error('aucun onglet Jacquard'); verifier(t); await dansPage(t.id, dy => scrollBy(0, dy), [a.dy]); return { ok: true }; }
    case 'onglet': { const t = await ongletCourant(a.onglet); return voir(t); }
    case 'retour': { const t = await ongletCourant(a.onglet); if (!t) throw new Error('aucun onglet Jacquard'); await chrome.tabs.goBack(t.id).catch(() => {}); await chargement(t.id, 8000); return voir(await chrome.tabs.get(t.id)); }
    case 'fermer': { const t = await ongletCourant(a.onglet); if (!t) throw new Error('aucun onglet Jacquard'); await chrome.tabs.remove(t.id); return { ok: true, ferme: t.id }; }
    default: throw new Error(`commande inconnue : ${c.type}`);
  }
}

// ---------- Boucle d'attente ----------
async function tourner() {
  if (boucle) return; boucle = true;
  const garde = setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 20000); // garde le service worker éveillé
  let attente = 1000;
  try {
    for (;;) {
      const c = await lire();
      if (!c.serveur || !c.jeton || !c.actif) {
        // Coupé : on prévient le serveur une fois (les agents reçoivent « coupé ») puis on s'arrête.
        if (c.serveur && c.jeton) await fetch(`${c.serveur}/api/chrome/ext/attente?attente=1`, { headers: entetes(c) }).catch(() => {});
        await noter({ erreur: null }); break;
      }
      let r;
      arret = new AbortController();
      try { r = await fetch(`${c.serveur}/api/chrome/ext/attente?attente=25`, { headers: entetes(c), cache: 'no-store', signal: arret.signal }); }
      catch (e) { if (e.name === 'AbortError') continue; await noter({ erreur: `serveur injoignable (${e.message}) : Tailscale allumé ?` }); await pause(attente); attente = Math.min(60000, attente * 2); continue; }
      if (r.status === 403) { const j = await r.json().catch(() => ({})); await noter({ erreur: j.error || 'refusé par le serveur' }); if (j.delie) await chrome.storage.local.set({ jeton: '' }); break; }
      if (!r.ok) { await noter({ erreur: `serveur : erreur ${r.status}` }); await pause(attente); attente = Math.min(60000, attente * 2); continue; }
      attente = 1000;
      const j = await r.json().catch(() => ({}));
      if (Array.isArray(j.motifs)) motifs = j.motifs;
      await noter({ erreur: null, vu: new Date().toISOString() });
      if (!j.commande) continue;
      const cmd = j.commande;
      let rep;
      try { rep = { id: cmd.id, ok: true, resultat: await executer(cmd) }; }
      catch (e) { rep = { id: cmd.id, ok: false, erreur: e.message, code: e.code || 400 }; }
      await fetch(`${c.serveur}/api/chrome/ext/reponse`, { method: 'POST', headers: entetes(c), body: JSON.stringify(rep) }).catch(() => {});
    }
  } finally { clearInterval(garde); boucle = false; }
}

// Réveils : démarrage de Chrome, installation, alarme chaque minute (si le service worker a été arrêté), réglage changé.
chrome.runtime.onStartup.addListener(tourner);
chrome.runtime.onInstalled.addListener(() => { chrome.alarms.create('jacquard', { periodInMinutes: 1 }); tourner(); });
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'jacquard') tourner(); });
// Interrupteur coupé : l'attente en cours est interrompue tout de suite (le serveur l'apprend dans la seconde).
chrome.storage.onChanged.addListener((ch, zone) => { if (zone !== 'local') return; if (ch.actif?.newValue === false || ch.jeton) try { arret?.abort(); } catch {} if (ch.actif || ch.jeton || ch.serveur) tourner(); });

// Fenêtre de l'extension (popup.js) : relier avec un code, état.
chrome.runtime.onMessage.addListener((m, _s, repondre) => {
  (async () => {
    if (m?.type === 'relier') {
      const serveur = String(m.serveur || '').trim().replace(/\/+$/, '');
      if (!/^https:\/\//.test(serveur)) return repondre({ erreur: 'adresse du serveur en https:// (celle de Jacquard)' });
      try {
        const r = await fetch(`${serveur}/api/chrome/ext/appairer`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify({ code: m.code }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.jeton) return repondre({ erreur: j.error || `erreur ${r.status}` });
        await chrome.storage.local.set({ serveur, jeton: j.jeton, actif: true });
        tourner(); repondre({ ok: true });
      } catch (e) { repondre({ erreur: `serveur injoignable : ${e.message}` }); }
    } else if (m?.type === 'etat') {
      const c = await lire();
      repondre({ relie: !!c.jeton, serveur: c.serveur, actif: c.actif, ...dernierEtat, onglets: (await ongletsAgent()).length });
    } else repondre({});
  })();
  return true;
});
tourner();
