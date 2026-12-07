// Images et mise en page dans le Markdown (web/md-mise-en-page.js + md() de web/app.js) : chemins relatifs sûrs,
// figure / galerie / image à gauche, HTML dangereux neutralisé. md() est extrait tel quel de web/app.js et exécuté ici.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { cheminImage, urlImage } from '../web/md-mise-en-page.js';
import * as mep from '../web/md-mise-en-page.js';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };

// ---------- Chemins ----------
check('relatif au dossier du .md', cheminImage('images/pere-kluster.jpg', 'donnees/cadeaux-noel') === 'donnees/cadeaux-noel/images/pere-kluster.jpg');
check('./ et .. restent dans le projet', cheminImage('../photo.png', 'donnees/cadeaux-noel') === 'donnees/photo.png' && cheminImage('./a.png', '') === 'a.png');
check('.. au-dessus de la racine refusé', cheminImage('../../../etc/x.png', 'donnees') === null && cheminImage('../a.png', '') === null);
check('.. encodé (%2e%2e) refusé', cheminImage('%2e%2e/%2e%2e/a.png', 'd') === null);
check('schémas refusés (http, data, file, //)', ['http://x.fr/a.png', 'https://x.fr/a.png', 'data:image/png;base64,AAAA', 'file:///etc/a.png', '//x.fr/a.png', 'javascript:alert(1)'].every(s => cheminImage(s, '') === null));
check('antislash et dossier caché refusés', cheminImage('a\\b.png', '') === null && cheminImage('.git/x.png', '') === null && cheminImage('d/.claude/x.png', '') === null);
check('extension non image refusée', cheminImage('notes.md', '') === null && cheminImage('secret.env', '') === null && cheminImage('a.png.exe', '') === null);
check('chemin absolu = racine du projet', cheminImage('/images/a.png', 'donnees/x') === 'images/a.png');
check('espaces et accents', cheminImage('mes%20images/été.JPG', 'd') === 'd/mes images/été.JPG');
check('URL de la route de fichiers du projet', urlImage('jacquard', 'd/a b.png') === '/api/projects/jacquard/brut?chemin=d%2Fa%20b.png');

