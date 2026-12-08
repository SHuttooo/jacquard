// Menu « Mode » compact de la barre de saisie (30/11, retour de l’utilisateur : « trop lourd et moche »), dans le style du
// sélecteur de modèle et du sélecteur de permissions de Claude Code : un titre par ligne, une demi-ligne de sous-titre,
// une coche ; le détail en info-bulle. Il réunit :
//   - Mode : Auto ✓ / Lecture seule (du fil) ;
//   - Accès au PC : Aucun / Projets seulement (défaut) / Tout le PC sauf zones dangereuses / Personnalisé… (une feuille
//     dans le menu pour ajouter ou retirer des dossiers un par un) ;
//   - NAS : les racines de config/local.yaml, en lecture seule ;
//   - « Toujours protégé » (repli) : les zones refusées quoi qu'il arrive.
// Changer un accès = un clic de l’utilisateur ici (route /api/acces, session du compte principal) : ce clic EST l'accord.
// Côté serveur : server/acces.mjs ; côté PC : electron/executeur-pc.cjs + server/zones-protegees-pc.cjs.

let D = null; // { $, $$, api, esc, ic, toast, popover, closePop }
import { ic } from './icones.js'; // jeu d'icônes commun (V1 Jacquard)
export function installerModeAcces(deps) { D = deps; }

const PRESETS = [
  ['aucun', 'Aucun accès au PC', 'aucune commande sur le PC', 'Jacquard ne lance plus rien sur ton PC, même avec ton accord.'],
  ['projets', 'Projets seulement', 'Documents\\Projets', 'Comme avant : les commandes tournent dans Documents\\Projets et ses sous-dossiers. Chaque commande t’est montrée et tu l’autorises.'],
  ['tout', 'Tout le PC', 'sauf zones dangereuses', 'Les commandes peuvent tourner dans n’importe quel dossier, sauf les zones toujours protégées (clés, identifiants, navigateurs, coffre, sauvegardes, Windows, Program Files). Chaque commande t’est toujours montrée et tu l’autorises.'],
  ['perso', 'Personnalisé…', '', 'Seulement les dossiers que tu choisis, un par un.'],
];
const DROITS = { ecriture: 'écriture', lecture: 'lecture', sur_accord: 'sur accord' };
const AVERT = 'Jacquard pourra proposer des commandes partout sur le PC, sauf les zones protégées.';

let etat = null, vueCourante = 'menu', ancre = null, ctx = null, envFil = null;
const RESEAU_TXT = { aucun: 'aucun réseau', registres: 'registres (npm, PyPI, GitHub)', liste: 'sites choisis', complet: 'réseau normal' };
const resumeEnv = e => !e ? '' : e.env === 'standard' ? 'comme d’habitude' : `${RESEAU_TXT[e.reseau] || e.reseau}${e.pc === 'aucun' ? ', sans PC' : ''}`;

async function charger() {
  try { etat = await D.api('/api/acces'); } catch (e) { etat = { erreur: e.message }; }
  if (ctx?.fil || ctx?.projet) { try { envFil = (await D.api(`/api/environnements?${ctx.fil ? `fil=${encodeURIComponent(ctx.fil)}` : `projet=${encodeURIComponent(ctx.projet)}`}`)).fil; } catch { envFil = null; } }
  return etat;
}
const pastille = (droit, cls = '') => `<span class="ma-p ${cls || droit}">${DROITS[droit] || droit}</span>`;
const nomCourt = c => { const s = String(c).replace(/[\\/]+$/, ''); const n = s.split(/[\\/]/).pop(); return n && n.length > 1 ? n : s; };

