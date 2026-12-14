// Rangement de nuit des mémoires de projets (01/12/2026, audit mémoire, point M3). Routine « ranger-memoires » (04:00) :
// un petit modèle (claude:haiku, sans outil, effort bas) range chaque projets/<projet>/memoire.md : regroupe les doublons,
// retire ce qui est périmé, garde TOUT ce qui est encore vrai. Le serveur décide de ce qu'il en fait :
//   - fichier « insupprimable » de config/protege.yaml (projets/jacquard/memoire.md) : JAMAIS réécrit ; le texte rangé va
//     dans memoire.propose.md à côté, et une ligne dans le point du matin ;
//   - autres : copie de la version précédente gardée (data/memoire-rangement/versions/<projet>/<date>.md), puis écriture
//     SEULEMENT si chaque ligne de décision ou de préférence de l'ancien texte se retrouve dans le nouveau (contrôle simple,
//     sans modèle) ; sinon proposition (memoire.propose.md), comme pour un fichier protégé ;
//   - projets sensibles (et leurs sous-projets), fichiers qui citent du privé (N3) : exclus, jamais envoyés au modèle ;
//   - un fichier inchangé depuis le dernier rangement n'est pas relu (empreinte notée) ; au plus `max_par_nuit` fichiers.
// Réglages (non noyau) : jacquard.yaml / local.yaml › memoire_rangement (voir reglagesRangement).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { citeN3, sensibleProjet } from './prive.mjs';

export const MEMOIRE = 'memoire.md';
export const PROPOSITION = 'memoire.propose.md';
export function reglagesRangement(r = {}) {
  const n = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);
  return {
    actif: r.actif !== false && (!process.env.JACQUARD_TEST_DIR || process.env.JACQUARD_RANGEMENT === '1'),
    modeles: Array.isArray(r.modeles) && r.modeles.length ? r.modeles.map(String) : ['claude:haiku'],
    max_par_nuit: n(r.max_par_nuit, 8),
    min_car: n(r.min_car, 1200),        // en dessous : rien à ranger
    max_car: n(r.max_car, 40000),       // au-dessus : trop gros pour un petit modèle, laissé tel quel (signalé)
    delai_s: n(r.delai_s, 120),
  };
}

