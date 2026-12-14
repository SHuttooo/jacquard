// Retour d'une porte qui refuse un lot (10/12). Les suites qu'un agent ne peut pas lancer dans son bac (Chromium, Docker,
// garde, banc complet) tournent seulement à une porte : l'intégration groupée (banc), ou le recalage de la file next après
// une mise en service. Quand la porte refuse un lot, avant ce module, le lot sortait de la file et sa fiche était rouverte
// avec une raison coupée à 400 caractères ; le fil du chantier n'en savait rien et personne ne reprenait le travail.
//
// signaler({ lot, porte, raison, sortie }) :
//   1. la fiche du lot est rouverte (« nouveau ») et reçoit un constat avec la SORTIE EXACTE (fin, au plus SORTIE_MAX) ;
//   2. le fil du chantier reçoit cette sortie et la consigne de corriger sur sa branche, puis de relivrer ; prevenir()
//      le relance (tour court s'il dort, message glissé s'il travaille) ;
//   3. un même refus (lot + sortie) n'est signalé qu'une fois.
// Dépôt pour une porte qui tourne hors du serveur (intégration groupée par scripts) : un fichier JSON
// { lot | branche, porte, raison, sortie } dans dossier() ; passer() le traite puis le range dans dossier()/traites/.
// dossier() = data/deploiements/retours-porte : zone intouchable des agents (protege.yaml, et masquée dans les bacs) ;
// seule la porte y dépose, jamais un agent (sinon il pourrait relancer des fils ou écrire dans des fiches).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { masquerSortie } from './masque-secrets.mjs';