function htmlMenu() {
  const { esc, ic } = D;
  const cur = ctx.cur;
  const modes = Object.entries(ctx.modes).map(([k, [nom, d, sous]]) => `<button class="pop-item ma-l" data-v="${k}" title="${esc(d)}">${ic(k === 'plan' ? 'eye' : 'shield')}<span class="ma-n">${esc(nom.replace(/ \(par défaut\)$/, ''))}</span><span class="ma-s">${esc(sous || '')}</span>${cur === k ? '<span class="chk">✓</span>' : '<span class="chk-v"></span>'}</button>`).join('');
  let acces = '';
  if (etat?.erreur) acces = `<div class="ma-vide">Accès indisponibles : ${esc(etat.erreur)}</div>`;
  else if (etat) {
    acces = PRESETS.map(([k, nom, sous, d]) => {
      const n = (etat.dossiers || []).length;
      const s = k === 'perso' ? (n ? `${n} dossier${n > 1 ? 's' : ''}` : 'choisir des dossiers') : k === 'projets' ? (etat.projets || sous) : sous;
      const titre = k === 'projets' ? `${d}\n${etat.projets}` : k === 'perso' && n ? `${d}\n${etat.dossiers.map(x => x.chemin).join('\n')}` : d;
      return `<button class="pop-item ma-l ma-acc${k === 'tout' ? ' ma-tout' : ''}" data-acc="${k}" title="${esc(titre)}">${ic('monitor')}<span class="ma-n">${esc(nom)}</span><span class="ma-s">${esc(s)}</span>${etat.preset === k ? '<span class="chk">✓</span>' : k === 'perso' ? '<span class="ma-chev">›</span>' : '<span class="chk-v"></span>'}</button>`
        + (k === 'tout' && etat.preset === 'tout' ? `<div class="ma-warn" role="note">${ic('alert')} ${esc(AVERT)}</div>` : '');
    }).join('');
    const nas = (etat.nas || []).map(r => `<div class="ma-l ma-ro" title="${esc(r.chemin)}">${ic('server')}<span class="ma-n">${esc(r.nom)}</span><span class="ma-s">${esc(r.chemin)}</span>${pastille(r.droit)}</div>`).join('');
    acces += `<div class="ma-sep"></div><div class="pop-label">NAS <span class="ma-lbl-s">réglé dans config/local.yaml</span></div>${nas || '<div class="ma-vide">aucune racine</div>'}`;
    acces += `<details class="ma-prot"><summary>${ic('lock')}<span>Toujours protégé</span></summary><ul>${(etat.zones || []).map(z => `<li>${esc(z)}</li>`).join('')}<li>NAS : base de Jacquard, copies et versions, coffre, sauvegardes, comptes des CLI</li></ul></details>`;
  }
  const NOMS_ENV = { ferme: 'Fermé', perso: 'Personnalisé', standard: 'Standard' };
  const env = envFil ? `<button class="pop-item ma-l ma-env" data-env-reglages="1" title="${esc(`Environnement de ce fil : ${NOMS_ENV[envFil.env]} (${resumeEnv(envFil)}). Plafond du projet : ${NOMS_ENV[envFil.plafond] || envFil.plafond}. Les fils que Jacquard lance ne peuvent jamais être plus larges. Réglages › Environnements pour changer le plafond ou « Personnalisé ».`)}">${ic('server')}<span class="ma-n">Environnement : ${esc(NOMS_ENV[envFil.env] || envFil.env)}</span><span class="ma-s">${esc(resumeEnv(envFil))}</span><span class="ma-chev">Réglages ›</span></button>` : '';
  return `<div class="mode-pop"><div class="pop-label">Mode de Jacquard dans ce fil</div>${modes}${env}<div class="ma-sep"></div><div class="pop-label">Accès au PC <span class="ma-lbl-s" title="Le mode du fil décide quelles commandes te sont demandées (Demander : toutes ; Classique : l’irréversible grave ; Turbo : supprimer, envoyer, publier).">cartes selon le mode</span></div>${acces}${ctx.extra || ''}</div>`;
}

function htmlFeuille(msg = '') {
  const { esc, ic } = D;
  const l = etat.dossiers || [];
  return `<div class="mode-pop ma-feuille">
    <button class="pop-item ma-l ma-retour" data-retour="1">${ic('back')}<span class="ma-n">Personnalisé</span><span class="ma-s">dossiers permis sur le PC</span>${etat.preset === 'perso' ? '<span class="chk">✓</span>' : '<span class="chk-v"></span>'}</button>
    <div class="ma-sep"></div>
    ${l.length ? l.map(d => `<div class="ma-l ma-dos" title="${esc(d.chemin)}">${ic('folder')}<span class="ma-n">${esc(nomCourt(d.chemin))}</span><span class="ma-s">${esc(d.chemin)}</span>${pastille('sur_accord')}<button type="button" class="ma-x" data-retirer="${esc(d.chemin)}" title="Retirer ce dossier" aria-label="Retirer ${esc(d.chemin)}">×</button></div>`).join('') : '<div class="ma-vide">Aucun dossier pour l’instant.</div>'}
    <form class="ma-ajout" autocomplete="off"><input id="ma-chemin" placeholder="+ Ajouter un dossier… (C:\\Users\\…)" spellcheck="false" aria-label="Chemin du dossier à ajouter"><button class="btn sm" type="submit">Ajouter</button></form>
    ${msg ? `<div class="ma-err" role="alert">${esc(msg)}</div>` : ''}
    <div class="ma-sugg">${(etat.suggestions || []).map(s => `<button type="button" class="ma-chip" data-ajouter="${esc(s.chemin)}" title="${esc(s.chemin)}">+ ${esc(s.nom)}</button>`).join('')}</div>
    ${l.length && etat.preset !== 'perso' ? '<button class="pop-item ma-l" data-acc="perso"><span class="ma-n">Utiliser ces dossiers</span><span class="ma-s">au lieu de « ' + esc(PRESETS.find(p => p[0] === etat.preset)?.[1] || etat.preset) + ' »</span></button>' : ''}
  </div>`;
}