// ---------- md() réel ----------
const src = readFileSync(join(ROOT, 'web', 'app.js'), 'utf8');
const debut = src.indexOf('// Contexte des images relatives'), fin = src.indexOf('// ---------- API ----------');
check('md() trouvé dans app.js', debut > 0 && fin > debut);
const esc = src.match(/^const esc = .*$/m)[0];
// md() relie aussi les chemins cités (CHEMIN_TEXTE, défini plus haut dans app.js depuis l'explorateur du 01/12).
const chemin = src.match(/^const CHEMIN_TEXTE = .*$/m)?.[0] || '';
const code = `${esc}
${chemin}\nconst S = { pid: 'jacquard' };\nconst document = { addEventListener() {} }, $ = () => null, convActive = () => false, DEF = {};\n${src.slice(debut, fin)}\n;({ md, mdDans })`;
const { md, mdDans } = vm.runInNewContext(code.replace(/\bmiseEnPage\b/g, 'mep.miseEnPage').replace(/\bformules\(/g, 'mep.formules('), { mep, encodeURIComponent, String, Set });

const ctx = { pid: 'jacquard', dossier: 'donnees/cadeaux-noel' };
const urlKluster = '/api/projects/jacquard/brut?chemin=donnees%2Fcadeaux-noel%2Fimages%2Fpere-kluster.jpg';
let h = mdDans(ctx, 'Voici ![Kluster](images/pere-kluster.jpg) le père.');
check('image relative au .md : <img> vers la route du projet', h.includes(`<img class="md-img" src="${urlKluster}" alt="Kluster"`), h);
check('l\'image reste dans le paragraphe', /^<p>Voici <img[^>]+> le père\.<\/p>$/.test(h), h);
h = md('![Logo](images/logo.png)');
check('dans le chat : relatif à la racine du projet ouvert', h.includes('src="/api/projects/jacquard/brut?chemin=images%2Flogo.png"'), h);
h = mdDans(ctx, '| Nom | Photo |\n|---|---|\n| Kluster | ![K](images/k.jpg) |');
check('tableau avec vignette', /<td><img class="md-img"[^>]+k\.jpg|<td>[^<]*<img class="md-img"/.test(h) && h.includes('<table>'), h);
h = mdDans(ctx, '![x](../../../../etc/passwd.png)');
check('image qui sort du projet : pas d\'<img>', !h.includes('<img') && h.includes('md-img-ko'), h);
h = mdDans(ctx, '![x](https://exemple.fr/a.png)');
check('image distante : pas d\'<img>', !h.includes('<img'), h);
h = mdDans(ctx, '```\n![x](a.png)\n```');
check('image dans un bloc de code : laissée telle quelle', !h.includes('<img') && h.includes('![x](a.png)'), h);

h = mdDans(ctx, '<figure class="cote">\n<img src="images/k.jpg" alt="Kluster" width="240">\n<figcaption>Le père **Kluster**</figcaption>\n</figure>');
check('figure + légende à côté', h.includes('<figure class="cote">') && h.includes('<figcaption>') && h.includes('<strong>Kluster</strong>') && h.includes('max-width:240px') && h.includes('</figure>') && !h.includes('<p><figure'), h);
h = mdDans(ctx, '<div class="galerie">\n![a](images/a.png) ![b](images/b.png)\n</div>');
check('galerie', h.includes('<div class="galerie">') && (h.match(/<img /g) || []).length === 2 && h.endsWith('</div>'), h);
h = mdDans(ctx, '<div class="img-g">\n![a](images/a.png)\n\nTexte à droite.\n</div>');
check('image à gauche + texte', h.includes('<div class="img-g">') && h.includes('<p>Texte à droite.</p>'), h);
h = mdDans(ctx, '<div class="galerie">\n![a](images/a.png)');
check('balise non fermée : fermée à la fin', (h.match(/<div/g) || []).length === (h.match(/<\/div>/g) || []).length, h);
h = mdDans(ctx, 'texte </div></figure> fin');
check('fermeture orpheline ignorée', !h.includes('</div>') && !h.includes('</figure>'), h);

// ---------- HTML dangereux ----------
const sales = [
  '<script>alert(1)</script>',
  '<img src="images/a.png" onerror="alert(1)">',
  '<img src=x onerror=alert(1)>',
  '<iframe src="https://evil.fr"></iframe>',
  '<div class="galerie" onclick="alert(1)" style="position:fixed">x</div>',
  '<figure class="cote" onmouseover="alert(1)"><figcaption onclick="x()">l</figcaption></figure>',
  '<a href="javascript:alert(1)">x</a>',
  '<svg onload="alert(1)"></svg>',
  '<style>body{display:none}</style>',
  '<img src="javascript:alert(1)">',
  '<img src="images/a.png" alt="&quot; onerror=&quot;alert(1)">',
  '![a" onerror="alert(1)](images/a.png)',
];
for (const s of sales) {
  h = mdDans(ctx, s);
  const balises = h.match(/<[a-z][^>]*>/gi) || [];
  const mauvais = balises.filter(b => /^<(script|iframe|svg|style|a\b[^>]*href="javascript)/i.test(b) || /\son[a-z]+\s*=/i.test(b.replace(/"[^"]*"/g, '""')) || /\sstyle="(?!max-width:\d+px")/i.test(b));
  check(`neutralisé : ${s.slice(0, 50)}`, !mauvais.length && !/<img[^>]*src="(?!\/api\/projects\/)/i.test(h), h);
}
h = mdDans(ctx, '<div class="galerie" onclick="alert(1)" style="position:fixed">x</div>');
check('classe de la liste gardée, attributs inconnus jetés', h.includes('<div class="galerie">') && !h.includes('onclick') && !h.includes('position'), h);
h = mdDans(ctx, '<div class="admin evil">x</div>');
check('classe hors liste jetée', h.includes('<div>') && !h.includes('evil'), h);

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