export const SORTIE_MAX = 4000;
// Texte venu d'une porte (sortie de tests, raison) avant la fiche et le fil (10/12) : borné (la fin est gardée), secrets
// masqués (même détecteur que les sorties d'outils), jetons de Jacquard et chemins privés (_prive, Brut) remplacés.
export function nettoyerTexte(s, n = SORTIE_MAX) {
  let t = String(s || '').replace(/\r/g, '').trimEnd();
  if (t.length > n) t = `…${t.slice(-n)}`;
  t = masquerSortie(t);
  t = t.replace(/\b(JACQUARD_[A-Z_]*(?:TOKEN|JETON|CLE|SECRET)[A-Z_]*)(\s*[=:]\s*)["']?[^\s"']+/g, '$1$2[masqué]');
  t = t.replace(/[^\s"'`()<>]*\/(?:_prive|Brut)(?:\/[^\s"'`()<>]*)?/g, '[chemin privé]');
  return t;
}
const finDe = (s, n = SORTIE_MAX) => nettoyerTexte(s, n);

/** Message au fil du chantier (pur). */
export function messageRetour({ lot, porte, raison, sortie }) {
  const s = finDe(sortie);
  return [
    `⛔ La porte « ${porte} » a refusé ton lot ${lot.id ?? '?'} « ${lot.titre || ''} » (branche ${lot.branche || '?'}) : ${raison || 'suite rouge'}.`,
    s ? `Sortie exacte :\n\`\`\`\n${s}\n\`\`\`` : 'Pas de sortie transmise.',
    `Corrige sur ta branche ${lot.branche || ''}, dans ton chantier : reproduis avec le test ciblé si ton bac le permet, sinon raisonne sur cette sortie. Relance tes tests ciblés, puis livre de nouveau (livrer_chantier). Si la correction demande encore Chromium, Docker ou le garde, écris « à vérifier hors bac » : la porte la revérifiera.`,
  ].join('\n\n');
}

/**
 * Lot refusé AVANT d'entrer dans la file next (10/12 : porte d'un lot Évolution livré hors file) : retrouvé par sa
 * branche chantier/<id du fil> ; rend un lot réduit { branche, fil, titre } (sans fiche ni numéro), ou null. Pur.
 */
export function lotHorsFile({ branche, resoudre = () => null } = {}) {
  const m = String(branche || '').match(/^chantier\/([\w-]{8,})(?:\/travail)?$/);
  if (!m) return null;
  let r = null; try { r = resoudre(m[1]); } catch {}
  const t = r?.thread; if (!t?.id) return null;
  return { id: null, branche: String(branche), fil: t.id, titre: t.title || '', fiche: null, horsFile: true };
}

export function createRetourPorte({ resoudreFil = () => null, dossier = () => null, dossierFiches = () => null, prevenir = () => false, suivreFiche = () => null, trouverLot = () => null, journal = () => {}, maintenant = () => Date.now() } = {}) {
  const vus = new Set();
  const cleDe = (lot, sortie) => `${lot.id ?? lot.branche}:${createHash('sha256').update(String(sortie || '')).digest('hex').slice(0, 16)}`;

  function constat(fiche, texte) {
    const d = dossierFiches(); if (!d || !/^[0-9a-f]{12}$/.test(String(fiche || ''))) return false;
    const f = join(d, `${fiche}.json`); if (!existsSync(f)) return false;
    try { const x = JSON.parse(readFileSync(f, 'utf8')); x.constats = [...(x.constats || []), texte]; x.derniere = new Date(maintenant()).toISOString(); writeFileSync(f, JSON.stringify(x, null, 1)); return true; } catch { return false; }
  }

  function signaler({ lot, porte = 'porte', raison = '', sortie = '' } = {}) {
    if (!lot) return { ok: false, error: 'lot inconnu' };
    raison = nettoyerTexte(raison, 400); porte = nettoyerTexte(porte, 80);
    const cle = cleDe(lot, sortie);
    if (vus.has(cle)) return { ok: true, deja: true };
    vus.add(cle);
    const le = new Date(maintenant()).toISOString();
    let fiche = false;
    if (lot.fiche) {
      try { suivreFiche(lot.fiche, { statut: 'nouveau', raison: `${porte} : ${raison}`.slice(0, 400), par: 'porte', thread_id: lot.fil || null }); } catch {}
      fiche = constat(lot.fiche, `${le.slice(0, 16)} : refusé par ${porte} (lot ${lot.id ?? '?'}, ${lot.branche || '?'}) — ${raison}\n${finDe(sortie)}`);
    }
    let fil = false;
    if (lot.fil) { try { fil = !!prevenir(lot.fil, messageRetour({ lot, porte, raison, sortie }), lot); } catch {} }
    journal(`Porte ${porte} : lot ${lot.id ?? '?'} (${lot.branche || '?'}) refusé — retour ${fiche ? 'dans la fiche' : 'sans fiche'}, ${fil ? 'fil du chantier relancé' : 'fil non relancé'}`);
    return { ok: true, fiche, fil };
  }

  /** Dépôts d'une porte hors serveur : chaque fichier JSON est traité une fois puis rangé dans traites/. */
  function passer() {
    const d = dossier(); if (!d || !existsSync(d)) return [];
    const res = [];
    for (const n of readdirSync(d).filter(x => x.endsWith('.json')).sort()) {
      const f = join(d, n); let r;
      try {
        const x = JSON.parse(readFileSync(f, 'utf8'));
        const lot = trouverLot({ id: x.lot ?? null, branche: x.branche ?? null }) || lotHorsFile({ branche: x.branche, resoudre: resoudreFil });
        r = lot ? signaler({ lot, porte: x.porte || 'intégration groupée', raison: x.raison || '', sortie: x.sortie || '' }) : { ok: false, error: `lot introuvable (${x.lot ?? x.branche ?? '?'})` };
      } catch (e) { r = { ok: false, error: e.message }; }
      if (!r.ok) journal(`Porte : dépôt ${n} non traité (${r.error})`);
      try { mkdirSync(join(d, 'traites'), { recursive: true }); renameSync(f, join(d, 'traites', n)); } catch {}
      res.push({ fichier: n, ...r });
    }
    return res;
  }
  return { signaler, passer };
}
