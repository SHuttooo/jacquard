// Format du brouillon de gros projet (brouillon.md) : lecture, écriture, différences, ordre de validation.
// Module PUR, partagé par le serveur (server/brouillon.mjs) et le panneau (web/brouillon.js) : une seule définition du format.

export const ETATS = ['decide', 'trancher', 'idee'];
export const NOM_ETAT = { decide: 'décidé', trancher: 'à trancher', idee: 'idée' };
export const MAX_BLOCS = 120;

// ---------- Format ----------
export function normEtat(s) {
  s = String(s || '').toLowerCase();
  if (s.startsWith('d')) return 'decide';
  if (s.includes('tranch')) return 'trancher';
  return 'idee';
}
const slug = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'bloc';

/** Niveaux bornés : 2 à 4, jamais plus d'un cran sous le bloc précédent. */
export function normaliserNiveaux(blocs) {
  let prec = 1;
  for (const b of blocs) { b.niveau = Math.max(2, Math.min(4, b.niveau || 2, prec + 1)); prec = b.niveau; }
  return blocs;
}

/** brouillon.md → { titre, but, blocs: [{ id, titre, niveau, etat, pourquoi, depend, commentaires, x?, y? }] }. Jamais d'erreur. */
export function lireMd(md) {
  const lignes = String(md || '').split(/\r?\n/);
  let titre = 'Brouillon', but = '', cur = null;
  const blocs = [];
  for (const brut of lignes) {
    const l = brut.trimEnd(); let m;
    if ((m = l.match(/^#\s+(.+)$/))) { titre = m[1].trim(); continue; }
    if ((m = l.match(/^(#{2,4})\s+(.+?)\s*(?:\{([^}]*)\})?\s*$/))) {
      const meta = m[3] || '';
      const idm = meta.match(/#([\w-]+)/);
      const em = meta.match(/décidé|decide|décide|à trancher|a trancher|trancher|idée|idee/i);
      const pos = meta.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
      cur = { id: idm ? idm[1] : '', titre: m[2].trim().slice(0, 200), niveau: m[1].length, etat: normEtat(em ? em[0] : 'idée'), pourquoi: '', depend: [], commentaires: [] };
      if (pos) { cur.x = Math.round(+pos[1]); cur.y = Math.round(+pos[2]); }
      blocs.push(cur);
      if (blocs.length >= MAX_BLOCS) break;
      continue;
    }
    if (!cur) {
      if ((m = l.match(/^>\s*But\s*:\s*(.*)$/i))) { but = m[1].trim(); continue; }
      if (l.trim() && !but) but = l.replace(/^>\s*/, '').trim();
      continue;
    }
    if ((m = l.match(/^Pourquoi\s*:\s*(.*)$/i))) { cur.pourquoi = m[1].trim(); continue; }
    if ((m = l.match(/^D[ée]pend(?:\s+de)?\s*:\s*(.*)$/i))) { cur.depend = m[1].split(/[,;\s]+/).map(s => s.replace(/^#/, '')).filter(Boolean); continue; }
    if ((m = l.match(/^>\s*((?:Jacquard|Jacquard)\s*:\s*)?(.+)$/i))) { cur.commentaires.push({ de: m[1] ? 'jacquard' : 'moi', texte: m[2].trim() }); continue; }
    if (l.trim()) cur.pourquoi = cur.pourquoi ? cur.pourquoi + ' ' + l.trim() : l.trim();
  }
  // Identifiants : ceux donnés, sinon tirés du titre ; uniques.
  const vus = new Set();
  for (const b of blocs) {
    let id = b.id || slug(b.titre), k = 2;
    const base = id;
    while (vus.has(id)) id = `${base}-${k++}`;
    b.id = id; vus.add(id);
  }
  for (const b of blocs) b.depend = [...new Set(b.depend.filter(d => vus.has(d) && d !== b.id))];
  normaliserNiveaux(blocs);
  return { titre, but, blocs };
}

/** Brouillon → brouillon.md (forme canonique). */
export function ecrireMd(br) {
  const out = [`# ${br.titre || 'Brouillon'}`, `> But : ${br.but || ''}`, ''];
  for (const b of br.blocs || []) {
    let meta = `#${b.id} ${NOM_ETAT[b.etat] || NOM_ETAT.idee}`;
    if (Number.isFinite(b.x) && Number.isFinite(b.y)) meta += ` @${Math.round(b.x)},${Math.round(b.y)}`;
    out.push(`${'#'.repeat(b.niveau || 2)} ${b.titre} {${meta}}`);
    if (b.pourquoi) out.push(`Pourquoi : ${b.pourquoi}`);
    if (b.depend?.length) out.push(`Dépend de : ${b.depend.map(d => '#' + d).join(', ')}`);
    for (const c of b.commentaires || []) out.push(`> ${c.de === 'jacquard' ? 'Jacquard : ' : ''}${c.texte}`);
    out.push('');
  }
  return out.join('\n');
}

const nomDe = (id, br) => br.blocs.find(x => x.id === id)?.titre || id;
/** Ce qui a changé entre deux brouillons, en phrases courtes (lues par l'agent et par l’utilisateur). */
export function differences(avant, apres) {
  const out = [];
  if (!avant || !apres) return out;
  if (avant.titre !== apres.titre) out.push(`Titre : « ${avant.titre} » → « ${apres.titre} »`);
  if ((avant.but || '') !== (apres.but || '')) out.push(`But : « ${apres.but || ''} »`);
  const A = new Map(avant.blocs.map(b => [b.id, b])), B = new Map(apres.blocs.map(b => [b.id, b]));
  const ordreA = avant.blocs.map(b => b.id).filter(id => B.has(id)), ordreB = apres.blocs.map(b => b.id).filter(id => A.has(id));
  for (const [id, b] of B) {
    const a = A.get(id);
    if (!a) { out.push(`Ajouté : « ${b.titre} » (${NOM_ETAT[b.etat]})${b.pourquoi ? ` : ${b.pourquoi}` : ''}`); continue; }
    if (a.titre !== b.titre) out.push(`Renommé : « ${a.titre} » → « ${b.titre} »`);
    if (a.etat !== b.etat) out.push(`« ${b.titre} » : ${NOM_ETAT[a.etat]} → ${NOM_ETAT[b.etat]}`);
    if ((a.pourquoi || '') !== (b.pourquoi || '')) out.push(`« ${b.titre} » : pourquoi réécrit : ${b.pourquoi || '(vide)'}`);
    if (a.niveau !== b.niveau) out.push(`« ${b.titre} » : niveau ${a.niveau - 1} → ${b.niveau - 1}`);
    for (const d of b.depend.filter(d => !a.depend.includes(d))) out.push(`Lien ajouté : « ${nomDe(d, apres)} » avant « ${b.titre} »`);
    for (const d of a.depend.filter(d => !b.depend.includes(d))) out.push(`Lien retiré : « ${nomDe(d, avant)} » → « ${b.titre} »`);
    const vieux = new Set(a.commentaires.map(c => c.de + '|' + c.texte));
    for (const c of b.commentaires) if (c.de === 'moi' && !vieux.has('moi|' + c.texte)) out.push(`Commentaire sur « ${b.titre} » : ${c.texte}`);
    const ia = ordreA.indexOf(id), ib = ordreB.indexOf(id);
    if (ordreA[ia - 1] !== ordreB[ib - 1]) out.push(`Déplacé : « ${b.titre} »`);
  }
  for (const [id, a] of A) if (!B.has(id)) out.push(`Supprimé : « ${a.titre} »`);
  return out;
}

/** Numéros « 1 », « 1.2 », « 1.2.1 » selon les niveaux. */
export function numeros(br) {
  const r = {}, c = [0, 0, 0, 0, 0];
  for (const b of br.blocs) { c[b.niveau]++; for (let k = b.niveau + 1; k < 5; k++) c[k] = 0; r[b.id] = c.slice(2, b.niveau + 1).join('.'); }
  return r;
}
export function parentDe(br, id) {
  const i = br.blocs.findIndex(b => b.id === id); if (i < 0) return null;
  for (let j = i - 1; j >= 0; j--) if (br.blocs[j].niveau < br.blocs[i].niveau) return br.blocs[j];
  return null;
}

/** Validation : ordre topologique (dépendances d'abord, sinon l'ordre du brouillon). Une étape est « bloquée » si elle est
 *  à trancher, ou si elle dépend (ou son bloc parent) d'une étape bloquée. Rend [{ id, texte, bloque }]. */
export function ordreValidation(br) {
  const parId = new Map(br.blocs.map(b => [b.id, b]));
  const fait = new Set(), ordre = [];
  const visite = (b, pile) => {
    if (fait.has(b.id) || pile.has(b.id)) return;
    pile.add(b.id);
    for (const d of b.depend) { const x = parId.get(d); if (x) visite(x, pile); }
    fait.add(b.id); ordre.push(b);
  };
  for (const b of br.blocs) visite(b, new Set());
  const bloques = new Set();
  for (const b of ordre) {
    const par = parentDe(br, b.id);
    if (b.etat === 'trancher' || b.depend.some(d => bloques.has(d)) || (par && bloques.has(par.id))) bloques.add(b.id);
  }
  const num = numeros(br);
  return ordre.map(b => ({ id: b.id, texte: `${num[b.id]} ${b.titre}`, bloque: bloques.has(b.id) }));
}

/** Résumé d'une ligne : « 9 blocs · 2 à trancher ». */
export const resume = br => `${br.blocs.length} bloc${br.blocs.length > 1 ? 's' : ''} · ${br.blocs.filter(b => b.etat === 'trancher').length} à trancher`;

/** Écriture de l'agent : garde les places sur la toile (@x,y) et les commentaires de l’utilisateur qu'il aurait oubliés. */
export function fusionAgent(ancien, neuf) {
  if (!ancien) return neuf;
  const A = new Map(ancien.blocs.map(b => [b.id, b]));
  for (const b of neuf.blocs) {
    const a = A.get(b.id); if (!a) continue;
    if (!Number.isFinite(b.x) && Number.isFinite(a.x)) { b.x = a.x; b.y = a.y; }
    const ici = new Set(b.commentaires.map(c => c.de + '|' + c.texte));
    for (const c of a.commentaires) if (c.de === 'moi' && !ici.has('moi|' + c.texte)) b.commentaires.push(c);
  }
  return neuf;
}
