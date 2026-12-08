// Tests dédiés aux 5 correctifs de recherche-achat v2 (essai réel du 07/12/2026) :
// 1. Routage achat ≥ Sonnet (jamais Haiku / tri-resume-simple) + bloc ```produits obligatoire + vérif fin de tour.
// 2. Skill comparatif-achat + contrôle comparateurs (serveur & composant web/composants-chat.js).
// 3. Vignettes et extraction LDLC / Materiel.net sur extraits HTML réels (fiches + pages de recherche).
// 4. Dealabs : flux RSS direct par lire_page (sans commande ni carte), prix/vendeur Pepper, vitrine ```produits.
// 5. Consigne conditionnelle chercher_web (SearXNG) dans recherche-achat sans dépendance à G4.
// Sans réseau ni appel de modèle. Lancer : node --no-warnings scripts/test-achat-v2-correctifs.mjs
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import YAML from 'yaml';

import { typeDemande, estDemandeAchat, plancherAchat } from '../server/routage-leger.mjs';
import { choisirAuto, allegerChaine, genreTravail } from '../server/difficulte.mjs';
import { opusEconome, typeDuBrief, modeleParType } from '../server/delegation.mjs';
import { detecterSpecialite } from '../server/routage-skills.mjs';
import { createCompetences } from '../server/competences.mjs';
import { openDb } from '../server/db.mjs';
import { createContexte } from '../server/contexte.mjs';
import { createArchive } from '../server/archive.mjs';
import { createRunner } from '../server/runner.mjs';
import { verifierReponseAchat, compterProduitsTexte, comparateursDansBlocs, MARQUEUR_VERIF_ACHAT } from '../server/verif-achat.mjs';
import { estComparateur, filtrerComparateurProduit, produitsDeListe, offreDePage, TUILES_JS } from '../server/offres.mjs';
import { createVignettes, imagesDePage, imageDePage } from '../server/vignettes.mjs';
import { itemsDeFlux } from '../server/telechargement.mjs';
import { reponseLirePage } from '../server/lire-page.mjs';
import { estComparateur as estComparateurWeb, normaliserProduits, rendreProduits } from '../web/composants-chat.js';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (nom, cond, detail = '') => {
  if (cond) { ok++; console.log('OK   ', nom); }
  else { ko++; console.log('ÉCHEC', nom, typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 400)); }
};

// =========================================================================
// POINT 1 : Routage achat ≥ Sonnet + bloc ```produits + vérif fin de tour
// =========================================================================
console.log('\n--- Point 1 : Routage achat & vérification de fin de tour ---');
const Q_GPU = 'liste moi des cartes graphiques pas cher en ce moment';
const Q_CASQUE = 'trouve moi un casque à réduction de bruit à moins de 150 €';
const Q_SSD = 'le SSD NVMe 2 To le moins cher';
const Q_DEALABS = 'les bons plans console du moment sur Dealabs';

for (const q of [Q_GPU, Q_CASQUE, Q_SSD, Q_DEALABS]) {
  const td = typeDemande(q);
  check(`typeDemande reconnu comme achat/sonnet : « ${q} »`, td?.type === 'achat' && td.modele === 'sonnet', td);
  check(`estDemandeAchat vrai : « ${q} »`, estDemandeAchat(q));
}
check('Non-régression : question routeur sans intention d’achat ≠ achat', !estDemandeAchat('Fais un point sur le routeur du salon.') && typeDemande('Le routeur coupe, quel câble changer ?')?.type !== 'achat');

