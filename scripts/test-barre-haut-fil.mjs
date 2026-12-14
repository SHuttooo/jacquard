// Fiche 570fe13d763f : dans la barre du haut d'un
// fil, sept onglets cachaient le fil d'Ariane et le nom du fil courant. Ce test vérifie, sans navigateur :
//  - trois onglets au plus hors du menu « … » (Conversation, Fichiers, Tâches), les autres dans le menu ;
//  - l'onglet actif reste signalé quand il est rangé dans le menu (le bouton « … » prend son nom) ;
//  - le menu est accessible au clavier (bouton aria-haspopup="menu", entrées role="menuitem") ;
//  - mêmes vues et mêmes raccourcis : chaque onglet garde son data-tab et son Ctrl+N d'avant (ordre de la liste complète) ;
//  - app.js rend la barre par ce module ; la feuille de style donne la priorité au fil d'Ariane (le nom du fil courant
//    ne se resserre qu'en dernier, les projets parents d'abord) et ne coupe plus le nom du fil à 220 px.
// Le test en fenêtre 1366×768 (scrollWidth <= clientWidth du nom du fil, Journal ouvert depuis le menu, capture) est
// test/ui/t51-barre-haut.mjs (navigateur, banc).
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const RACINE = resolve(import.meta.dirname, '..');
let ok = 0, ko = 0;
const check = (nom, c, detail = '') => { if (c) { ok++; console.log(`OK    ${nom}`); } else { ko++; console.log(`ÉCHEC ${nom}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`); } };