function rendre(vue = vueCourante, msg = '') {
  vueCourante = vue;
  D.popover(ancre, vue === 'feuille' ? htmlFeuille(msg) : htmlMenu(), v => ctx.choisirMode(v));
  const pop = D.$('#popover');
  // Les lignes d'accès ne ferment pas le menu : on voit tout de suite la coche bouger (comme Claude Code).
  const garder = f => e => { e.stopPropagation(); e.preventDefault?.(); f(e); };
  D.$$('[data-acc]', pop).forEach(b => b.onclick = garder(() => choisirAcces(b.dataset.acc)));
  D.$$('[data-retour]', pop).forEach(b => b.onclick = garder(() => rendre('menu')));
  D.$$('[data-env-reglages]', pop).forEach(b => b.onclick = garder(() => { D.closePop(); ctx.ouvrirReglages?.('environnements'); }));
  D.$$('[data-retirer]', pop).forEach(b => b.onclick = garder(() => modifierDossier('DELETE', b.dataset.retirer)));
  D.$$('[data-ajouter]', pop).forEach(b => b.onclick = garder(() => modifierDossier('POST', b.dataset.ajouter)));
  D.$$('.ma-ro, .ma-dos, .ma-prot, .ma-warn, .ma-sugg, .ma-ajout', pop).forEach(x => x.addEventListener('click', e => e.stopPropagation()));
  const f = D.$('.ma-ajout', pop);
  if (f) {
    const inp = D.$('#ma-chemin', pop);
    inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') { D.closePop(); } });
    f.onsubmit = e => { e.preventDefault(); e.stopPropagation(); if (inp.value.trim()) modifierDossier('POST', inp.value.trim()); };
    if (vue === 'feuille') setTimeout(() => inp.focus(), 0);
  }
}

async function choisirAcces(k) {
  if (k === 'perso' && (vueCourante === 'menu' || !(etat.dossiers || []).length)) return rendre('feuille');
  if (etat.preset === k) return;
  try {
    etat = await D.api('/api/acces', { method: 'POST', body: { preset: k } });
    D.toast(`Accès au PC : ${PRESETS.find(p => p[0] === k)[1].replace('…', '')}${k === 'tout' ? ' (sauf zones protégées)' : ''}`);
    rendre('menu');
  } catch (e) { D.toast(e.message, 'bad'); }
}
async function modifierDossier(methode, chemin) {
  try {
    etat = await D.api('/api/acces/dossiers', { method: methode, body: { chemin } });
    D.toast(methode === 'POST' ? `Dossier permis : ${chemin}` : `Dossier retiré : ${chemin}`);
    rendre('feuille');
  } catch (e) { rendre('feuille', e.message); }
}

