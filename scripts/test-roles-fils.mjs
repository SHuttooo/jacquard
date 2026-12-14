// Test sans navigateur (fiche 962da9b1db09) : rôles et états visibles dans la liste des fils (icône et couleur par rôle,
// fils rangés sous leur Pilote, filtre par activité ; attente jaune, en cours bleu qui clignote, inactif gris éteint).
// Avant le correctif : tous les fils à rôle avaient la même étoile violette (accent), les fils lancés par le Pilote restaient à
// plat, aucun filtre, « en attente » était orange et un fil inactif gardait un cercle jaune ou vert.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const R = join(dirname(fileURLToPath(import.meta.url)), '..');
const lire = f => { try { return readFileSync(join(R, f), 'utf8'); } catch { return ''; } };
let ok = 0, ko = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, JSON.stringify(info).slice(0, 400)); } };

const { ICONS } = await import('../web/icones.js');
const { PALETTE_PROJETS, contraste } = await import('../web/teintes.js');
const hue = h => { const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (!d) return null; let x = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (x * 60 + 360) % 360; };

// ---------- 0. Branchement dans l'interface et le serveur, couleurs d'état (vérifiés même sans le module) ----------
const app = lire('web/app.js'), pd = lire('web/panneau-droit.js'), orch = lire('server/orchestration.mjs'), css = lire('web/style.css'), pdcss = lire('web/panneau-droit.css'), th = lire('web/themes.css');
check('liste des fils : arbre, filtre et icône de rôle', /arbreListeFils\(/.test(app) && /data-fils-filtre/.test(app) && /iconeRoleHtml\(t\.role/.test(app) && /LS\.get\('fils-filtre', 'tous'\)/.test(app));
check('plus d’étoile identique pour tous les fils à rôle', !/t\.role \? 'skill'/.test(app) && !/fil-a-role > i\[data-i\] \{ color: var\(--o-accent/.test(css));
check('icône de rôle seulement dans la liste des fils (ni fil d’Ariane, ni cartes de sous-fils, ni panneau Fils, ni Récents)', (app.match(/iconeRoleHtml\(/g) || []).length === 1 && !/roleCrumb/.test(app) && !/iconeRoleHtml/.test(pd) && !/iconeRoleHtml/.test(lire('web/recents.js')), (app.match(/iconeRoleHtml\(/g) || []).length);
check('--o-attn-line jaune comme --o-attn (plus d’orange)', /--o-attn-line:\s*rgba\(242,\s*209,\s*92/.test(css), (css.match(/--o-attn-line:[^;]*/) || [])[0]);
check('liste des fils redessinée sur nouvelles demandes seulement avec un projet ouvert', /if \(!S\.special && S\.proj\) renderSide\(\); renderAttentePop/.test(app));
check('« Moins » seulement là où la liste se replie (filtre Inactifs)', /pliable && tousFils \? '<button class="item fils-plus" data-fils-plus><span class="lbl">Moins/.test(app) && /allegerFinis\(autresFils, etatDe, \{ filtre: filtreFils/.test(app));
check('icônes manquantes ajoutées au jeu unique (bug, pinceau)', !!ICONS.bug && !!ICONS.pinceau);
// Classes et couleurs d'état de la ligne.
const regle = e => (css.split('\n').find(l => l.includes('etat-pastille') && l.includes(`data-etat-vis="${e}"`)) || '');
check('palette partagée : attente jaune distincte d’En cours bleu et animé', /--o-attn.*rotate/.test(regle('attend')) && /--o-encours.*animation: pulse/.test(regle('en_cours')));
check('un quota seul prend le violet ; budget et blocage sont distincts', /--pc-violet/.test(regle('quota') + css.split('\n').filter(l => l.includes('data-etat-vis="quota"')).join()) && /--o-attn/.test(regle('bloque')) && /data-etat-vis="budget"[^\n]*--o-attn/.test(css));
check('échec : rouge et croix ; en file : anneau fixe', /--o-bad.*clip-path/.test(regle('echec')) && /dashed/.test(regle('file')) && !/animation/.test(regle('file')));
check('Fils, Récents et panneau utilisent les mêmes pastilles ; l’icône du projet garde la palette de projet', [app, pd, lire('web/recents.js')].every(src => /etat-pastille.*data-etat-vis/.test(src)) && /\[data-pc\].*folder[^\n]*var\(--pc\)/.test(th));
// Jaune au lieu d'orange, dans tous les thèmes, lisible (≥ 4.5:1 sur le fond).
const attn = [...th.matchAll(/:root\[data-palette="([\w-]+)"\] \{([^}]*)\}/g)].map(m => ({ id: m[1], c: (m[2].match(/--o-attn:\s*(#[0-9a-f]{6})/) || [])[1], bg: (m[2].match(/--o-bg:\s*(#[0-9a-f]{6})/) || [])[1] })).filter(x => x.c);
const base = (css.match(/--o-attn:\s*(#[0-9a-f]{6})/) || [])[1];
const pasJaunes = [...attn, { id: 'défaut', c: base, bg: '#1a1b1e' }].filter(x => { const t = hue(x.c); return t === null || t < 40 || t > 62; });
check('« en attente » en jaune dans tous les thèmes (plus d’orange)', attn.length >= 7 && !pasJaunes.length, pasJaunes.map(x => `${x.id} ${x.c} ${Math.round(hue(x.c))}°`));
const illisibles = attn.filter(x => contraste(x.c, x.bg) < 4.5);
check('jaune lisible sur le fond de chaque thème (≥ 4.5:1)', !illisibles.length, illisibles);


let M = null;
try { M = existsSync(join(R, 'web/fils-roles.js')) ? await import('../web/fils-roles.js') : null; } catch (e) { console.log('import', e.message); }
check('module web/fils-roles.js présent', !!M);
if (!M) { console.log(`\n${ok} OK, ${ko} échec(s)`); process.exit(1); }
const { visuelRole, ROLES, FAMILLES, TEINTES_ETAT, TEINTE_DEFAUT, ICONE_DEFAUT, etatFil, arbreListeFils: arbreBrut, compterFils, passeFiltre, iconeRoleHtml, ETATS, allegerFinis } = M;
// Horloge fixée (midi du jour des données) : le résultat ne dépend pas de l'heure à laquelle le test tourne.
const MIDI = Date.UTC(2026, 11, 8, 12, 0);
const arbreListeFils = (f, e, o = {}) => arbreBrut(f, e, { maintenant: MIDI, ...o });

// ---------- 1. Icône et couleur par rôle ----------
const teintes = new Set(PALETTE_PROJETS.map(p => p.id));
const attendus = ['directeur-jeu', 'dev-unreal', 'constructeur', 'relecteur', 'testeur', 'juge-visuel', 'codeur', 'verificateur', 'architecte'];
check('chaque rôle cité dans la fiche a son visuel', attendus.every(r => visuelRole(r)?.connu), attendus.filter(r => !visuelRole(r)?.connu));
check('chaque icône de rôle existe dans le jeu unique (web/icones.js)', Object.values(ROLES).every(r => ICONS[r.icone]), Object.values(ROLES).filter(r => !ICONS[r.icone]).map(r => r.icone));
check('chaque teinte de rôle est une teinte de la palette', [...Object.values(FAMILLES), TEINTE_DEFAUT].every(t => teintes.has(t)));
check('aucune teinte de rôle ne reprend une couleur d’état', [...Object.values(FAMILLES), TEINTE_DEFAUT].every(t => !TEINTES_ETAT.includes(t)), Object.values(FAMILLES));
check('les teintes d’état couvrent jaune, bleu, violet, rouge', ['ambre', 'bleu', 'violet', 'rouge'].every(t => TEINTES_ETAT.includes(t)));
check('plusieurs couleurs distinctes entre rôles (au moins 5 familles)', new Set(Object.values(FAMILLES)).size >= 5);
check('deux rôles de familles différentes ont des couleurs différentes', visuelRole('codeur').teinte !== visuelRole('relecteur').teinte && visuelRole('relecteur').teinte !== visuelRole('architecte').teinte);
check('deux rôles différents ont des icônes différentes (codeur / testeur / juge visuel)', new Set(['codeur', 'testeur', 'juge-visuel'].map(r => visuelRole(r).icone)).size === 3);
check('rôle écrit avec accents ou espaces reconnu (« Vérificateur », « Juge visuel »)', visuelRole('Vérificateur')?.connu && visuelRole('Juge visuel')?.connu);
// Noms hérités du prototype : jamais pris pour un rôle.
const proto = ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf'].map(r => [r, visuelRole(r)]);
check('« constructor », « toString »… : rôle inconnu (visuel par défaut), jamais un rôle hérité', proto.every(([, v]) => v && !v.connu && v.icone === ICONE_DEFAUT && v.teinte === TEINTE_DEFAUT), proto);
// Une couleur propre à chaque rôle (plus deux rôles de même teinte, comme codeur / dev-unreal / constructeur avant).
const cles = Object.keys(ROLES).map(r => { const v = visuelRole(r); return `${v.h}/${v.nuance}`; });
check('chaque rôle a sa couleur (aucune paire de rôles identique)', new Set(cles).size === Object.keys(ROLES).length, cles);
check('codeur, dev-unreal et constructeur : trois couleurs différentes', new Set(['codeur', 'dev-unreal', 'constructeur'].map(r => visuelRole(r).h)).size === 3);
const etatsH = [47, 220, 272, 353];
const prochesH = Object.keys(ROLES).filter(r => etatsH.some(e => ecartH(visuelRole(r).h, e) < 20));
check('couleur de chaque rôle à 20° au moins des couleurs d’état', !prochesH.length, prochesH.map(r => `${r}:${visuelRole(r).h}`));
// Tous les rôles définis (prompts/roles) ont leur visuel propre ; un rôle qui n'en a pas est signalé (inconnu), jamais
// déguisé en un autre (« directeur » n'est pas « directeur-jeu »).
const { readdirSync } = await import('node:fs');
const definis = readdirSync(join(R, 'prompts', 'roles')).filter(d => !['jacquard-principal', 'principal-econome'].includes(d));
check('chaque rôle défini dans prompts/roles a son icône et sa couleur', definis.every(r => visuelRole(r)?.connu), definis.filter(r => !visuelRole(r)?.connu));
check('« directeur » (non défini) n’est pas confondu avec « directeur-jeu » : signalé inconnu', !visuelRole('directeur').connu && visuelRole('directeur-jeu').connu && /rôle inconnu/.test(iconeRoleHtml('directeur', null, n => n)), iconeRoleHtml('directeur', null, n => n));
const inc = visuelRole('astronaute');
check('rôle inconnu : icône et couleur par défaut', inc && !inc.connu && inc.icone === ICONE_DEFAUT && inc.teinte === TEINTE_DEFAUT, inc);
check('pas de rôle : rien', visuelRole('') === null && visuelRole(null) === null);
// Teintes réellement distinctes des couleurs d'état (écart de teinte ≥ 20° sur fond sombre).
function ecartH(a, b) { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); }
const ecart = (a, b) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };
const etatsSombre = { attente: '#f2d15c', encours: '#93b6ff', violet: PALETTE_PROJETS.find(p => p.id === 'violet').s, echec: '#ff7b8a' };
const proches = [];
for (const t of new Set([...Object.values(FAMILLES), TEINTE_DEFAUT])) { const c = PALETTE_PROJETS.find(p => p.id === t).s; for (const [n, e] of Object.entries(etatsSombre)) if (ecart(hue(c), hue(e)) < 20) proches.push(`${t}~${n}`); }
check('teintes de rôle à 20° au moins de chaque couleur d’état', !proches.length, proches);

// ---------- 2. Rendu d'une ligne : icône colorée, rôle en info-bulle ----------
const ic = n => `<i data-i="${n}"></i>`;
const hConnu = iconeRoleHtml('codeur', 'Codeur', ic), hInc = iconeRoleHtml('astronaute', null, ic);
check('ligne d’un rôle connu : son icône, sa teinte propre, le rôle en info-bulle', /data-rc="vert"/.test(hConnu) && /style="--rc-h:\d+;--rc-v:[01]"/.test(hConnu) && /data-i="terminal"/.test(hConnu) && /title="Rôle : Codeur"/.test(hConnu), hConnu);
check('ligne d’un rôle inconnu : étoile et teinte par défaut', new RegExp(`data-rc="${TEINTE_DEFAUT}"`).test(hInc) && /data-i="skill"/.test(hInc) && /Rôle : astronaute/.test(hInc), hInc);
check('rendu sans rôle : vide', iconeRoleHtml(null, null, ic) === '');

// ---------- 3. États d'un fil ----------
const ctx = { busy: new Set(['b', 'e']), attente: new Set(['a']), taches: new Map([['p', { etat: 'bloque', verdict: { _quota: true } }], ['x', { etat: 'bloque', motif: 'aucun vérificateur disponible' }]]), orch: new Map([['e', { etat: 'echec' }], ['f', { etat: 'fini' }]]) };
check('états distincts : En cours, demande, quota, blocage non lié au quota, échec et fin', ['b', 'a', 'p', 'x', 'e', 'f'].map(id => etatFil({ id }, ctx)).join() === 'en_cours,attend,quota,bloque,echec,fini');
check('file, pause et budget sont à suivre', passeFiltre('file', 'a-suivre') && !passeFiltre('file', 'actifs') && etatFil({ id: 'z', etat: 'budget_atteint' }) === 'budget');
check('priorité au terminal serveur quand busy traîne ; seul un événement plus récent peut rouvrir',
  etatFil({ id: 'e' }, ctx) === 'echec' &&
  etatFil({ id: 'e' }, { ...ctx, versionOrch: 5, evenements: new Map([['e', { busy: true, version: 5 }]]) }) === 'echec' &&
  etatFil({ id: 'e' }, { ...ctx, versionOrch: 5, evenements: new Map([['e', { busy: true, version: 6 }]]) }) === 'en_cours' &&
  etatFil({ id: 'e' }, { orch: new Map([['e', { etat: 'en_cours' }]]), versionOrch: 5, evenements: new Map([['e', { busy: false, version: 6 }]]) }) === 'inactif');
check('une tâche terminée plus récente masque son ancien blocage', !M.etatTache(M.tachesParFil([{ id: 8, thread_id: 'p', etat: 'bloque' }], [{ id: 8, thread_id: 'p', etat: 'fait' }]).get('p')));
check('le motif d’attente et la position restent lisibles', M.raisonEtat('file', { attente_raison: 'Chantiers complets', position: 2 }) === 'Chantiers complets' && M.raisonEtat('file', { position: 2 }) === 'Position 2');

// ---------- 4. Arbre : un Pilote avec 3 sous-fils de rôles différents, imbriqués et triés ----------
const h = m => new Date(Date.UTC(2026, 11, 8, 10, m)).toISOString();
const fils = [
  { id: 'P', kind: 'coordinateur', title: 'Pilote', updated_at: h(59) },
  { id: 'c1', title: 'Coder', role: 'codeur', parent_thread_id: 'P', updated_at: h(10) },          // fini, le plus ancien
  { id: 'c2', title: 'Relire', role: 'relecteur', parent_thread_id: 'P', updated_at: h(5) },       // t'attend
  { id: 'c3', title: 'Tester', role: 'testeur', parent_thread_id: 'P', updated_at: h(30) },        // fini, récent
  { id: 'c4', title: 'Fil à moi', updated_at: h(40) },                                              // sans parent : sous le Pilote aussi
  { id: 'g1', title: 'Petit-fils', role: 'juge-visuel', parent_thread_id: 'c1', updated_at: h(1) }, // travaille
];
const etats = { P: 'inactif', c1: 'inactif', c2: 'attend', c3: 'inactif', c4: 'inactif', g1: 'en_cours' };
const etatDe = t => etats[t.id];
const tous = arbreListeFils(fils, etatDe, { filtre: 'tous' });
const vue = tous.map(x => `${x.t.id}:${x.niv}`).join(' ');
check('Pilote en tête, ses sous-fils indentés dessous (niveau 1), le petit-fils au niveau 2', vue.startsWith('P:0') && tous.filter(x => x.t.id !== 'P').every(x => x.niv >= 1) && tous.find(x => x.t.id === 'g1').niv === 2, vue);
// Seconde passe (capture du banc, 08/12) : « Coder » est inactif mais son sous-fil travaille : il compte comme actif et
// passe devant « Tester », fini et plus récent.
check('tri : d’abord ce qui t’attend ou travaille (un parent dont un sous-fil travaille compte), puis les fils à rôle, puis par heure', vue === 'P:0 c2:1 c1:1 g1:2 c3:1 c4:1', vue);
check('nombre d’enfants connu (pli)', tous.find(x => x.t.id === 'P').nEnfants === 4 && tous.find(x => x.t.id === 'c1').nEnfants === 1);
const plie = arbreListeFils(fils, etatDe, { filtre: 'tous', plis: new Set(['c1']) });
check('un fil replié cache ses sous-fils', !plie.some(x => x.t.id === 'g1') && plie.find(x => x.t.id === 'c1').replie, plie.map(x => x.t.id));
const plieOuvert = arbreListeFils(fils, etatDe, { filtre: 'tous', plis: new Set(['c1']), ouvert: 'g1' });
check('le fil ouvert reste visible même sous un pli', plieOuvert.some(x => x.t.id === 'g1'));
// Un fil qui travaille passe devant un fil fini plus récent.
const tri2 = arbreListeFils([{ id: 'P', kind: 'coordinateur' }, { id: 'x', parent_thread_id: 'P', updated_at: h(50) }, { id: 'y', parent_thread_id: 'P', updated_at: h(2) }], t => (t.id === 'y' ? 'en_cours' : 'inactif'), { filtre: 'tous' });
check('un fil en cours passe devant un fil inactif plus récent', tri2.map(x => x.t.id).join() === 'P,y,x', tri2.map(x => x.t.id));

// ---------- 5. Filtre Actifs / Finis / Tous ----------
const actifs = arbreListeFils(fils, etatDe, { filtre: 'actifs' });
const ids = actifs.map(x => x.t.id);
check('filtre Actifs : masque les fils finis', !ids.includes('c3') && !ids.includes('c4'), ids);
check('filtre En cours : garde le travail et exclut l’attente', !ids.includes('c2') && ids.includes('g1'), ids);
check('filtre À suivre : garde l’attente et exclut le travail', arbreListeFils(fils, etatDe, { filtre: 'a-suivre' }).map(x => x.t.id).join() === 'P,c2');
check('filtre Actifs : un parent fini reste montré si un sous-fil travaille', ids.includes('c1'), ids);
const actifSousPli = arbreListeFils(fils, etatDe, { filtre: 'actifs', plis: new Set(['P', 'c1']) });
check('En cours : le sous-fil actif reste visible à travers les deux plis mémorisés',
  actifSousPli.map(x => x.t.id).join() === 'P,c1,g1' && actifSousPli.filter(x => x.t.id !== 'g1').every(x => x.pliFixe));
check('En cours : le parent inactif est un repère de navigation', actifSousPli.find(x => x.t.id === 'c1')?.contexte);
const apresFin = arbreListeFils(fils, t => t.id === 'g1' ? 'fini' : etatDe(t), { filtre: 'actifs', ouvert: 'g1', plis: new Set(['P', 'c1']) });
check('En cours : le fil terminé sort même si sa conversation reste ouverte', apresFin.map(x => x.t.id).join() === 'P');
const finis = arbreListeFils(fils, etatDe, { filtre: 'finis' }).map(x => x.t.id);
check('filtre Finis : montre les finis, pas ceux qui t’attendent', finis.includes('c3') && finis.includes('c4') && !finis.includes('c2'), finis);
const n = compterFils(fils.map(t => ({ t, etat: etatDe(t) })));
check('compteurs : En cours 1, À suivre 1, Inactifs 3, Tous 5 (Pilote exclu)', n.actifs === 1 && n['a-suivre'] === 1 && n.finis === 3 && n.tous === 5, n);
check('pause à suivre, vérification en cours et échec inactif', passeFiltre('pause', 'a-suivre') && passeFiltre('verification', 'actifs') && passeFiltre('echec', 'finis'));

// ---------- 6. « Finis » allégé : le filtre avant le choix des plus récents ----------
{
  const t0 = Date.UTC(2026, 11, 8, 9, 0), at = m => new Date(t0 + m * 60e3).toISOString();
  const actifs6 = Array.from({ length: 6 }, (_, i) => ({ id: `a${i}`, updated_at: at(100 + i) })); // les plus récents
  const finis3 = Array.from({ length: 3 }, (_, i) => ({ id: `f${i}`, updated_at: at(i) }));
  const e = t => t.id.startsWith('a') ? 'en_cours' : 'inactif';
  const P0 = { id: 'P', kind: 'coordinateur' };
  const sansP = l => l.map(x => x.t.id).filter(id => id !== 'P');
  const al = allegerFinis([...actifs6, ...finis3], e, { filtre: 'finis', pli: 5 });
  const vus = sansP(arbreListeFils([P0, ...actifs6, ...finis3], e, { filtre: 'finis', montre: al.montre }));
  check('6 actifs récents + 3 finis : « Finis » montre les 3 finis, sans « Plus… »', vus.length === 3 && ['f0', 'f1', 'f2'].every(id => vus.includes(id)) && al.plies === 0, JSON.stringify({ vus, plies: al.plies }));
  const finis8 = Array.from({ length: 8 }, (_, i) => ({ id: `g${i}`, updated_at: at(i) }));
  const al8 = allegerFinis([...actifs6, ...finis8], e, { filtre: 'finis', pli: 5 });
  const vus8 = sansP(arbreListeFils([P0, ...actifs6, ...finis8], e, { filtre: 'finis', montre: al8.montre }));
  check('6 actifs + 8 finis : les 5 finis les plus récents montrés, 3 derrière « Plus… »', vus8.length === 5 && ['g3', 'g4', 'g5', 'g6', 'g7'].every(id => vus8.includes(id)) && al8.plies === 3, JSON.stringify({ vus8, plies: al8.plies }));
  check('« Plus… » déplié : les 8 finis montrés', allegerFinis([...actifs6, ...finis8], e, { filtre: 'finis', pli: 5, tous: true }).plies === 0);
  check('Actifs et Tous : rien de replié', allegerFinis([...actifs6, ...finis8], e, { filtre: 'actifs', pli: 5 }).plies === 0 && allegerFinis([...actifs6, ...finis8], e, { filtre: 'tous', pli: 5 }).plies === 0);
  const alO = allegerFinis([...actifs6, ...finis8], e, { filtre: 'finis', pli: 5, ouvert: 'g0' });
  check('« Finis » allégé : le fil ouvert (ancien) reste montré', alO.montre({ id: 'g0' }) && alO.plies === 2, alO.plies);
  const avecRole = [...finis8.slice(0, 7), { id: 'r', role: 'codeur', updated_at: at(0) }];
  const alR = allegerFinis(avecRole, e, { filtre: 'finis', pli: 5 });
  check('un fil à rôle n’est jamais replié derrière « Plus… »', alR.montre({ id: 'r', role: 'codeur' }) && alR.plies === 2, alR.plies);
}

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