const TABS = [
  { id: 'conv', nom: 'Conversation' }, { id: 'taches', nom: 'Tâches' }, { id: 'donnees', nom: 'Fichiers' },
  { id: 'contexte', nom: 'Contexte' }, { id: 'journal', nom: 'Journal' }, { id: 'historique', nom: 'Historique' }, { id: 'archives', nom: 'Archives' },
];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// Découpe minimale du HTML rendu : boutons de premier niveau (hors menu) et entrées du menu.
const horsMenu = h => { const i = h.indexOf('<div class="onglets-plus">'); return [...(i < 0 ? h : h.slice(0, i)).matchAll(/<button[^>]*data-tab="([^"]+)"[^>]*>/g)].map(m => ({ id: m[1], tag: m[0] })); };
const dansMenu = h => { const i = h.indexOf('class="op-menu"'); return i < 0 ? [] : [...h.slice(i).matchAll(/<button[^>]*data-tab="([^"]+)"[^>]*>/g)].map(m => ({ id: m[1], tag: m[0] })); };

const chemin = join(RACINE, 'web', 'onglets-haut.js');
check('Module des onglets du haut présent (web/onglets-haut.js)', existsSync(chemin));
let M = null;
try { M = await import(pathToFileURL(chemin).href); } catch (e) { check('Module importable', false, e.message); }

if (M) {
  // Avant : 7 onglets côte à côte. Après : 3 au plus hors menu.
  const h = M.htmlOnglets({ liste: TABS, actif: 'conv', esc, compte: id => id === 'taches' ? 4 : id === 'donnees' ? 2 : 0 });
  const hm = horsMenu(h), mm = dansMenu(h);
  check('3 onglets au plus hors du menu', hm.length <= 3 && hm.length >= 1, hm.map(x => x.id).join(','));
  check('Hors menu : Conversation, Tâches, Fichiers (ordre gardé)', hm.map(x => x.id).join(',') === 'conv,taches,donnees', hm.map(x => x.id).join(','));
  for (const id of ['contexte', 'journal', 'historique', 'archives']) check(`« ${id} » dans le menu « … », pas dans la barre`, mm.some(x => x.id === id) && !hm.some(x => x.id === id));
  check('Barre étroite : Fichiers et Tâches aussi dans le menu (affichés par la feuille de style)', ['taches', 'donnees'].every(id => mm.some(x => x.id === id && /op-si-etroit/.test(x.tag))));
  check('Tous les onglets restent joignables (mêmes vues)', TABS.every(t => hm.some(x => x.id === t.id) || mm.some(x => x.id === t.id)));
  check('Mêmes raccourcis : Journal garde Ctrl+5, Archives Ctrl+7', /title="Ctrl\+5"/.test(mm.find(x => x.id === 'journal')?.tag || '') && /title="Ctrl\+7"/.test(mm.find(x => x.id === 'archives')?.tag || ''));
  check('Pastilles conservées (Tâches 4, Fichiers 2)', /data-tab="taches"[^>]*>Tâches <span class="n">4<\/span>/.test(h) && /data-tab="donnees"[^>]*>Fichiers <span class="n">2<\/span>/.test(h));
  check('Bouton « … » accessible au clavier (aria-haspopup="menu", aria-expanded)', /<button type="button"[^>]*data-onglets-plus[^>]*aria-haspopup="menu"[^>]*aria-expanded="false"/.test(h));
  check('Menu fermé par défaut, entrées role="menuitem"', /class="op-menu"[^>]*role="menu"[^>]*hidden/.test(h) && mm.every(x => /role="menuitem"/.test(x.tag)));
  check('Conversation active : marquée dans la barre, « … » neutre', /class="on"[^>]*data-tab="conv"/.test(h) && !/class="op-btn on/.test(h));
  // Onglet actif rangé dans le menu : le bouton « … » prend son nom et la marque « on ».
  const hj = M.htmlOnglets({ liste: TABS, actif: 'journal', esc });
  check('Journal actif (dans le menu) : « … » marqué et porte son nom', /class="op-btn on"[^>]*>\s*<span class="op-nom">Journal<\/span>/.test(hj), hj.slice(hj.indexOf('op-btn'), hj.indexOf('op-btn') + 200));
  check('Journal actif : entrée du menu marquée (aria-current)', /data-tab="journal" aria-current="page"/.test(hj));
  // Onglet secondaire actif : nom sur « … » seulement quand la barre est étroite (classe lue par la feuille de style).
  const ht = M.htmlOnglets({ liste: TABS, actif: 'taches', esc });
  check('Tâches actif : « … » le signale en barre étroite', /class="op-btn on-si-etroit"/.test(ht) && /<span class="op-nom op-si-etroit">Tâches<\/span>/.test(ht));
  // Ordre choisi par glisser-déposer : Journal tiré en premier passe EN TÊTE de la barre ; seul le débordement va dans « … ».
  const ordre = [TABS.find(t => t.id === 'journal'), ...TABS.filter(t => t.id !== 'journal')];
  const hOrdre = M.htmlOnglets({ liste: ordre, actif: 'conv', esc });
  const ho = horsMenu(hOrdre), mo = dansMenu(hOrdre);
  check('Ordre personnalisé : Journal en tête de la barre, puis Conversation, Tâches', ho.map(x => x.id).join(',') === 'journal,conv,taches', ho.map(x => x.id).join(','));
  check('Ordre personnalisé : Fichiers (4e) déborde dans « … », dans l’ordre choisi', mo.filter(x => !/op-si-etroit/.test(x.tag)).map(x => x.id).join(',') === 'donnees,contexte,historique,archives', mo.map(x => x.id).join(','));
  check('Ordre personnalisé : barre étroite = Journal seul reste (Conversation et Tâches dans « … »)', ['conv', 'taches'].every(id => mo.some(x => x.id === id && /op-si-etroit/.test(x.tag))) && !mo.some(x => x.id === 'journal'));
  const rp = M.repartirOnglets(ordre);
  check('repartirOnglets : les 3 premiers de l’ordre, le reste au menu, rien de perdu', rp.directs.map(t => t.id).join(',') === 'journal,conv,taches' && rp.directs.length + rp.menu.length === ordre.length);
  check('Libellé accessible : Tâches active (barre étroite) annoncée par « … » via data-nom-etroit', /data-nom-etroit="Tâches"/.test(M.htmlOnglets({ liste: TABS, actif: 'taches', esc })));
  check('Ctrl+1 suit l’ordre affiché de la liste complète (Journal tiré en tête)', /data-tab="journal"[^>]*title="Ctrl\+1"/.test(M.htmlOnglets({ liste: ordre, actif: 'conv', esc })));
  // Projet sans Archives (ongletsVisibles le retire) : rien de cassé.
  const sansArch = M.htmlOnglets({ liste: TABS.filter(t => t.id !== 'archives'), actif: 'conv', esc });
  check('Projet sans Archives : pas d’entrée Archives', !/data-tab="archives"/.test(sansArch));
  check('Échappement des noms', /&lt;b&gt;/.test(M.htmlOnglets({ liste: [{ id: 'conv', nom: '<b>' }, { id: 'journal', nom: 'J' }], actif: 'conv', esc })));
}

// app.js rend la barre par le module (pas l'ancienne liste de 7 boutons).
const app = readFileSync(join(RACINE, 'web', 'app.js'), 'utf8');
check('app.js importe le module des onglets', /import \{[^}]*htmlOnglets[^}]*\} from '\/onglets-haut\.js'/.test(app));
check('renderTop rend les onglets par htmlOnglets', /\$\('#tabs'\)\.innerHTML = htmlOnglets\(/.test(app) && !/ongletsVisibles\(\)\.map\(\(t, i\) => `<button/.test(app));
check('Raccourcis Ctrl+1…9 inchangés (ongletsVisibles)', /ctrl && \/\^\[1-9\]\$\/\.test\(e\.key\) && ongletsVisibles\(\)/.test(app));
check('renderTop remesure la barre après chaque rendu (ajusterBarre)', /installerMenuOnglets\(\);\s*ajusterBarre\(\);/.test(app));
if (M) {
  // Échap : traité au niveau du document, menu ouvert à la souris compris (le focus n'est pas forcément dans le menu).
  const src = readFileSync(chemin, 'utf8');
  check('Échap ferme le menu ouvert d’où que vienne le focus', /e\.key === 'Escape' && ouvertMenu/.test(src));
  check('Tab reste dans le menu (cycle), le menu ne perd pas le focus', /e\.key === 'Tab' && !e\.shiftKey/.test(src));
  check('Nom du fil qui déborde à toute largeur : tabs-etroit puis nom-long', /tabs\.classList\.add\('tabs-etroit'\)/.test(src) && /top\.classList\.add\('nom-long'\)/.test(src));
}
check('Le service worker garde le module', /'\/onglets-haut\.js'/.test(readFileSync(join(RACINE, 'web', 'sw.js'), 'utf8')));

// Feuille de style : le fil d'Ariane d'abord, le nom du fil courant jamais limité à 220 px, les parents se resserrent avant.
const css = readFileSync(join(RACINE, 'web', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const derniere = (sel, prop) => { let v = null; for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) { if (m[1].split(',').map(s => s.trim()).includes(sel)) { const d = m[2].match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`)); if (d) v = d[1].trim(); } } return v; };
check('Nom du fil courant : plus de plafond fixe (max-width 100 %)', derniere('#crumbs button.cur', 'max-width') === '100%', derniere('#crumbs button.cur', 'max-width'));
check('Nom du fil courant : ne se resserre jamais (flex-shrink 0)', /^0 0 /.test(derniere('#crumbs button.cur', 'flex') || ''), derniere('#crumbs button.cur', 'flex'));
check('Projets parents : se resserrent d’abord (points de suspension)', /^0 1000 /.test(derniere('#crumbs button:not(.cur)', 'flex') || '') && /ellipsis/.test(derniere('#crumbs button', 'text-overflow') || ''));
check('Fil d’Ariane prend la place libre, onglets à leur taille', derniere('#crumbs', 'flex') === '1 1 auto' && derniere('#tabs', 'flex') === 'none');
check('Menu « … » non rogné par la bande d’onglets', derniere('#tabs', 'overflow') === 'visible');
check('Nom qui déborde (toute largeur) : Fichiers et Tâches passent dans le menu', derniere('#tabs.tabs-etroit > .onglet-secondaire', 'display') === 'none');
check('Dernier recours : nom du fil sur deux lignes, jamais coupé', derniere('#top.nom-long #crumbs button.cur', 'white-space') === 'normal');
check('Barre étroite : Fichiers et Tâches passent dans le menu', /@container barre \(max-width: \d+px\) \{\s*#tabs > \.onglet-secondaire \{ display: none; \}/.test(css));
const html = readFileSync(join(RACINE, 'web', 'index.html'), 'utf8');
check('Fil d’Ariane avant les onglets dans la barre', html.indexOf('id="crumbs"') > 0 && html.indexOf('id="crumbs"') < html.indexOf('id="tabs"'));

console.log(`\n[barre-haut-fil] ${ok} / ${ok + ko} réussis`);
process.exit(ko ? 1 : 0);