/** Ouvre le menu. o = { ancre, modes: { cle: [nom, détail, sous-titre] }, cur, choisirMode(v), extra? (html en bas) } */
export async function ouvrirMenuMode(o) {
  ctx = o; ancre = o.ancre; vueCourante = 'menu';
  rendre('menu'); // rendu immédiat (accès d'avant ou en chargement), puis à jour
  await charger();
  const pop = D.$('#popover');
  if (!pop.hidden && pop.querySelector('.mode-pop') && ctx === o) rendre(vueCourante);
}
/** Téléphone : ligne « Mode et accès › » ajoutée en bas d'un autre menu (sélecteur de modèle) quand le bouton Mode est caché. */
export function lienModeMobile(pop, ouvrir, nomMode) {
  if (!pop || pop.querySelector('.pm-mode')) return;
  const p = PRESETS.find(x => x[0] === etat?.preset);
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'pm-mode'; b.dataset.modeMobile = '1';
  b.innerHTML = `${D?.ic ? D.ic('shield') : ''}<span>Mode et accès</span><span class="ma-s">${D?.esc ? D.esc(nomMode) : nomMode}${p ? ' · ' + (D?.esc ? D.esc(p[1].replace('…', '')) : p[1]) : ''} ›</span>`;
  b.onclick = e => { e.stopPropagation(); ouvrir(); };
  (pop.querySelector('.model-pop') || pop).append(b);
}
/** Réglages › Environnements : définition de « Personnalisé » et plafond de chaque projet (L’utilisateur seulement). */
export async function renderEnvironnements(el) {
  const { esc, api, toast } = D;
  const V = await api('/api/environnements');
  const opt = (v, cur, txt) => `<option value="${v}"${v === cur ? ' selected' : ''}>${esc(txt)}</option>`;
  const nomEnv = { ferme: 'Fermé', perso: 'Personnalisé', standard: 'Standard' };
  const P = V.perso;
  el.innerHTML = `<h3>Environnements</h3>
    <p class="muted" style="margin-top:0">Un environnement réunit le réseau et l’accès au PC. Jacquard choisit celui de chaque fil qu’il lance, jamais plus large que le sien ni que le plafond du projet (vérifié par le serveur).</p>
    ${V.envs.map(e => `<div class="reg-row"><span><span class="lbl">${esc(nomEnv[e.id])}${e.id === V.defaut ? ' <span class="muted">(par défaut)</span>' : ''}</span><div class="sub">${e.id === 'standard' ? 'comme aujourd’hui : réseau du projet, accès au PC du menu Mode' : esc(resumeEnv(e))}</div></span></div>`).join('')}
    <h4>Personnalisé</h4>
    <div class="env-perso">
      <label class="field">Réseau<select id="env-reseau">${opt('aucun', P.reseau, 'Aucun')}${opt('registres', P.reseau, 'Registres seulement (npm, PyPI, GitHub en lecture)')}${opt('liste', P.reseau, 'Sites choisis')}${opt('complet', P.reseau, 'Complet (comme Standard)')}</select></label>
      <label class="field" id="env-dom-l"${P.reseau === 'liste' ? '' : ' hidden'}>Sites permis (séparés par des virgules)<input id="env-domaines" value="${esc((P.domaines || []).join(', '))}" placeholder="pypi.org, github.com" spellcheck="false"></label>
      <label class="field">PC<select id="env-pc">${opt('menu', P.pc, 'Selon le menu Mode › Accès')}${opt('aucun', P.pc, 'Aucun accès au PC')}</select></label>
      <div><button class="btn sm primary" id="env-save">Enregistrer « Personnalisé »</button></div>
    </div>
    <h4>Plafond par projet</h4>
    <p class="muted" style="margin-top:0">L’environnement le plus large permis dans ce projet et ses sous-projets.</p>
    <div class="env-plafonds">${V.projets.map(p => `<div class="reg-row"><span><span class="lbl">${p.parent_id ? '↳ ' : ''}${esc(p.nom)}</span>${p.plafond !== (p.plafond_propre || V.defaut) ? `<div class="sub">limité à ${esc(nomEnv[p.plafond])} par un projet parent</div>` : ''}</span><select data-plafond="${esc(p.id)}" aria-label="Plafond de ${esc(p.nom)}">${['ferme', 'perso', 'standard'].map(e => opt(e, p.plafond_propre || V.defaut, nomEnv[e])).join('')}</select></div>`).join('')}</div>`;
  const r = el.querySelector('#env-reseau');
  r.onchange = () => { el.querySelector('#env-dom-l').hidden = r.value !== 'liste'; };
  el.querySelector('#env-save').onclick = async () => {
    try { await api('/api/environnements/perso', { method: 'POST', body: { reseau: r.value, domaines: el.querySelector('#env-domaines').value, pc: el.querySelector('#env-pc').value } }); toast('« Personnalisé » enregistré'); renderEnvironnements(el); }
    catch (e) { toast(e.message, 'bad'); }
  };
  el.querySelectorAll('[data-plafond]').forEach(s => s.onchange = async () => {
    try { await api('/api/environnements/plafond', { method: 'POST', body: { projet: s.dataset.plafond, env: s.value } }); toast(`Plafond : ${nomEnv[s.value]}`); renderEnvironnements(el); }
    catch (e) { toast(e.message, 'bad'); }
  });
}
/** Ligne courte de l'état des accès (Réglages › PC). */
export async function resumeAcces() {
  const e = await charger();
  if (!e || e.erreur) return 'accès indisponibles';
  const p = PRESETS.find(x => x[0] === e.preset);
  return e.preset === 'perso' ? `Personnalisé (${(e.dossiers || []).length} dossier${(e.dossiers || []).length > 1 ? 's' : ''})` : e.preset === 'projets' ? `Projets seulement (${e.projets})` : p?.[1] + (e.preset === 'tout' ? ' sauf zones dangereuses' : '');
}
