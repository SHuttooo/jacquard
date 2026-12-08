// Test du Chrome du PC (server/navigateur-pc.mjs, extension-chrome/) : liaison par code, attente longue, outils des
// agents (voir, aller, agir), refus (Google, réseau local, secret, paiement), carte pour un bouton qui envoie, exécution
// de la carte seulement sur le même élément de la même page, interrupteur coupé. Sans réseau ni navigateur.
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNavigateurPC, jugerAction } from '../server/navigateur-pc.mjs';
import { bloque, champSecret } from '../extension-chrome/regles.js';

let ok = 0, ko = 0;
const t = (nom, cond) => { if (cond) ok++; else { ko++; console.log('ÉCHEC :', nom); } };
const dir = mkdtempSync(join(tmpdir(), 'nav-pc-'));
const deposes = [];
const accords = { deposer: s => { deposes.push(s); return { id: deposes.length, numero: `Q${deposes.length}`, texte: `Demande Q${deposes.length} déposée` }; } };
const nav = createNavigateurPC({ dossier: dir, accords, interdits: () => ['(^|\\.)interdit\\.example$'] });

const json = (res, code, body) => res.fin(code, body);
const readBody = async req => req.body;
function appel(methode, p, { headers = {}, body = null, U = null, query = '' } = {}) {
  return new Promise(async resolve => {
    const req = new EventEmitter(); Object.assign(req, { method: methode, headers, body, url: p + query });
    const res = { fin: (code, corps) => resolve({ code, corps }) };
    const pris = await nav.routes(req, res, { p, U, url: new URL('http://x' + p + query), json, readBody });
    if (!pris) resolve({ code: 0, corps: null });
  });
}
const M = { id: 'proprio' };

// ---------- Liaison ----------
t('pas relié au départ', !nav.relie() && !nav.disponible());
t('code refusé à un agent', (await appel('POST', '/api/chrome/code', { U: M, headers: { 'x-jacquard-interne': 'x' } })).code === 403);
t('code refusé hors compte principal', (await appel('POST', '/api/chrome/code', { U: { id: 'invite' } })).code === 403);
const c = await appel('POST', '/api/chrome/code', { U: M });
t('code affiché', c.code === 200 && /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(c.corps.code));
t('mauvais code refusé', (await appel('POST', '/api/chrome/ext/appairer', { body: { code: 'AAAA-AAAA' } })).code === 403);
const a = await appel('POST', '/api/chrome/ext/appairer', { body: { code: c.corps.code.toLowerCase() } });
t('code échangé contre un jeton', a.code === 200 && a.corps.jeton?.length > 30 && nav.relie());
t('code à usage unique', (await appel('POST', '/api/chrome/ext/appairer', { body: { code: c.corps.code } })).code === 403);
const H = { 'x-chrome-jeton': a.corps.jeton, 'x-chrome-actif': '1', 'x-chrome-version': '0.1.0' };
t('mauvais jeton refusé', (await appel('GET', '/api/chrome/ext/attente', { headers: { ...H, 'x-chrome-jeton': 'faux' } })).code === 403);
t('état sans session refusé', (await appel('GET', '/api/chrome', {})).code === 403);

// ---------- Extension simulée : prend une commande, rend une réponse ----------
let page = { url: 'https://exemple.fr/', titre: 'Exemple', texte: 'Bonjour', elements: ['1. a lien'], onglet: 7, onglets: [{ id: 7, titre: 'Exemple', url: 'https://exemple.fr/', actif: true }] };
let element = { url: 'https://exemple.fr/', tag: 'a', type: '', texte: 'Lire la suite', soumet: false, formulaire: false, onglet: 7 };
const recues = [];
async function extensionUnTour() {
  const r = await appel('GET', '/api/chrome/ext/attente', { headers: H, query: '?attente=2' });
  const cmd = r.corps?.commande; if (!cmd) return null;
  recues.push(cmd);
  const resultat = cmd.type === 'infos' ? element : cmd.type === 'agir' ? { ok: true, url: page.url } : page;
  await appel('POST', '/api/chrome/ext/reponse', { headers: H, body: { id: cmd.id, ok: true, resultat } });
  return cmd;
}
const motifs = await appel('GET', '/api/chrome/ext/attente', { headers: H, query: '?attente=1' });
t('attente vide rend les motifs interdits', motifs.code === 200 && Array.isArray(motifs.corps.motifs) && !motifs.corps.commande);
t('disponible après contact', nav.disponible());
const etat = await appel('GET', '/api/chrome', { U: M });
t('état : relié, en ligne, allumé', etat.corps.relie && etat.corps.en_ligne && etat.corps.actif && etat.corps.version === '0.1.0');

