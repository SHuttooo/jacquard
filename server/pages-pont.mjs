// Pont entre une page interactive et Jacquard (01/12/2026, demande de l’utilisateur : « Jacquard doit pouvoir faire ce que Claude
// vient de faire » — une vraie mini-appli qui rappelle le modèle, garde son état, se met à jour sur place, avec ses versions).
// La page reste dans un cadre isolé (sandbox sans même origine, aucun réseau) : elle ne parle qu'à l'interface de Jacquard
// qui l'affiche, par postMessage, au travers de ce petit script injecté au moment de la servir :
//   window.jacquard.envoyer(texte)        → message dans le fil (l'interface demande d'abord l'accord de l’utilisateur) ;
//   window.jacquard.etat.lire() / ecrire(v) → état JSON gardé à côté de la page (« nom.etat.json »), que l'agent peut lire ;
//   (hauteur)                            → la page dit sa hauteur ; dans le fil, son cadre la prend (pas de barre de défilement
//                                           interne, 01/12) ;
//   window.jacquard.theme                  → variables CSS du thème de Jacquard (--j-fond, --j-surface, --j-texte, --j-discret,
//                                           --j-accent, --j-trait), posées sur :root dès l'affichage et à chaque changement.
// Versions : chaque fois que l'agent affiche une page modifiée (afficher_fichier), une copie est gardée
// (.versions-pages/), et l'aperçu propose « version n sur N ».
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';

export const MAX_ETAT = 512 * 1024, MAX_VERSIONS = 20;

const PONT = `(()=>{if(window.jacquard)return;const att=new Map();let n=0;
const appel=(type,donnees)=>new Promise((ok,ko)=>{const id=++n;att.set(id,{ok,ko});try{parent.postMessage({jacquard:1,id,type,donnees},'*')}catch(e){att.delete(id);return ko(e)}setTimeout(()=>{if(att.has(id)){att.delete(id);ko(new Error('Jacquard ne répond pas'))}},180000)});
const themer=t=>{if(!t)return;const r=document.documentElement;for(const[k,v]of Object.entries(t.vars||{}))if(/^--j-[a-z-]+$/.test(k)&&/^[#\\w(),.% -]+$/.test(String(v)))r.style.setProperty(k,v);r.dataset.jacquardTheme=t.sombre?'sombre':'clair';try{window.dispatchEvent(new CustomEvent('jacquard-theme',{detail:t}))}catch(e){}};
addEventListener('message',e=>{if(e.source!==parent)return;const m=e.data;if(!m||!m.jacquardReponse)return;if(m.theme){themer(m.theme);window.jacquard.theme=m.theme;return}const a=att.get(m.id);if(!a)return;att.delete(m.id);m.erreur?a.ko(new Error(m.erreur)):a.ok(m.resultat)});
window.jacquard={theme:null,envoyer:t=>appel('envoyer',{texte:String(t??'').slice(0,8000)}),etat:{lire:()=>appel('etat-lire'),ecrire:v=>appel('etat-ecrire',{etat:v})}};
try{parent.postMessage({jacquard:1,id:0,type:'theme'},'*')}catch(e){}
let hp=0;const haut=()=>{const d=document.documentElement,b=document.body;const h=Math.ceil(Math.max(d.scrollHeight,b?b.scrollHeight:0,d.getBoundingClientRect().height));if(Math.abs(h-hp)<2)return;hp=h;try{parent.postMessage({jacquard:1,id:0,type:'hauteur',donnees:{h}},'*')}catch(e){}};
try{const ro=new ResizeObserver(haut);ro.observe(document.documentElement);addEventListener('DOMContentLoaded',()=>{if(document.body)ro.observe(document.body);haut()});addEventListener('load',haut)}catch(e){addEventListener('load',haut)}
addEventListener('message',e=>{if(e.source===parent&&e.data&&e.data.jacquardReponse&&e.data.integre){const st=document.createElement('style');st.textContent='html,body{overflow:hidden!important;height:auto!important;min-height:0!important}';(document.head||document.documentElement).appendChild(st)}});})();`;

/** HTML servi à l'aperçu : le pont est inséré en tête (avant les scripts de la page). */
export function injecterPont(html) {
  const s = String(html ?? ''), balise = `<script>${PONT}</script>`;
  const m = s.match(/<head[^>]*>/i);
  if (m) return s.slice(0, m.index + m[0].length) + balise + s.slice(m.index + m[0].length);
  const d = s.match(/<!doctype[^>]*>/i);
  return d ? s.slice(0, d.index + d[0].length) + balise + s.slice(d.index + d[0].length) : balise + s;
}

export const estPage = rel => /\.html?$/i.test(String(rel || ''));
/** « jeux/quiz.page.html » → « jeux/quiz.page.etat.json ». */
export const cheminEtat = rel => String(rel).replace(/\.html?$/i, '.etat.json');

export function lireEtat(base, rel) {
  const f = join(base, cheminEtat(rel));
  if (!existsSync(f)) return null;
  try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; }
}
export function ecrireEtat(base, rel, etat) {
  const texte = JSON.stringify(etat ?? null, null, 1);
  if (Buffer.byteLength(texte) > MAX_ETAT) throw new Error(`état trop gros (${Math.round(MAX_ETAT / 1024)} Ko au plus)`);
  const f = join(base, cheminEtat(rel));
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, texte);
  return { ok: true, taille: Buffer.byteLength(texte), fichier: cheminEtat(rel) };
}

const dossierVersions = (base, rel) => join(base, '.versions-pages', String(rel).replace(/[\\/]/g, '__'));
/** Garde une copie de la page si elle a changé depuis la dernière (au plus 20). Rend le nombre de versions. */
export function instantane(base, rel) {
  const src = join(base, rel);
  if (!existsSync(src)) return 0;
  const d = dossierVersions(base, rel); mkdirSync(d, { recursive: true });
  const contenu = readFileSync(src);
  const h = createHash('sha256').update(contenu).digest('hex').slice(0, 12);
  const liste = readdirSync(d).filter(x => /^\d{8}T\d{6}Z-[0-9a-f]{12}\.html$/.test(x)).sort();
  if (!liste.length || !liste.at(-1).endsWith(`-${h}.html`)) {
    const t = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    writeFileSync(join(d, `${t}-${h}.html`), contenu);
    liste.push(`${t}-${h}.html`);
  }
  while (liste.length > MAX_VERSIONS) rmSync(join(d, liste.shift()), { force: true });
  return liste.length;
}
/** Versions d'une page, de la plus ancienne (1) à la plus récente. */
export function versions(base, rel) {
  const d = dossierVersions(base, rel);
  if (!existsSync(d)) return [];
  return readdirSync(d).filter(x => /^\d{8}T\d{6}Z-[0-9a-f]{12}\.html$/.test(x)).sort().map((f, i) => {
    const m = f.match(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z/);
    return { v: i + 1, fichier: f, le: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` };
  });
}
export function lireVersion(base, rel, v) {
  const l = versions(base, rel), x = l.find(y => y.v === Number(v));
  return x ? readFileSync(join(dossierVersions(base, rel), x.fichier), 'utf8') : null;
}