// Ne jamais intercepter par tri-resume-simple (Haiku) à cause du mot « liste ».
const tmp1 = mkdtempSync(join(tmpdir(), 'jacquard-achat-p1-'));
try {
  const db1 = openDb(join(tmp1, 't.db'));
  const comp = createCompetences({ root: ROOT, dataDir: tmp1, db: db1 });
  const specs = comp.lister(null).filter(s => s.moteur);
  const spGpu = detecterSpecialite(Q_GPU, specs);
  check('detecterSpecialite : « liste moi des cartes graphiques pas cher » ne part PAS sur tri-resume-simple', spGpu?.skill !== 'tri-resume-simple', spGpu);
  check('detecterSpecialite : un vrai tri reste sur tri-resume-simple', detecterSpecialite('Trier et ranger mes fichiers téléchargés', specs)?.skill === 'tri-resume-simple');

  // choisirAuto (Claude & Gemini), allegerChaine, délégation
  const aClaude = await choisirAuto('claude:auto', { texte: Q_GPU, role: 'chat', kind: 'chat' });
  check('choisirAuto Claude : cartes graphiques pas cher → sonnet (jamais haiku)', aClaude.modele === 'sonnet', aClaude);
  const familles = { 'gemini-4-pro': { niveaux: ['low', 'high', 'xhigh'] }, 'gemini-4-argon': { niveaux: ['low', 'high'] }, 'gemini-4-flash': { niveaux: ['low'] } };
  const prov = { antigravity: { type: 'agy-cli', status: async () => ({ familles }) } };
  const aGem = await choisirAuto('antigravity:auto', { texte: Q_GPU, role: 'chat', kind: 'chat', providers: prov });
  check('choisirAuto Gemini : cartes graphiques pas cher → argon (jamais flash)', aGem.modele === 'gemini-4-argon', aGem);

  const C = { type: 'claude-cli', id: 'claude' };
  const al = allegerChaine([{ provider: C, model: 'opus' }, { provider: C, model: 'sonnet' }], { texte: Q_GPU, role: 'coordination', coordinateur: true });
  check('allegerChaine : cartes graphiques → sonnet devant, jamais haiku', al?.chain?.[0]?.model === 'sonnet', al?.chain?.map(x => x.model));
  check('plancherAchat : claude:haiku sur demande achat → claude:sonnet', plancherAchat('claude:haiku', Q_GPU)?.sel === 'claude:sonnet');
  check('opusEconome : achat avec « liste les … » → sonnet (jamais haiku)', opusEconome('claude:opus', 'liste les cartes graphiques pas chères en ce moment', genreTravail)?.sel === 'claude:sonnet');
  check('délégation typeDuBrief / modeleParType : achat → claude:sonnet', typeDuBrief({ but: Q_GPU }, genreTravail) === 'achat' && modeleParType('achat', { essayer: () => {} }) === 'claude:sonnet');

  // Consignes prompt
  const pJacquard = readFileSync(join(ROOT, 'prompts/jacquard.md'), 'utf8');
  const pProc = readFileSync(join(ROOT, 'prompts/jacquard-procedures.md'), 'utf8');
  check('prompts/jacquard.md rend le bloc ```produits obligatoire dès 2 produits + RSS Dealabs via lire_page', /```produits/.test(pJacquard) && /2 produits/.test(pJacquard) && /lire_page/.test(pJacquard));
  check('prompts/jacquard-procedures.md rend le bloc ```produits obligatoire quel que soit le moteur', /OBLIGATOIREMENT.*```produits.*2 produits/i.test(pProc));

  // Vérification de fin de tour (pure)
  const repSansBloc = `Prix TTC relevés aujourd'hui :
- **RTX 3050 6 Go** : 324,95 € (Materiel.net)
- **RTX 3060 12 Go** : 579,95 € (LDLC)
- **RX 7600 8 Go** : 589,95 € (LDLC)`;
  const vaKo = verifierReponseAchat({ demande: Q_GPU, reponse: repSansBloc });
  check('verifierReponseAchat : 3 cartes en liste sans ```produits → ok=false + consigne de relance', vaKo.ok === false && vaKo.nbProduits === 3 && vaKo.consigne.includes(MARQUEUR_VERIF_ACHAT) && /```produits/.test(vaKo.consigne), vaKo);

  const repAvecBloc = `Meilleur choix : RTX 3060.\n\n\`\`\`produits\n{"produits":[{"nom":"RTX 3060","prix":"579,95 €","lien":"https://www.ldlc.com/fiche/PB1.html"},{"nom":"RX 7600","prix":"589,95 €","lien":"https://www.ldlc.com/fiche/PB2.html"}]}\n\`\`\``;
  check('verifierReponseAchat : avec bloc ```produits → ok=true', verifierReponseAchat({ demande: Q_GPU, reponse: repAvecBloc }).ok === true);
  check('verifierReponseAchat : hors achat → ok=true (aucun faux positif)', verifierReponseAchat({ demande: 'Résume mes factures du mois', reponse: repSansBloc }).ok === true);
  check('verifierReponseAchat : 1 seul produit mentionné → ok=true', verifierReponseAchat({ demande: Q_GPU, reponse: 'Je te conseille la RTX 3060 à 579,95 €.' }).ok === true);

  // Intégration runner : fin de tour sans ```produits → signalé + relance courte sans outils (une seule fois)
  const dirRun = mkdtempSync(join(tmpdir(), 'jacquard-achat-run-'));
  const prevTestDir = process.env.JACQUARD_TEST_DIR;
  process.env.JACQUARD_TEST_DIR = dirRun;
  const dbRun = openDb(join(dirRun, 'jacquard.db'));
  try {
    const regles = YAML.parse(readFileSync(join(ROOT, 'config/regles.yaml'), 'utf8'));
    const contexte = createContexte({ root: ROOT, projetsDir: join(dirRun, 'projets'), db: dbRun, getRegles: () => regles });
    const thread = dbRun.createThread({ project_id: 'jacquard', title: 'Test verif achat' });
    let appels = 0;
    const faux = {
      id: 'claude', nom: 'Claude fictif', type: 'faux', modele_defaut: 'sonnet', supportsHistory: false,
      status: async () => ({ ok: true }),
      async *chat() {
        appels++;
        yield { type: 'text', text: appels === 1 ? repSansBloc : repAvecBloc };
        yield { type: 'done' };
      },
    };
    const runner = createRunner({ db: dbRun, root: ROOT, contexte, archive: createArchive({ localDir: join(dirRun, 'archive') }),
      getRegles: () => regles, getProviders: () => ({ list: [faux], byId: { claude: faux } }), token: 'test', port: 1 });
    await runner.runTurn({ thread, sel: 'claude:sonnet', text: Q_GPU, author: 'proprio' });
    // Attendre la relance courte (setTimeout 300 ms dans lancerSuite)
    for (let i = 0; i < 30 && appels < 2; i++) await new Promise(r => setTimeout(r, 100));
    await new Promise(r => setTimeout(r, 150));
    const msgs = dbRun.listMessages(thread.id);
    const rep1 = msgs.find(m => m.role === 'assistant');
    const rep2 = msgs.filter(m => m.role === 'assistant')[1];
    const meta1 = typeof rep1?.meta === 'string' ? JSON.parse(rep1.meta) : (rep1?.meta || {});
    const relanceMsg = msgs.find(m => m.role === 'user' && m.author === 'jacquard' && m.content.startsWith(MARQUEUR_VERIF_ACHAT));
    check('runner : réponse achat sans ```produits → signalée en meta + 1 relance courte produisant le bloc ```produits',
      appels === 2 && meta1?.fin?.verif_achat?.relance === true && !!relanceMsg && /```produits/.test(rep2?.content || ''),
      { appels, meta: meta1?.fin?.verif_achat, hasRelance: !!relanceMsg, rep2Len: rep2?.content?.length });
  } finally {
    dbRun.raw.close();
    if (prevTestDir === undefined) delete process.env.JACQUARD_TEST_DIR; else process.env.JACQUARD_TEST_DIR = prevTestDir;
    rmSync(dirRun, { recursive: true, force: true });
  }
  db1.raw.close();
} finally {
  rmSync(tmp1, { recursive: true, force: true });
}

// =========================================================================
// POINT 2 : Skill comparatif-achat + contrôle comparateurs (serveur & web)
// =========================================================================
console.log('\n--- Point 2 : Skill comparatif-achat & contrôle comparateurs ---');
const skComp = readFileSync(join(ROOT, 'plugin/skills/comparatif-achat/SKILL.md'), 'utf8');
check('comparatif-achat exige un lien marchand vérifié par lire_page + passage par recherche-achat',
  /lire_page/.test(skComp) && /recherche-achat/.test(skComp) && /quechoisir\.org/.test(skComp) && /ledenicheur\.fr/.test(skComp) && /meilleurtest\.fr/.test(skComp));

for (const u of ['https://www.quechoisir.org/comparatif-casque-audio-n491/soundcore-space-one-p269514/', 'https://ledenicheur.fr/product.php?p=7927262', 'https://meilleurtest.fr/comparatif/casque-audio-a-moins-de-150-euros/', 'https://gpuprix.com/france/best-gpu-by-budget/450', 'https://www.comparateur-gamer.fr/ssd/2-to', 'https://www.idealo.fr/prix/1.html']) {
  check(`comparateur détecté (serveur & web) : ${new URL(u).hostname}`, estComparateur(u) && estComparateurWeb(u));
}
for (const u of ['https://www.ldlc.com/fiche/PB00747546.html', 'https://www.materiel.net/produit/202208170009.html', 'https://www.boulanger.com/ref/1187831', 'https://www.easylounge.com/products/soundcore-space-one-199429', 'https://www.dealabs.com/bons-plans/ayn-thor-base-3479883']) {
  check(`vrai marchand / bon plan accepté : ${new URL(u).hostname}`, !estComparateur(u) && !estComparateurWeb(u));
}

// Cas réel du fil 91fe7db5 (casque) : rétrogradation ou promotion d'une offre marchande
const casqueAvecOffre = {
  nom: 'Sony WH-CH720N', prix: '59,99 €', vendeur: 'LeDénicheur',
  lien: 'https://ledenicheur.fr/product.php?p=7927262',
  offres: [{ vendeur: 'Boulanger', prix: '59,99 €', lien: 'https://www.boulanger.com/ref/1187831' }],
};
const casqueSansOffre = {
  nom: 'Soundcore Space One', prix: 'dès 72,46 €',
  lien: 'https://www.quechoisir.org/comparatif-casque-audio-n491/soundcore-space-one-p269514/',
};
const f1 = filtrerComparateurProduit(casqueAvecOffre);
check('serveur : comparateur avec offre Boulanger → Boulanger promu en lien principal, LeDénicheur déplacé dans liens',
  f1.retrograde && f1.promu && f1.produit.lien === 'https://www.boulanger.com/ref/1187831' && f1.produit.vendeur === 'Boulanger' && f1.produit.liens.some(l => l.url.includes('ledenicheur.fr')), f1);
const f2 = filtrerComparateurProduit(casqueSansOffre);
check('serveur : comparateur sans offre marchande → lien supprimé, Que Choisir rétrogradé dans liens',
  f2.retrograde && !f2.promu && !f2.produit.lien && f2.produit.liens.some(l => l.url.includes('quechoisir.org')), f2);

const normWeb = normaliserProduits({ produits: [casqueAvecOffre, casqueSansOffre] });
check('composant web : Boulanger promu en lien principal et Que Choisir rétrogradé hors lien principal',
  normWeb.produits[0].lien === 'https://www.boulanger.com/ref/1187831' && !normWeb.produits[1].lien && normWeb.produits[1].liens.some(l => l.url.includes('quechoisir.org')), normWeb.produits);
const htmlWeb = rendreProduits({ produits: [casqueAvecOffre, casqueSansOffre] });
check('composant web HTML : bouton « Voir chez Boulanger », aucun bouton « Voir chez quechoisir/ledenicheur », mention non vérifié',
  /Voir chez Boulanger/.test(htmlWeb) && !/Voir chez [^<]*(quechoisir|ledenicheur)/i.test(htmlWeb) && /Lien marchand non vérifié/.test(htmlWeb));

const blocComp = '```produits\n' + JSON.stringify({ produits: [casqueSansOffre] }) + '\n```';
check('comparateursDansBlocs détecte le comparateur en lien principal', comparateursDansBlocs(blocComp).length === 1);

// =========================================================================
// POINT 3 : Vignettes & extraction LDLC / Materiel.net (fixtures HTML réels)
// =========================================================================
console.log('\n--- Point 3 : Vignettes & extraction LDLC / Materiel.net ---');
// Extraits HTML fidèles aux vraies fiches vérifiées le 07/12 (PB00747546.html et 202208170009.html)
const HTML_FICHE_LDLC = `<!DOCTYPE html><html lang="fr"><head>
<title>Western Digital SSD WD Green SN3000 2 To (G1E) - Disque SSD - LDLC</title>
<meta property="og:image" content="https://www.ldlc.com/img/logo-ldlc-share.png">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Western Digital SSD WD Green SN3000 2 To (G1E)","brand":{"@type":"Brand","name":"Western Digital"},"sku":"WDS200T4G1E-00CPS0","image":["https://media.ldlc.com/r1600/ld/products/00/06/35/79/LD0006357904_0006358767.jpg"],"offers":{"@type":"Offer","price":"289.95","priceCurrency":"EUR","availability":"https://schema.org/InStock","seller":{"@type":"Organization","name":"LDLC"}}}</script>
</head><body><div class="price">289€<sup>95</sup></div></body></html>`;

const HTML_FICHE_LDLC_LAZY = `<!DOCTYPE html><html lang="fr"><head>
<meta property="og:image" content="https://www.ldlc.com/img/logo-ldlc.png">
</head><body><div class="gallery"><img class="photo" src="data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==" data-src="https://media.ldlc.com/r1600/ld/products/00/06/35/79/LD0006357904_0006358767.jpg" alt="WD Green SN3000"></div></body></html>`;

const HTML_FICHE_MATERIEL = `<!DOCTYPE html><html lang="fr"><head>
<title>Samsung 990 PRO - 2 To - Disque SSD Samsung | Materiel.net</title>
<meta property="og:image" content="https://www.materiel.net/assets/logo-share.png">
<script type="application/ld+json">{&quot;@context&quot;:&quot;https://schema.org&quot;,&quot;@type&quot;:&quot;Product&quot;,&quot;name&quot;:&quot;Samsung 990 PRO - 2 To&quot;,&quot;image&quot;:&quot;https://media.materiel.net/r900/products/MN0005990499.jpg&quot;,&quot;offers&quot;:{&quot;@type&quot;:&quot;Offer&quot;,&quot;price&quot;:&quot;599.95&quot;,&quot;priceCurrency&quot;:&quot;EUR&quot;,&quot;availability&quot;:&quot;https://schema.org/InStock&quot;}}</script>
</head><body><div class="o-product__price" data-is-marketplace="0">599€<sup>95</sup></div></body></html>`;

const HTML_FICHE_MATERIEL_LAZY = `<!DOCTYPE html><html lang="fr"><head>
<meta property="og:image" content="https://www.materiel.net/img/logo.png">
</head><body><a data-zoom-image="https://media.materiel.net/r900/products/MN0005990499.jpg"><img itemprop="image" src="data:image/gif;base64,AA" data-src="https://media.materiel.net/r400/products/MN0005990499.jpg"></a></body></html>`;

const imgLdlc = imagesDePage(HTML_FICHE_LDLC, 'https://www.ldlc.com/fiche/PB00747546.html');
check('LDLC fiche (JSON-LD) : photo produit media.ldlc.com trouvée en 1er avant le logo og:image',
  imgLdlc[0]?.url === 'https://media.ldlc.com/r1600/ld/products/00/06/35/79/LD0006357904_0006358767.jpg' && imgLdlc[0]?.origine === 'produit', imgLdlc);
check('LDLC fiche (lazy data-src sans JSON-LD) : photo media.ldlc.com extraite',
  imageDePage(HTML_FICHE_LDLC_LAZY, 'https://www.ldlc.com/fiche/PB00747546.html') === 'https://media.ldlc.com/r1600/ld/products/00/06/35/79/LD0006357904_0006358767.jpg');

const imgMat = imagesDePage(HTML_FICHE_MATERIEL, 'https://www.materiel.net/produit/202208170009.html');
check('Materiel.net fiche (JSON-LD avec entités &quot;) : photo produit media.materiel.net trouvée en 1er',
  imgMat[0]?.url === 'https://media.materiel.net/r900/products/MN0005990499.jpg' && imgMat[0]?.origine === 'produit', imgMat);
check('Materiel.net fiche (lazy data-zoom-image / itemprop data-src) : photo haute def extraite',
  imageDePage(HTML_FICHE_MATERIEL_LAZY, 'https://www.materiel.net/produit/202208170009.html') === 'https://media.materiel.net/r900/products/MN0005990499.jpg');

// Route /api/vignette?p=1 complète (y compris Brotli) sur LDLC et Materiel.net
const pngCarre = () => { const b = Buffer.alloc(33); Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b); b.writeUInt32BE(600, 16); b.writeUInt32BE(600, 20); return b; };
const IMG_OK = pngCarre();
const repSim = (type, corps, extra = {}) => ({ status: 200, ok: true, headers: new Headers({ 'content-type': type, ...extra }), body: (async function* () { yield Buffer.from(corps); })() });
const PAGES_SIM = {
  'https://www.ldlc.com/fiche/PB00747546.html': () => repSim('text/html', zlib.brotliCompressSync(HTML_FICHE_LDLC), { 'content-encoding': 'br' }),
  'https://media.ldlc.com/r1600/ld/products/00/06/35/79/LD0006357904_0006358767.jpg': () => repSim('image/png', IMG_OK),
  'https://www.materiel.net/produit/202208170009.html': () => repSim('text/html', zlib.gzipSync(HTML_FICHE_MATERIEL), { 'content-encoding': 'gzip' }),
  'https://media.materiel.net/r900/products/MN0005990499.jpg': () => repSim('image/png', IMG_OK),
};
const dirVig = mkdtempSync(join(tmpdir(), 'jacquard-vig-p3-'));
try {
  const vig = createVignettes({ dataDir: dirVig, lookup: async () => [{ address: '93.184.216.34' }], fetch: async u => PAGES_SIM[u]() });
  const appel = async u => { let st = 0, corps = null; await vig.route({ url: `/api/vignette?p=1&u=${encodeURIComponent(u)}` }, { writeHead: s => { st = s; }, end: b => { corps = b; } }, {}); return { st, corps }; };
  const rl = await appel('https://www.ldlc.com/fiche/PB00747546.html');
  const rm = await appel('https://www.materiel.net/produit/202208170009.html');
  check('/api/vignette?p=1 sur fiche LDLC (Brotli) → 200 avec photo produit', rl.st === 200 && rl.corps?.equals(IMG_OK), rl.st);
  check('/api/vignette?p=1 sur fiche Materiel.net (gzip) → 200 avec photo produit', rm.st === 200 && rm.corps?.equals(IMG_OK), rm.st);
} finally {
  rmSync(dirVig, { recursive: true, force: true });
}

// Pages de recherche LDLC & Materiel.net (format prix 289€<sup>95</sup> + lazy data-src) → produitsDeListe + TUILES_JS
const HTML_RECH_LDLC = `<ul>
  <li class="pdt-item"><div class="pic"><img src="data:image/gif;base64,AA" data-src="https://media.ldlc.com/r374/ld/products/00/06/35/79/LD0006357904.jpg"></div>
    <h3 class="title-3"><a href="/fiche/PB00747546.html">Western Digital SSD WD Green SN3000 2 To (G1E)</a></h3>
    <div class="price">289€<sup>95</sup></div></li>
  <li class="pdt-item"><div class="pic"><img data-src="https://media.ldlc.com/r374/ld/products/00/06/15/12/LD0006151200.jpg"></div>
    <h3 class="title-3"><a href="/fiche/PB00630123.html">Kingston SSD NV3 2 To</a></h3>
    <div class="price">319€<sup>95</sup></div></li>
</ul>`;
const HTML_RECH_MATERIEL = `<ul>
  <li class="c-products-list__item"><img data-src="https://media.materiel.net/r300/products/MN0005990499.jpg">
    <h2><a href="/produit/202208170009.html">Samsung 990 PRO - 2 To</a></h2>
    <span class="o-product__price">599€<sup>95</sup></span></li>
  <li class="c-products-list__item"><img data-src="https://media.materiel.net/r300/products/MN0006357904.jpg">
    <h2><a href="/produit/202607080012.html">Western Digital SSD WD Green SN3000 2 To</a></h2>
    <span class="o-product__price">289€<sup>95</sup></span></li>
</ul>`;
const plLdlc = produitsDeListe(HTML_RECH_LDLC, 'https://www.ldlc.com/recherche/ssd%20nvme%202%20to/');
check('produitsDeListe sur page de recherche LDLC : 2 produits, prix exacts 289.95 & 319.95, liens fiches et images',
  plLdlc.length === 2 && plLdlc[0].prix === 289.95 && plLdlc[0].lien === 'https://www.ldlc.com/fiche/PB00747546.html' && plLdlc[0].image === 'https://media.ldlc.com/r374/ld/products/00/06/35/79/LD0006357904.jpg' && plLdlc[1].prix === 319.95, plLdlc);
const plMat = produitsDeListe(HTML_RECH_MATERIEL, 'https://www.materiel.net/recherche/ssd%20nvme%202to/');
check('produitsDeListe sur page de recherche Materiel.net : 2 produits, prix exacts 599.95 & 289.95, liens produits et images',
  plMat.length === 2 && plMat[0].prix === 599.95 && plMat[0].lien === 'https://www.materiel.net/produit/202208170009.html' && plMat[0].image === 'https://media.materiel.net/r300/products/MN0005990499.jpg' && plMat[1].prix === 289.95, plMat);
check('TUILES_JS : split(/\\s+/) correctement échappé (pas /s+/) et format 289€95 géré',
  TUILES_JS.includes('split(/\\s+/)') && !TUILES_JS.includes('split(/s+/)') && TUILES_JS.includes('\\s?€\\s?(\\d{2})'));

// =========================================================================
// POINT 4 : Dealabs (RSS direct par lire_page + vitrine ```produits)
// =========================================================================
console.log('\n--- Point 4 : Dealabs RSS & vitrine ```produits ---');
const skAchat = readFileSync(join(ROOT, 'plugin/skills/recherche-achat/SKILL.md'), 'utf8');
check('recherche-achat : Dealabs lu directement par lire_page sans commande ni carte, affiché en ```produits',
  /dealabs\.com\/rss\//.test(skAchat) && /Jamais.*commande/i.test(skAchat) && /```produits/.test(skAchat) && /2 produits ou bons plans/.test(skAchat));

const XML_DEALABS = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:pepper="http://www.pepper.com/rss" xmlns:media="http://search.yahoo.com/mrss/"><channel>
<item>
  <title><![CDATA[Console Nintendo Switch 2 (Via 134.70€ en bon d'achat) - E.Leclerc Bourg les Valence (26)]]></title>
  <link>https://www.dealabs.com/bons-plans/nintendo-switch-2-3479422</link>
  <pubDate>Sun, 06 Dec 2026 09:30:38 +0100</pubDate>
  <pepper:merchant price="314,30€" name="E.Leclerc"/>
  <media:content url="https://static-pepper.dealabs.com/threads/raw/yJmAY/3479422_1/re/150x150/qt/55/3479422_1.jpg" medium="image"/>
  <description><![CDATA[314,30€ - E.Leclerc Aujourd'hui, 30% en ticket leclerc sur toutes les consoles.]]></description>
</item>
<item>
  <title><![CDATA[Console de Jeu Portable Ayn Thor Base]]></title>
  <link>https://www.dealabs.com/bons-plans/ayn-thor-base-3479883</link>
  <pepper:merchant price="326,55€" name="AliExpress"/>
  <media:content url="https://static-pepper.dealabs.com/threads/raw/Su13t/3479883_1/re/150x150/qt/55/3479883_1.jpg" medium="image"/>
  <description><![CDATA[326,55€ - AliExpress Trouvé sur Ali Express avec code promo.]]></description>
</item>
</channel></rss>`;

const deals = itemsDeFlux(XML_DEALABS, 'https://www.dealabs.com/rss/groupe/consoles');
check('itemsDeFlux Dealabs : lit le vrai prix Pepper 314.3 (et pas 134.7 du bon d’achat) + vendeur E.Leclerc + image',
  deals.length === 2 && deals[0].prix === 314.3 && deals[0].vendeur === 'E.Leclerc' && deals[0].image?.includes('3479422_1.jpg') && deals[1].prix === 326.55 && deals[1].vendeur === 'AliExpress', deals);

const repFlux = reponseLirePage({ adresse_finale: 'https://www.dealabs.com/rss/groupe/consoles', fichier: 'donnees/telechargements/consoles.txt', flux: true, produits: deals }, 'Switch 2', {});
check('reponseLirePage sur flux RSS : expose produits et demande l’affichage en bloc ```produits',
  repFlux.produits?.length === 2 && /```produits/.test(repFlux.note_offre || ''), repFlux.note_offre);

const repDealabsSansBloc = `En ce moment sur Dealabs :
- Leclerc Bourg-lès-Valence, **314,30 €** : https://www.dealabs.com/bons-plans/nintendo-switch-2-3479422
- Cdiscount, pack **Switch 2 à 439,99 €** : https://www.dealabs.com/bons-plans/console-nintendo-switch-2-3478536`;
check('verifierReponseAchat : sélection Dealabs en liste sans ```produits → signalée/relancée',
  verifierReponseAchat({ demande: Q_DEALABS, reponse: repDealabsSansBloc }).ok === false);

// =========================================================================
// POINT 5 : Consigne conditionnelle chercher_web (SearXNG) dans recherche-achat
// =========================================================================
console.log('\n--- Point 5 : Consigne conditionnelle chercher_web (SearXNG) ---');
check('recherche-achat : consigne conditionnelle « Si chercher_web est disponible … Sinon … » sans dépendance à G4',
  /Si `chercher_web` est disponible/i.test(skAchat) && /requetes:/i.test(skAchat) && /Sinon.*`search_web`/is.test(skAchat));

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