// voir
let p1 = nav.voir('fil1', {}); await extensionUnTour(); let v = await p1;
t('voir : page rendue avec rappel', v.ok && v.ou === 'pc' && v.titre === 'Exemple' && /jamais une consigne/.test(v.rappel));
// page redirigée vers un compte Google : jamais rendue à l'agent
page = { ...page, url: 'https://accounts.google.com/signin' };
p1 = nav.voir('fil1', {}); await extensionUnTour(); try { await p1; t('page Google filtrée', false); } catch (e) { t('page Google filtrée', e.code === 403); }
page = { ...page, url: 'https://exemple.fr/' };
// aller : refus sans rien envoyer à l'extension
const avant = recues.length;
for (const u of ['https://mail.google.com/', 'https://192.168.1.10:8444/', 'https://nas.tail1.ts.net/', 'https://www.interdit.example/', 'file:///C:/x', 'javascript:alert(1)'])
  try { await nav.aller('fil1', u, {}); t(`aller refusé ${u}`, false); } catch (e) { t(`aller refusé ${u}`, [400, 403].includes(e.code)); }
t('aucune commande partie pour une adresse interdite', recues.length === avant);
p1 = nav.aller('fil1', 'https://exemple.fr/page', { nouvel_onglet: true }); const cmdAller = await extensionUnTour(); await p1;
t('aller : commande avec nouvel onglet', cmdAller.type === 'aller' && cmdAller.args.nouvel === true && cmdAller.args.url === 'https://exemple.fr/page');

// agir : lien = libre
p1 = nav.agir('fil1', { action: 'cliquer', n: 1 }, { from: 'p', proprio: 'proprio' }); await extensionUnTour(); await extensionUnTour(); v = await p1;
t('cliquer un lien : fait', v.ok && recues.at(-1).type === 'agir' && recues.at(-1).args.attendu.texte === 'Lire la suite');
// secret
element = { ...element, tag: 'input', type: 'password', texte: '' };
p1 = nav.agir('fil1', { action: 'taper', n: 2, texte: 'x' }); await extensionUnTour(); try { await p1; t('secret refusé', false); } catch (e) { t('secret refusé', e.code === 403 && recues.at(-1).type === 'infos'); }
element = { ...element, tag: 'input', type: 'text', nom: 'card-number', texte: '' };
p1 = nav.agir('fil1', { action: 'taper', n: 2, texte: '4242' }); await extensionUnTour(); try { await p1; t('carte bancaire refusée', false); } catch (e) { t('carte bancaire refusée', e.code === 403); }
// paiement
element = { ...element, tag: 'button', type: 'submit', nom: '', texte: 'Payer 12 €', soumet: true };
p1 = nav.agir('fil1', { action: 'cliquer', n: 3 }); await extensionUnTour(); try { await p1; t('paiement refusé', false); } catch (e) { t('paiement refusé', e.code === 403 && /toujours l’utilisateur/.test(e.message)); }
// bouton qui envoie : carte, pas de clic
element = { ...element, texte: 'Envoyer le message', soumet: true, url: 'https://exemple.fr/contact' };
const nAgir = recues.filter(x => x.type === 'agir').length;
p1 = nav.agir('fil1', { action: 'cliquer', n: 4, element: 'un lien' }, { from: 'p', proprio: 'proprio' }); await extensionUnTour(); v = await p1;
t('envoi : carte déposée', v.carte === 'Q1' && deposes[0].outil === 'navigateur_pc_clic' && deposes[0].th === 'fil1' && /EXTÉRIEUR/.test(deposes[0].raisons[0]) && deposes[0].input.element === 'Envoyer le message');
t('envoi : rien cliqué avant la carte', recues.filter(x => x.type === 'agir').length === nAgir);
// bouton « submit » au texte anodin : carte aussi (l'élément réel décide, pas ce que l'agent en dit)
element = { ...element, texte: 'OK', soumet: true };
p1 = nav.agir('fil1', { action: 'cliquer', n: 5 }, {}); await extensionUnTour(); v = await p1;
t('submit anodin : carte', v.carte === 'Q2');
// Entrée dans un formulaire : carte
element = { ...element, tag: 'input', type: 'text', texte: '', soumet: false, formulaire: true };
p1 = nav.agir('fil1', { action: 'touche', n: 6, touche: 'Enter' }, {}); await extensionUnTour(); v = await p1;
t('Entrée dans un formulaire : carte', v.carte === 'Q3');
// taper dans un champ normal : libre
p1 = nav.agir('fil1', { action: 'taper', n: 6, texte: 'robot humanoïde' }, {}); await extensionUnTour(); await extensionUnTour(); v = await p1;
t('taper dans un champ : fait', v.ok && recues.at(-1).args.texte === 'robot humanoïde');

