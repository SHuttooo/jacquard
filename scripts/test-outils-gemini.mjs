// Outils vus en échec dans un fil Gemini (02/12) :
//   1. chercher_outil refusait « requete » (seuls noms / recherche) : alias acceptés, même effet ;
//   2. « navigateur aller » répondait « navigateur pas encore prêt » deux fois de suite : on attend que l'écran soit prêt.
import { readFileSync } from 'node:fs';
import { ALIAS_ARGUMENTS, outilChercher, normaliserAlias } from '../server/mcp-socle.mjs';
import { validerArguments } from '../server/valider-args.mjs';

let ok = 0, ko = 0;
const check = (nom, c, info = '') => { if (c) { ok++; console.log('OK   ', nom); } else { ko++; console.log('ÉCHEC', nom, String(info).slice(0, 300)); } };

// ---------- 1. chercher_outil : alias ----------
const outil = (name, description) => ({ name, description, inputSchema: { type: 'object', properties: { x: { type: 'string', description: 'un paramètre' } } }, run: () => '' });
const C = outilChercher([outil('voir_image', 'Regarde une image du projet et la décrit.'), outil('navigateur_aller', 'Ouvre une page web dans le navigateur partagé.')]);
// Même chemin que le serveur (mcp.mjs, mcp-socle.mjs) : alias traduits, puis validation STRICTE du schéma d'origine.
const appel = args => { const v = validerArguments(C.inputSchema, normaliserAlias('chercher_outil', args), { outil: 'chercher_outil', inconnues: 'erreur' }); return v.ok ? { ok: true, texte: String(C.run(v.args)) } : { ok: false, erreur: v.erreur }; };
for (const k of ['recherche', 'requete', 'query', 'q', 'search']) {
  const r = appel({ [k]: 'image' });
  check(`chercher_outil({ ${k}: 'image' }) : accepté et trouve voir_image`, r.ok && /voir_image/.test(r.texte), r.erreur || r.texte);
}
for (const [k, v] of [['noms', ['navigateur_aller']], ['nom', 'navigateur_aller'], ['name', 'navigateur_aller'], ['noms', 'navigateur_aller']]) {
  const r = appel({ [k]: v });
  check(`chercher_outil({ ${k}: ${JSON.stringify(v)} }) : mode d'emploi de navigateur_aller`, r.ok && /navigateur_aller/.test(r.texte) && !/inconnu/.test(r.texte), r.erreur || r.texte);
}
const r0 = appel({ mot_magique: 'image' });
check('Un paramètre vraiment inconnu reste refusé (validation intacte)', !r0.ok, JSON.stringify(r0));
check('Schéma de chercher_outil inchangé (noms, recherche) : aucun token de plus pour le modèle local', Object.keys(C.inputSchema.properties).join() === 'noms,recherche', Object.keys(C.inputSchema.properties).join());

