// « Oublie X » (lot E, 06/12/2026, docs/memoire.md). L’utilisateur demande d'oublier un souvenir : Jacquard le retire de toutes
// les mémoires lues par les agents (profil de Suivi, memoire.md et memoire/*.md de chaque projet, propositions de
// rangement), et du reste de Suivi (journal de vie, _prive compris). En deux temps, jamais à l'aveugle :
//   1. apercu(texte) : les lignes trouvées, fichier par fichier (rien n'est touché) ;
//   2. oublier(texte, { ids }) : retire les lignes cochées (recalculées : une ligne changée entre-temps n'est pas retirée).
// Le journal note l'oubli SANS son contenu (nombre de lignes, fichiers, empreinte de la demande) : un oubli qui
// recopierait le souvenir dans le journal ne serait pas un oubli. Pas de copie de sauvegarde, pour la même raison.
// Hors de portée, à dessein : l'archive brute des conversations (Brut, data/archive : « insupprimable », c'est la preuve),
// les leçons (table lecons : méthode, pas souvenir) et les fils de conversation eux-mêmes.
// C'est le SERVEUR qui écrit, à la demande de l’utilisateur (commande /oublie ou route /api/memoire/oublier) : les agents, eux,
// n'ont toujours pas le droit de supprimer dans Suivi ni dans memoire.md (config/protege.yaml, insupprimables).
import { readFileSync, writeFileSync, existsSync, renameSync, readdirSync, statSync, appendFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';

const sansAccents = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '');
const forme = s => ` ${sansAccents(s).toLowerCase().replace(/[’']/g, "'").replace(/(\d)([a-z])/g, '$1 $2').replace(/([a-z])(\d)/g, '$1 $2').replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim()} `;
const VIDES = new Set('dans pour avec sans sous plus moins tres tout tous toute toutes cette celle celui leur leurs nous vous elle elles sont etre avoir fait faire aussi comme mais donc alors depuis entre chez vers quand dont que qui quoi les des une un le la de du et en au aux il je mon ma mes son sa ses est'.split(' '));
const mots = t => (forme(t).match(/[a-z0-9]+/g) || []).filter(w => (w.length >= 3 || /\d/.test(w)) && !VIDES.has(w));
const empreinte = t => createHash('sha256').update(forme(t)).digest('hex');
export const idLigne = (chemin, ligne) => createHash('sha1').update(`${chemin}\n${ligne}`).digest('hex').slice(0, 12);

export const MAX_LIGNES = 200;

/** La ligne parle-t-elle de X ? Phrase contenue telle quelle, ou tous les mots porteurs de X présents. Pur. */
export function correspond(ligne, texte) {
  const l = String(ligne || '');
  if (!l.trim() || /^\s*#/.test(l)) return false;
  const fl = forme(l), fx = forme(texte).trim();
  if (fx.length >= 4 && fl.includes(fx)) return true;
  const mx = [...new Set(mots(texte))];
  if (mx.length < 2) return false;
  const ml = new Set(fl.match(/[a-z0-9]+/g) || []);
  if (mx.every(w => ml.has(w))) return true;
  // Reformulation (« réponses courtes » pour « réponses très courtes ») : au moins 3 mots porteurs et 75 % présents.
  return mx.length >= 3 && mx.filter(w => ml.has(w)).length / mx.length >= 0.75;
}

/** Lignes d'un texte qui parlent de X : [{ n (1-based), ligne }]. Pur. */
export function lignesDe(texte, x) {
  return String(texte || '').split('\n').map((ligne, i) => ({ n: i + 1, ligne })).filter(o => correspond(o.ligne, x));
}

/** Retire de texte les lignes demandées (contenu exact attendu à ce numéro). Rend { texte, retirees }. Pur. */
export function sansLignes(texte, aRetirer) {
  const lignes = String(texte || '').split('\n');
  const parN = new Map(aRetirer.map(o => [o.n, o.ligne]));
  let retirees = 0;
  const reste = lignes.filter((l, i) => { if (parN.has(i + 1) && parN.get(i + 1) === l) { retirees++; return false; } return true; });
  return { texte: reste.join('\n'), retirees };
}

/** Tous les .md d'un dossier (récursif, sans dossiers cachés), bornés. */
export function mdDe(dossier, { max = 2000 } = {}) {
  const out = [];
  const pile = [dossier];
  while (pile.length && out.length < max) {
    const d = pile.pop();
    let es = []; try { es = readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of es) {
      if (e.name.startsWith('.')) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) pile.push(p); else if (/\.md$/i.test(e.name)) out.push(p);
    }
  }
  return out.sort();
}