const sansAccents = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '');
/** Forme comparable d'une ligne : sans puce, sans casse, sans accents, sans ponctuation ni espaces multiples. Pur. */
export const normaliser = l => sansAccents(l).toLowerCase().replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+|#+\s*)/, '').replace(/[*_`"«»“”'’.,;:!?()[\]]/g, ' ').replace(/\s+/g, ' ').trim();
const RE_RUBRIQUE = /^#{1,4}\s*(d[ée]cisions?|pr[ée]f[ée]rences?|r[èe]gles?|choix)\b/i;
const RE_DECISION = /\b(d[ée]cid|d[ée]cision|pr[ée]f[èée]r|toujours|jamais|r[èe]gle|choisi|retenu|ne (pas|jamais|plus)|interdit|obligatoire|valid[ée])/i;
/** Lignes de décision ou de préférence d'une mémoire : sous une rubrique Décisions/Préférences/Règles, ou qui en ont les mots. Pur. */
export function lignesDecision(texte) {
  const out = []; let dans = false;
  for (const l of String(texte || '').split('\n')) {
    if (/^#{1,4}\s/.test(l)) { dans = RE_RUBRIQUE.test(l); continue; }
    if (!l.trim()) continue;
    if (dans || RE_DECISION.test(l)) { const n = normaliser(l); if (n.length >= 6) out.push({ ligne: l.trim(), n }); }
  }
  return out;
}
/** Contrôle : chaque ligne de décision de l'ancien texte se retrouve (forme normalisée) dans le nouveau. Pur. */
export function gardeDecisions(ancien, nouveau) {
  const lignesN = new Set(String(nouveau || '').split('\n').map(normaliser));
  const N = normaliser(nouveau);   // tout le texte sur une ligne : une décision regroupée avec une autre se retrouve aussi
  const manquent = lignesDecision(ancien).filter(d => !lignesN.has(d.n) && !N.includes(d.n)).map(d => d.ligne);
  return { ok: !manquent.length, manquent };
}
/** Motifs « insupprimables » de protege.yaml. */
export function insupprimables(protegeTexte) {
  try { return (YAML.parse(protegeTexte || '')?.insupprimables || []).map(m => { try { return new RegExp(m, 'i'); } catch { return null; } }).filter(Boolean); } catch { return []; }
}
export const estInsupprimable = (chemin, motifs) => motifs.some(re => re.test(String(chemin).replace(/\\/g, '/')));
/** Texte rendu par le modèle → mémoire (sans bloc de code autour, sans préambule). null si illisible. Pur. */
export function lireSortie(texte) {
  let t = String(texte || '').trim();
  const m = t.match(/```(?:markdown|md)?\s*\n([\s\S]*?)\n```/);
  if (m) t = m[1].trim();
  if (/^RIEN\b/i.test(t)) return { rien: true };
  if (t.length < 40 || !/\n/.test(t)) return null;
  return { texte: `${t}\n` };
}

export const SYSTEME = `Tu ranges la mémoire longue d'un projet de Jacquard (fichier memoire.md, Markdown). Règles strictes :
- regroupe les doublons (même idée dite deux fois → une seule ligne) et range sous des rubriques claires ;
- retire seulement ce qui est clairement PÉRIMÉ (remplacé plus bas par une information plus récente, ou daté et dépassé) ;
- garde TOUT ce qui est encore vrai, et recopie MOT POUR MOT chaque ligne de décision, de règle ou de préférence ;
- n'invente rien, n'ajoute aucune information, ne résume pas une décision ;
- réponds par le fichier complet rangé, en Markdown, sans préambule ni commentaire. Si rien n'est à ranger, réponds « RIEN ».`;

const empreinte = t => createHash('sha256').update(String(t)).digest('hex').slice(0, 16);

/**
 * modele({ systeme, prompt }) → texte | null (petit modèle, sans outil). journal(texte). dataDir : data/ (versions, état).
 * Rend { ok, ranges, proposes, inchanges, exclus, erreurs, lignesMatin }.
 */
export function createRangementMemoires({ db, projectDir, root, dataDir, modele, reglages = () => ({}), journal = () => {}, protegeYaml = () => { try { return readFileSync(join(root, 'config', 'protege.yaml'), 'utf8'); } catch { return ''; } }, maintenant = () => new Date() }) {
  const R = () => reglagesRangement(reglages() || {});
  const dossier = join(dataDir, 'memoire-rangement');
  const fEtat = join(dossier, 'etat.json');
  const lireEtat = () => { try { return JSON.parse(readFileSync(fEtat, 'utf8')); } catch { return { empreintes: {}, matin: [] }; } };
  const ecrireEtat = e => { mkdirSync(dossier, { recursive: true }); writeFileSync(fEtat, JSON.stringify(e, null, 1)); };

  async function passer({ forcer = false } = {}) {
    const r = R();
    const res = { ok: true, ranges: [], proposes: [], inchanges: [], exclus: [], erreurs: [], lignesMatin: [] };
    if (!r.actif && !forcer) return { ...res, rien: true, info: 'rangement des mémoires coupé' };
    const etat = lireEtat(); etat.empreintes = etat.empreintes || {};
    const motifs = insupprimables(protegeYaml());
    const jour = maintenant().toISOString().slice(0, 10);
    let faits = 0;
    for (const p of db.listProjects()) {
      if (faits >= r.max_par_nuit) break;
      if (sensibleProjet(db, p.id)) { res.exclus.push({ projet: p.id, raison: 'sensible' }); continue; }
      let dir; try { dir = projectDir(p.id); } catch { continue; }
      const f = join(dir, MEMOIRE);
      if (!existsSync(f)) continue;
      const ancien = readFileSync(f, 'utf8');
      if (ancien.trim().length < r.min_car) continue;
      if (ancien.length > r.max_car) { res.exclus.push({ projet: p.id, raison: 'trop long' }); continue; }
      if (citeN3(ancien)) { res.exclus.push({ projet: p.id, raison: 'privé (N3)' }); continue; }
      const emp = empreinte(ancien);
      if (etat.empreintes[p.id] === emp && !forcer) { res.inchanges.push(p.id); continue; }
      faits++;
      let sortie = null;
      try { sortie = lireSortie(await modele({ systeme: SYSTEME, prompt: `Projet : ${p.name}\n\n<memoire>\n${ancien}\n</memoire>` })); }
      catch (e) { res.erreurs.push({ projet: p.id, erreur: String(e.message || e).slice(0, 200) }); continue; }
      if (!sortie) { res.erreurs.push({ projet: p.id, erreur: 'réponse du modèle illisible' }); continue; }
      // Une décision peut arriver pendant que le modèle travaille sur l'ancienne version.
      try {
        if (readFileSync(f, 'utf8') !== ancien) {
          res.exclus.push({ projet: p.id, raison: 'modifié pendant le rangement' });
          continue;
        }
      } catch (e) {
        if (e.code === 'ENOENT') res.exclus.push({ projet: p.id, raison: 'supprimé pendant le rangement' });
        else res.erreurs.push({ projet: p.id, erreur: String(e.message).slice(0, 200) });
        continue;
      }
      if (sortie.rien || normaliser(sortie.texte) === normaliser(ancien)) { etat.empreintes[p.id] = emp; res.inchanges.push(p.id); continue; }
      const ctrl = gardeDecisions(ancien, sortie.texte);
      const protege = estInsupprimable(f, motifs);
      if (protege || !ctrl.ok) {
        const fp = join(dir, PROPOSITION);
        writeFileSync(fp, `<!-- Proposition de rangement du ${jour} (routine ranger-memoires). ${protege ? 'Fichier protégé (insupprimable) : jamais réécrit par Jacquard.' : `Pas appliquée : ${ctrl.manquent.length} ligne(s) de décision absente(s) du texte rangé.`} Pour l'adopter : relire puis remplacer memoire.md à la main. -->\n${ctrl.ok ? '' : `<!-- Lignes perdues :\n${ctrl.manquent.map(l => `  ${l.replace(/--/g, '—')}`).join('\n')}\n-->\n`}\n${sortie.texte}`);
        etat.empreintes[p.id] = emp;
        res.proposes.push({ projet: p.id, fichier: fp, protege, manquent: ctrl.manquent.length });
        res.lignesMatin.push(`Mémoire de « ${p.name} » : rangement proposé (${protege ? 'fichier protégé' : `${ctrl.manquent.length} décision(s) à vérifier`}) dans ${PROPOSITION}, à relire`);
        continue;
      }
      const dv = join(dossier, 'versions', String(p.id).replace(/[^\w.-]/g, '_'));
      mkdirSync(dv, { recursive: true });
      const copie = join(dv, `${maintenant().toISOString().replace(/[:.]/g, '-')}.md`);
      copyFileSync(f, copie);
      writeFileSync(f, sortie.texte);
      etat.empreintes[p.id] = empreinte(sortie.texte);
      res.ranges.push({ projet: p.id, avant: ancien.length, apres: sortie.texte.length, copie });
    }
    etat.dernier = { le: maintenant().toISOString(), ranges: res.ranges.length, proposes: res.proposes.length, erreurs: res.erreurs.length };
    etat.matin = res.lignesMatin.length ? [{ jour, lignes: res.lignesMatin }] : (etat.matin || []).filter(m => m.jour === jour);
    ecrireEtat(etat);
    if (res.ranges.length || res.proposes.length || res.erreurs.length) journal(`Rangement des mémoires : ${res.ranges.length} rangée(s), ${res.proposes.length} proposition(s), ${res.erreurs.length} erreur(s)`);
    return res;
  }
  /** Lignes pour le point du matin (propositions de la nuit). */
  function lignesMatin() {
    const jour = maintenant().toISOString().slice(0, 10), hier = new Date(maintenant().getTime() - 86400e3).toISOString().slice(0, 10);
    return (lireEtat().matin || []).filter(m => m.jour === jour || m.jour === hier).flatMap(m => m.lignes).slice(0, 5);
  }
  return { passer, lignesMatin, etat: () => lireEtat() };
}

/** Appel d'un petit modèle sans outil (même méthode que server/retrospective.mjs) : premier modèle disponible qui répond. */
export function petitModele({ db, getProviders, resolveChain, disponible = p => p.status().catch(() => ({ ok: false })), modeles = () => ['claude:haiku'], delai_s = () => 120, kind = 'rangement-memoire' }) {
  return async ({ systeme, prompt }) => {
    const raisons = [];   // pourquoi aucun modèle n'a répondu (statut du fournisseur, erreur) : sert à la santé profonde
    for (const sel of modeles()) {
      const [id, model = ''] = String(sel).split(':');
      const fournisseurs = getProviders();
      if (!fournisseurs.byId?.[id] && !fournisseurs.pauses?.[id]) { raisons.push(`${id} : fournisseur introuvable`); continue; }
      let chain = []; try { chain = resolveChain(`${id}:${model}`, { role: 'verification', project: null }); } catch {}
      for (const { provider, model: mod } of chain) {
        const sondeNas = kind === 'sante-profonde' && provider.type === 'codex-cli'
          && (provider.conversationNasDemandee || provider.fullTranscriptEachTurn);
        const st = await disponible(provider).catch(e => ({ ok: false, detail: e.message }));
        if (sondeNas && (!st.ok || st.capacites?.conversation?.ok === false))
          throw new Error('Route conversationnelle Codex indisponible : ' + (st.capacites?.conversation?.detail || st.detail || 'superviseur inaccessible'));
        if (!st.ok) { raisons.push(`${provider.id} : ${String(st.detail || 'indisponible').slice(0, 160)}`); continue; }
        const t0 = Date.now(); let text = '', usage = null;
        try {
          const req = provider.supportsHistory ? { history: [{ role: 'system', content: systeme }, { role: 'user', content: prompt }] } : { prompt };
          // Même transport qu'un fil, avec un seul outil de diagnostic sans données, ni jeton de Jacquard.
          const agent = sondeNas ? { sondeConversation: true, sandbox: 'read-only', effort: 'low',
            mcpConfig: { mcpServers: { jacquard: { command: process.execPath, args: [fileURLToPath(new URL('./mcp-sante.mjs', import.meta.url))] } } } }
            : provider.type === 'claude-cli' ? { tools: [], ephemeral: true, effort: 'low' } : {};
          for await (const ev of provider.chat({ ...req, systemPrompt: systeme, model: mod, signal: AbortSignal.timeout(delai_s() * 1000), agent })) {
            if (ev.type === 'text') text += ev.text; else if (ev.type === 'done') { usage = ev.usage; if (!text.trim() && ev.final) text = ev.final; }
          }
          if (sondeNas && !text.trim()) throw new Error('réponse vide');
          db.addRun({ thread_id: null, project_id: null, kind, provider: provider.id, model: mod, niveau: 'lecture', incognito: 0, duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString(),
            input_tokens: usage?.input_tokens, output_tokens: usage?.output_tokens, cache_tokens: usage?.cache_tokens, cost_equiv_usd: usage?.cost_equiv_usd, modele_exact: usage?.modele_exact });
          if (text.trim()) return text;
          raisons.push(`${provider.id} : réponse vide`);
        } catch (e) {
          db.addRun({ thread_id: null, project_id: null, kind, provider: provider.id, model: mod, ok: false, erreur: e.message, duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString() });
          if (sondeNas) throw new Error('Route conversationnelle Codex : ' + String(e.message).slice(0, 120));
          raisons.push(`${provider.id} : ${String(e.message).slice(0, 160)}`);
        }
      }
    }
    throw new Error(`aucun petit modèle disponible${raisons.length ? ` (${raisons.join(' ; ')})` : ''}`);
  };
}