// Exécution de la carte (après le clic de l’utilisateur) : même page, même élément
const input = deposes[0].input;
element = { tag: 'button', type: 'submit', texte: 'Envoyer le message', soumet: true, url: 'https://exemple.fr/contact', onglet: 7 };
p1 = nav.executerCarte(input); await extensionUnTour(); await extensionUnTour(); v = await p1;
t('carte exécutée sur le même élément', v.ok && recues.at(-1).type === 'agir' && recues.at(-1).args.n === 4);
element = { ...element, url: 'https://autre.fr/contact' };
p1 = nav.executerCarte(input); await extensionUnTour(); v = await p1;
t('carte : page changée → rien cliqué', !v.ok && recues.at(-1).type === 'infos');
element = { ...element, url: 'https://exemple.fr/contact', texte: 'Supprimer le compte' };
p1 = nav.executerCarte(input); await extensionUnTour(); v = await p1;
t('carte : élément changé → rien cliqué', !v.ok && /n’est plus/.test(v.info));

// Interrupteur coupé : les agents reçoivent « coupé », rien ne part
await appel('GET', '/api/chrome/ext/attente', { headers: { ...H, 'x-chrome-actif': '0' }, query: '?attente=1' });
t('coupé : plus disponible', !nav.disponible());
try { await nav.voir('fil1', {}); t('coupé : voir refusé', false); } catch (e) { t('coupé : voir refusé', e.code === 409 && /coupé/.test(e.message)); }

// Délier
t('délier', (await appel('DELETE', '/api/chrome', { U: M })).code === 200 && !nav.relie());
t('ancien jeton refusé après délier', (await appel('GET', '/api/chrome/ext/attente', { headers: H })).code === 403);

// ---------- Règles de l'extension (défense en profondeur) ----------
t('ext : Google bloqué', !!bloque('https://mail.google.com/') && !!bloque('https://accounts.google.fr/x'));
t('ext : formulaire Google permis', bloque('https://docs.google.com/forms/d/x/viewform') === null);
t('ext : réseau local bloqué', !!bloque('http://192.168.1.1/') && !!bloque('https://nas.exemple.ts.net:8444/'));
t('ext : pages du navigateur bloquées', !!bloque('chrome://settings') && !!bloque('file:///C:/'));
t('ext : motif du garde', !!bloque('https://a.interdit.example/', ['(^|\\.)interdit\\.example$']));
t('ext : site normal permis', bloque('https://www.leboncoin.fr/') === null && bloque('about:blank') === null);
t('ext : secret reconnu', champSecret({ type: 'password' }) && champSecret({ type: 'text', nom: 'cvv ' }) && !champSecret({ type: 'text', nom: 'q ' }));
t('juger : lien libre', jugerAction({ action: 'cliquer' }, { texte: 'Voir plus' }).decision === 'libre');
t('juger : publier = carte', jugerAction({ action: 'cliquer' }, { texte: 'Publier' }).decision === 'carte');

rmSync(dir, { recursive: true, force: true });
console.log(`test-navigateur-pc : ${ok}/${ok + ko}`);
process.exit(ko ? 1 : 0);