function ecrireAtomique(fichier, texte) {
  const tmp = `${fichier}.oubli-${process.pid}.tmp`;
  writeFileSync(tmp, texte);
  renameSync(tmp, fichier);
}

/**
 * fichiers() → [{ chemin, etiquette, prive? }] : les fichiers où chercher (dédoublonnés ici).
 * journal(texte) : journal lisible (sans contenu). registre : fichier JSONL des oublis (sans contenu), facultatif.
 */
export function createOubli({ fichiers, journal = () => {}, registre = null, maintenant = () => new Date() }) {
  function sources() {
    const vus = new Set(); const out = [];
    for (const f of fichiers() || []) {
      if (!f?.chemin || vus.has(f.chemin) || !existsSync(f.chemin)) continue;
      try { if (!statSync(f.chemin).isFile()) continue; } catch { continue; }
      vus.add(f.chemin); out.push(f);
    }
    return out;
  }
  function verifier(texte) {
    const x = String(texte || '').replace(/\s+/g, ' ').trim();
    if (forme(x).trim().length < 4) throw new Error('dis ce qu’il faut oublier (4 caractères au moins)');
    if (x.length > 300) throw new Error('trop long : donne quelques mots du souvenir (300 caractères au plus)');
    return x;
  }
  function trouver(x) {
    const res = [];
    for (const f of sources()) {
      let t; try { t = readFileSync(f.chemin, 'utf8'); } catch { continue; }
      for (const o of lignesDe(t, x)) res.push({ id: idLigne(f.chemin, o.ligne), chemin: f.chemin, etiquette: f.etiquette || f.chemin, prive: !!f.prive, n: o.n, ligne: o.ligne });
    }
    return res;
  }

  /** Ce que « oublie X » retirerait. Ne touche à rien. */
  function apercu(texte) {
    const x = verifier(texte);
    const t = trouver(x);
    if (t.length > MAX_LIGNES) throw new Error(`${t.length} lignes correspondent : trop large, précise ce qu’il faut oublier`);
    return { texte: x, total: t.length, fichiers: new Set(t.map(o => o.chemin)).size, lignes: t.map(({ id, etiquette, prive, n, ligne }) => ({ id, fichier: etiquette, prive, n, ligne: ligne.trim().slice(0, 400) })) };
  }

  /** Retire les lignes cochées (ids de l'aperçu ; toutes si ids absent). Rend { retirees, fichiers: [{ fichier, retirees }] }. */
  function oublier(texte, { ids = null, fil = null } = {}) {
    const x = verifier(texte);
    const t = trouver(x);
    if (t.length > MAX_LIGNES) throw new Error('trop large : précise ce qu’il faut oublier');
    const voulu = ids ? new Set(ids.map(String)) : null;
    const choisies = t.filter(o => !voulu || voulu.has(o.id));
    const parFichier = new Map();
    for (const o of choisies) { if (!parFichier.has(o.chemin)) parFichier.set(o.chemin, { etiquette: o.etiquette, lignes: [] }); parFichier.get(o.chemin).lignes.push(o); }
    const bilan = [];
    for (const [chemin, { etiquette, lignes }] of parFichier) {
      const avant = readFileSync(chemin, 'utf8');
      const r = sansLignes(avant, lignes);
      if (!r.retirees) continue;
      ecrireAtomique(chemin, r.texte);
      bilan.push({ fichier: etiquette, retirees: r.retirees });
    }
    const total = bilan.reduce((s, b) => s + b.retirees, 0);
    const emp = empreinte(x).slice(0, 12);
    const quand = maintenant().toISOString();
    if (registre) { try { mkdirSync(dirname(registre), { recursive: true }); appendFileSync(registre, `${JSON.stringify({ date: quand, empreinte: emp, retirees: total, fichiers: bilan, fil, ignorees: ids ? t.length - choisies.length : 0 })}\n`); } catch {} }
    try { journal(total ? `Oubli demandé par l’utilisateur : ${total} ligne(s) retirée(s) de ${bilan.length} fichier(s) (${bilan.map(b => `${b.fichier} ×${b.retirees}`).join(', ')}). Contenu non recopié ; empreinte ${emp}.` : `Oubli demandé par l’utilisateur : rien retiré (empreinte ${emp}).`); } catch {}
    return { ok: true, retirees: total, fichiers: bilan, empreinte: emp };
  }

  return { apercu, oublier, sources };
}

/** Lecture de la commande : « /oublie X » (aperçu). Rend X, ou null si ce n'est pas la commande. Pur. */
export function lireCommandeOubli(texte) {
  const m = /^\/oubli(?:e|er)?(?:\s+([\s\S]*))?$/i.exec(String(texte || '').trim());
  return m ? (m[1] || '').trim() : null;
}