// ---------- 2. navigateur : attendre l'écran au lieu de « pas encore prêt » ----------
const src = readFileSync(new URL('../server/sessions-controle.mjs', import.meta.url), 'utf8');
check('attendreEcran : réessaie chaque seconde jusqu’à ATTENTE_ECRAN_MS (30 s par défaut)', /async function attendreEcran\(\)/.test(src) && /ATTENTE_ECRAN_MS = Number\(process\.env\.JACQUARD_ATTENTE_ECRAN_MS\) \|\| 30000/.test(src) && /setTimeout\(r, 1000\)/.test(src));
check('Outils de l’agent (prete) : attendent l’écran avant toute erreur', /async function prete\(threadId\)[\s\S]{0,900}await attendreEcran\(\);[\s\S]{0,120}navigateur indisponible/.test(src));
check('Boutons du panneau : attendent aussi l’écran', (src.match(/await attendreEcran\(\);/g) || []).length >= 2);
check('Plus de « navigateur pas encore prêt » immédiat', !/'navigateur pas encore prêt/.test(src));
check('Verrou de profil orphelin (autre hôte ou processus mort) retiré avant de lancer Chromium', /readlinkSync\(join\(profil, 'SingletonLock'\)\)/.test(src) && /hote === hostname\(\)/.test(src) && /rmSync\(join\(profil, n\)/.test(src));
check('Arrêt de Chromium journalisé (code + fin de stderr), plus de stdio ignoré en silence', /Chromium arrêté \(code/.test(src) && !/'about:blank'\], \{ stdio: 'ignore' \}/.test(src));
check('Après 30 s : erreur DÉFINITIVE pour l’agent (n’essaie plus, recherche web / telecharger)', /navigateur indisponible[^`]*N'ESSAIE PLUS[^`]*telecharger/.test(src) && /definitif: true/.test(src));
check('Pas de nouvelle attente de 30 s pendant 5 min ; l’utilisateur qui rouvre remet à zéro', /indisponibleJusqua = Date\.now\(\) \+ 5 \* 60e3/.test(src) && /function ouvrir\([^)]*\) \{\s*indisponibleJusqua = 0/.test(src));

// ---------- B. chercher : chemin / path = dossier ----------
{ const f = readFileSync(new URL('../server/mcp-fichiers.mjs', import.meta.url), 'utf8');
  check('chercher : chemin → dossier, path → dossier (dossier donné gagne)', normaliserAlias('chercher', { motif: 'x', chemin: 'docs' }).dossier === 'docs' && normaliserAlias('mcp__jacquard__chercher', { motif: 'x', path: 'web' }).dossier === 'web' && normaliserAlias('chercher', { motif: 'x', dossier: 'a', chemin: 'b' }).dossier === 'a');
  check('chercher : traduction branchée avant la validation de mcp-fichiers, schéma inchangé', /normaliserAlias\(o\.name, m\.params\.arguments\)/.test(f) && !/chemin: \{ type: 'string', description: 'alias de dossier' \}/.test(f));
  check('Autres outils : arguments rendus tels quels', JSON.stringify(normaliserAlias('lire_fichier', { chemin: 'a' })) === '{"chemin":"a"}'); }

// ---------- B2. plan_du_fil : index / etape = numero (fiche 80c6861de860) ----------
{ const mcpSrc = readFileSync(new URL('../server/mcp.mjs', import.meta.url), 'utf8');
  const blocPlan = mcpSrc.slice(mcpSrc.indexOf("name: 'plan_du_fil'"), mcpSrc.indexOf("name: 'signaler_bug_harnais'"));
  const schemaPlan = {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['voir', 'definir', 'etape', 'titre'] },
      titre: { type: 'string' },
      etapes: { type: 'array', items: { type: 'object', properties: { texte: { type: 'string' }, etat: { type: 'string', enum: ['a_faire', 'en_cours', 'fait'] } }, required: ['texte'] } },
      numero: { type: 'number' },
      etat: { type: 'string', enum: ['a_faire', 'en_cours', 'fait'] },
    },
  };
  const validerPlan = (args, nom = 'plan_du_fil') => validerArguments(schemaPlan, normaliserAlias(nom, args), { outil: 'plan_du_fil', inconnues: 'erreur' });
  check('ALIAS_ARGUMENTS.plan_du_fil déclare index → numero et etape → numero', ALIAS_ARGUMENTS.plan_du_fil?.index === 'numero' && ALIAS_ARGUMENTS.plan_du_fil?.etape === 'numero');
  const rIdx = validerPlan({ action: 'etape', etat: 'en_cours', index: 2 });
  check('plan_du_fil({ action: "etape", etat: "en_cours", index: 2 }) : accepté, numero = 2', rIdx.ok && rIdx.args.numero === 2 && !('index' in rIdx.args), rIdx.erreur || JSON.stringify(rIdx.args));
  const rEt = validerPlan({ action: 'etape', etat: 'fait', etape: 3 });
  check('plan_du_fil({ action: "etape", etat: "fait", etape: 3 }) : accepté, numero = 3', rEt.ok && rEt.args.numero === 3 && !('etape' in rEt.args), rEt.erreur || JSON.stringify(rEt.args));
  const rPfx = validerPlan({ index: '1', etat: 'fait' }, 'mcp__jacquard__plan_du_fil');
  check('mcp__jacquard__plan_du_fil + index en chaîne : traduit et converti en nombre', rPfx.ok && rPfx.args.numero === 1, rPfx.erreur || JSON.stringify(rPfx.args));
  const rPrio = validerPlan({ action: 'etape', numero: 2, index: 1, etape: 3, etat: 'fait' });
  check('plan_du_fil : numero explicite gagne sur index/etape', rPrio.ok && rPrio.args.numero === 2 && !('index' in rPrio.args) && !('etape' in rPrio.args), rPrio.erreur || JSON.stringify(rPrio.args));
  const rKo = validerPlan({ action: 'etape', rang_inconnu: 1, etat: 'fait' });
  check('plan_du_fil : paramètre vraiment inconnu toujours refusé', !rKo.ok, JSON.stringify(rKo));
  check('plan_du_fil : schéma de mcp.mjs inchangé (pas d’alias ajouté au schéma)', /numero:\s*\{\s*type:\s*'number'/.test(blocPlan) && !/\b(index|etape):\s*\{\s*type:/.test(blocPlan)); }

// ---------- C. telecharger : un échec 403/404/410 n'est pas retenté à l'identique (ni variante, ni en parallèle) ----------
{ const { echecConnuTelechargement: connu, noterEchecTelechargement: noter, normaliserUrlTelechargement: norm, routesAgents } = await import('../server/routes-agents.mjs');
  const { telecharger } = await import('../server/telechargement.mjs');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { Readable } = await import('node:stream');
  const t0 = Date.now(), U = 'https://www.canon.fr/support/pilote.zip';
  check('Avant tout échec : rien de connu', connu('fil-canon', U, t0) === null);
  check('Échec 404 noté depuis le message d’erreur', noter('fil-canon', U, 'HTTP 404 Not Found', t0) === 404);
  check('Même adresse dans le même fil : refusée tout de suite (HTTP 404)', connu('fil-canon', U, t0 + 1000)?.code === 404);
  check('Autre fil : pas touché', connu('autre-fil', U, t0 + 1000) === null);
  check('Après 2 h : de nouveau permis', connu('fil-canon', U, t0 + 2 * 3600e3 + 1) === null);
  noter('fil-canon', 'https://www.usa.canon.com/a.pdf', 'téléchargement impossible : HTTP 403 Forbidden', t0);
  check('403 : tout le site est évité ensuite (autre page du même site)', connu('fil-canon', 'https://www.usa.canon.com/b.pdf', t0 + 1000)?.quoi === 'le site www.usa.canon.com');
  check('Erreur réseau sans code HTTP : rien de mémorisé', noter('fil-canon', 'https://x.example/y', 'délai dépassé', t0) === null && connu('fil-canon', 'https://x.example/y', t0) === null);
  // Normalisation URL (57db89bbf79d, e07df8fadbda) : slash final, ancre, utm/fbclid, ordre des paramètres, casse de l'hôte
  check('Normalisation URL : variantes équivalentes regroupées', norm('https://SHOP.example/p/abc/?b=2&utm_source=x&a=1#haut') === norm('https://shop.example/p/abc?a=1&b=2&fbclid=99'));
  noter('fil-norm', 'https://shop.example/item/42/?utm_medium=cpc#prix', 'le site a répondu 404', t0);
  check('Variante d’une URL 404 (sans slash/utm/ancre, hôte majuscule) → bloquée', connu('fil-norm', 'https://SHOP.example/item/42', t0 + 1000)?.code === 404);
  noter('fil-norm', 'https://shop.example/ancien', 'le site a répondu 410', t0);
  check('HTTP 410 : variante bloquée dans le même fil', connu('fil-norm', 'https://shop.example/ancien/?gclid=1', t0 + 1000)?.code === 410);
  // Redirection 301 → 404 : telecharger renvoie status et adresse_finale sur l'erreur
  const tmpDir = mkdtempSync(join(tmpdir(), 'jacquard-tel-404-'));
  try {
    let errRedir = null;
    try {
      await telecharger({
        adresse: 'https://shop.example/ancien-lien', base: tmpDir, navigateur: null,
        requete: u => u.pathname === '/ancien-lien'
          ? { status: 301, headers: { location: 'https://shop.example/page-disparue' }, corps: Readable.from([]), fermer() {} }
          : { status: 404, headers: { 'content-type': 'text/html' }, corps: Readable.from([]), fermer() {} },
      });
    } catch (e) { errRedir = e; }
    check('telecharger : redirection 301 → 404 expose status=404 et adresse_finale', errRedir?.status === 404 && errRedir?.adresse_finale === 'https://shop.example/page-disparue', JSON.stringify({ msg: errRedir?.message, status: errRedir?.status, fin: errRedir?.adresse_finale }));
  } finally { rmSync(tmpDir, { recursive: true, force: true }); }
  // Route lire_page / telecharger : appels parallèles et réessais bloqués (409) sans relancer telechargerFn
  let appelsReseau = 0;
  let libererPremier = null;
  const appelRoute = async (action, body, telechargerFn) => {
    let statut = 0, corps = null;
    const res = { statusCode: 200, setHeader() {}, end(x) { corps = JSON.parse(String(x || '{}')); } };
    const json = (r, s, o) => { statut = s; r.statusCode = s; r.end(JSON.stringify(o)); };
    await routesAgents({
      TOKEN: 'tok', ROOT: tmpdir(), readBody: async () => body, ownerOf: () => 'proprio', json,
      runner: { estArrete: () => false, logActivity() {} },
      remontees: { remonter() {} },
      db: { getThread: () => null, raw: { prepare: () => ({ get: () => null }) } },
      agentQuota: () => false, existsSync: () => false, readFileSync: () => '',
      getRegles: () => ({ garde: { domaines_interdits: [] } }),
      contexte: { projectDir: () => tmpdir(), journal() {} },
      environnements: null, lireDemandeGarde: () => null, estExterieur: () => false,
      telechargerFn,
    }, { headers: { 'x-jacquard-token': 'tok' } }, res, { m: 'POST', p: `/api/agent/${action}`, q: {} });
    return { status: statut, j: corps };
  };
  const faux404 = async ({ adresse }) => {
    appelsReseau++;
    await new Promise(r => { libererPremier = r; setTimeout(r, 40); });
    throw Object.assign(new Error('le site a répondu 404'), { status: 404, adresse_finale: 'https://shop.example/redir-404' });
  };
  const [p1, p2] = await Promise.all([
    appelRoute('lire_page', { _project: 'jacquard', _thread: 'fil-par', url: 'https://shop.example/cible/?utm_source=1' }, faux404),
    (async () => { await new Promise(r => setTimeout(r, 10)); return appelRoute('lire_page', { _project: 'jacquard', _thread: 'fil-par', url: 'https://shop.example/cible#bas' }, faux404); })(),
  ]);
  if (libererPremier) libererPremier();
  check('Appels parallèles sur la même URL 404 : 1 seule requête réseau, le 2e est bloqué en 409', appelsReseau === 1 && p1.status === 502 && p2.status === 409 && /a déjà répondu HTTP 404 dans ce fil/.test(p2.j?.error || ''), JSON.stringify({ appelsReseau, p1, p2 }));
  const p3 = await appelRoute('telecharger', { _project: 'jacquard', _thread: 'fil-par', url: 'https://SHOP.example/cible' }, faux404);
  const p4 = await appelRoute('lire_page', { _project: 'jacquard', _thread: 'fil-par', url: 'https://shop.example/redir-404' }, faux404);
  check('Réessai sur variante ou adresse finale redirigée : bloqué en 409 sans requête réseau', appelsReseau === 1 && p3.status === 409 && p4.status === 409, JSON.stringify({ appelsReseau, p3, p4 }));
  let appels410 = 0;
  const faux410 = async () => { appels410++; throw Object.assign(new Error('le site a répondu 410'), { status: 410 }); };
  const q1 = await appelRoute('telecharger', { _project: 'jacquard', _thread: 'fil-410', url: 'https://shop.example/mort' }, faux410);
  const q2 = await appelRoute('lire_page', { _project: 'jacquard', _thread: 'fil-410', url: 'https://shop.example/mort/' }, faux410);
  check('HTTP 410 : bloqué au 2e appel en 409 sans relancer le réseau', appels410 === 1 && q1.status === 502 && q2.status === 409 && /HTTP 410/.test(q2.j?.error || ''), JSON.stringify({ appels410, q1, q2 })); }

// ---------- D. filet : le cas « imprimante Canon » rejoué ----------
{ const { creerFilet, RAISONS_FILET } = await import('../server/filet.mjs');
  // 69 actions, 19 erreurs, recherches web qui varient : jamais deux fois le même appel (le filet d'avant ne voyait rien).
  const f = creerFilet(); const ev = []; let id = 0;
  const act = (name, input, error = false) => { id++; f.outil({ id, name, input }); const r = f.resultat({ id, text: error ? `erreur ${id}` : `ok ${id}`, error }); if (r) ev.push({ n: id, ...r }); };
  for (let i = 0; i < 9; i++) act('WebSearch', { query: `canon pixma pilote ${i}` });
  for (let i = 0; i < 4; i++) act('telecharger', { url: `https://canon.fr/p${i}.zip` }, true);
  act('chercher', { motif: 'canon', chemin: '.' });
  for (let i = 0; i < 12; i++) act(i % 2 ? 'navigateur_aller' : 'telecharger', { url: `https://site${i}.example/x` }, true);
  const alerte = ev.find(e => e.type === 'alerte' && e.raison === 'erreurs'), pause = ev.find(e => e.type === 'pause' && e.raison === 'erreurs');
  check('Canon rejoué : alerte « erreurs de suite » à la 6e erreur consécutive', alerte?.n === 20, JSON.stringify(ev.map(e => [e.n, e.type, e.raison])));
  check('Canon rejoué : pause (arrêt du tour) à la 10e erreur consécutive, après l’alerte', pause?.n === 24 && pause.texte.includes('10 erreurs'), JSON.stringify(ev.map(e => [e.n, e.type, e.raison])));
  check('Les nouvelles raisons sont connues du runner (pause propre + carte)', RAISONS_FILET.includes('erreurs') && RAISONS_FILET.includes('acharnement'));
  const g = creerFilet(); const ev2 = []; let j = 0;
  const act2 = (name, input) => { j++; g.outil({ id: j, name, input }); const r = g.resultat({ id: j, text: `ok ${j}` }); if (r) ev2.push(r); };
  for (let i = 0; i < 14; i++) act2('WebSearch', { query: `recherche normale ${i}` });
  check('Usage normal : 14 recherches web réussies, aucune alerte', ev2.length === 0, JSON.stringify(ev2));
  for (let i = 14; i < 25; i++) act2('WebSearch', { query: `recherche ${i}` });
  check('Même outil 15 fois de suite : alerte « acharnement », pause à 25', ev2.some(e => e.type === 'alerte' && e.raison === 'acharnement') && ev2.some(e => e.type === 'pause' && e.raison === 'acharnement'), JSON.stringify(ev2.map(e => [e.type, e.raison])));
  const h = creerFilet(); const ev3 = []; let k = 0;
  for (let i = 0; i < 6; i++) { k++; h.outil({ id: k, name: 'Read', input: { f: 'a' } }); const r = h.resultat({ id: k, text: 'même' }); if (r) ev3.push(r); }
  const m = creerFilet(); const ev4 = []; let q = 0;
  for (let i = 0; i < 30; i++) { q++; m.outil({ id: q, name: 'Read', input: { f: `fichier${i}` } }); const r = m.resultat({ id: q, text: `contenu ${i}` }); if (r) ev4.push(r); }
  check('Lire 30 fichiers de suite reste normal (pas d’« acharnement » sur Read)', ev4.length === 0, JSON.stringify(ev4.map(e => e.raison)));
  const r2 = creerFilet(); const ev5 = []; let z = 0;
  for (let i = 0; i < 12; i++) { z++; r2.outil({ id: z, name: 'commande', input: { c: `essai ${i}` } }); const r = r2.resultat({ id: z, text: `Refusé par le garde : secret ${i}`, error: true }); if (r) ev5.push(r); }
  check('12 refus du garde de suite : pas d’« erreurs de suite » (le garde a sa propre consigne)', !ev5.some(e => e.raison === 'erreurs'), JSON.stringify(ev5.map(e => e.raison)));
  for (let i = 0; i < 6; i++) { z++; r2.outil({ id: z, name: 'telecharger', input: { u: i } }); const r = r2.resultat({ id: z, text: `HTTP 404 ${i}`, error: true }); if (r) ev5.push(r); }
  check('… mais de vrais échecs ensuite comptent toujours (alerte à la 6e)', ev5.some(e => e.raison === 'erreurs' && e.type === 'alerte'), JSON.stringify(ev5.map(e => e.raison)));
  check('Boucle à l’identique : toujours alertée à 5 (règle d’avant intacte)', ev3.some(e => e.raison === 'boucle' && e.type === 'alerte')); }
check('Ouvrir le navigateur reste un geste de l’utilisateur (sans session : refus immédiat, pas d’attente)', /aucun navigateur partagé ouvert pour ce fil/.test(src));

console.log(`\n[outils-gemini] ${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
