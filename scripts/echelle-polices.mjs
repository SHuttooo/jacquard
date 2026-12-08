// Lisibilité (07/12) : fait dépendre toutes les tailles de police (et hauteurs de ligne en px) de var(--ech), le réglage
// « Taille du texte ». Idempotent : une taille déjà en calc() n'est plus touchée. Usage : node scripts/echelle-polices.mjs web/*.css
import fs from 'node:fs';
const files = process.argv.slice(2);
const S = (px) => `calc(${px} * var(--ech, 1))`;
for (const f of files) {
  let t = fs.readFileSync(f, 'utf8'); let n = 0;
  // font-size: 12px  /  --o-fs-md: 13.5px
  t = t.replace(/(font-size\s*:\s*)(\d+(?:\.\d+)?px)/g, (m, a, px) => { n++; return a + S(px); });
  t = t.replace(/(--o-fs-(?:xs|sm|md|lg|xl)\s*:\s*)(\d+(?:\.\d+)?px)/g, (m, a, px) => { n++; return a + S(px); });
  // line-height: 18px
  t = t.replace(/(line-height\s*:\s*)(\d+(?:\.\d+)?px)/g, (m, a, px) => { n++; return a + S(px); });
  // font: [600] 12px[/18px] family
  t = t.replace(/(\bfont\s*:\s*(?:(?:italic|normal|bold|\d{3})\s+)*)(\d+(?:\.\d+)?px)(\s*\/\s*(\d+(?:\.\d+)?px))?/g,
    (m, a, px, slash, lh) => { n++; return a + S(px) + (lh ? '/' + S(lh) : (slash || '')); });
  fs.writeFileSync(f, t);
  console.log(f, n);
}
