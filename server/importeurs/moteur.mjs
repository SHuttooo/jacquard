// Import des exports de conversations dans Brut/conversations/ (ajout seul, jamais d'écrasement).
//   Brut/conversations/{source}/exports/AAAA-MM-JJ_{sha8}/  copie (masquée si secrets) + manifeste.json
//   Brut/conversations/{source}/fils/AAAA/MM/AAAA-MM-JJ_{slug}_{id court}.jsonl (+ .md lisible)
//   Brut/conversations/_index/{exports,conversations,fichiers}.jsonl  (ajout seul : la dernière ligne d'une clé fait foi)
// {source} vaut chatgpt, claude-ai, gemini, antigravity, discord, ou claude-code/pc | claude-code/nas.
// L'original n'est jamais modifié, déplacé ni effacé : il est seulement lu.
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, copyFileSync, renameSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, basename, extname, resolve } from 'node:path';
import { masquer, masquerJson, compterTypes } from './secrets.mjs';
import { ouvrirEntree, sha256, sha256Fichier, estTexte, slug, idCourt, couper } from './commun.mjs';
import { ecrireZip } from './zip.mjs';
import chatgpt from './chatgpt.mjs';
import claudeAi from './claude-ai.mjs';
import claudeCode from './claude-code.mjs';
import gemini from './gemini.mjs';
import antigravity from './antigravity.mjs';
import discord from './discord.mjs';
import codex from './codex.mjs';
import jacquard from './jacquard.mjs';
import { rangTitre } from './titres.mjs';
import { verrouIndex } from './verrou.mjs';

export const LECTEURS = [chatgpt, claudeAi, claudeCode, gemini, antigravity, discord, codex, jacquard];
export const SOURCES = LECTEURS.map(l => l.source);

const lignesJsonl = f => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : []);
const ajouter = (f, objets) => { if (!objets.length) return; mkdirSync(dirname(f), { recursive: true }); appendFileSync(f, objets.map(o => JSON.stringify(o)).join('\n') + '\n', 'utf8'); };
const cleMessage = m => (m.id ? `id:${m.id}` : `h:${sha256(`${m.role}|${m.horodatage}|${m.texte}`)}`);
const jour = d => new Date(d).toISOString().slice(0, 10);

export function detecter(entree, source = 'auto') {
  if (source && source !== 'auto') {
    const l = LECTEURS.find(x => x.source === source);
    if (!l) throw new Error(`source inconnue : ${source} (connues : ${SOURCES.join(', ')})`);
    return l;
  }
  let meilleur = null, score = 0;
  for (const l of LECTEURS) { let s = 0; try { s = l.detecter(entree); } catch {} if (s > score) { score = s; meilleur = l; } }
  return meilleur;
}

// Index en mémoire (lu une fois par import).
function chargerIndex(conv) {
  const I = join(conv, '_index');
  const exports = new Map(lignesJsonl(join(I, 'exports.jsonl')).map(x => [x.sha256, x]));
  const conversations = new Map();
  const parId = new Map(); // id → clés (même conversation vue depuis plusieurs machines)
  for (const x of lignesJsonl(join(I, 'conversations.jsonl'))) {
    const cle = `${x.dossier}|${x.id}`;
    conversations.set(cle, x);
    if (!parId.has(x.id)) parId.set(x.id, new Set());
    parId.get(x.id).add(cle);
  }
  const fichiers = new Map(lignesJsonl(join(I, 'fichiers.jsonl')).map(x => [x.sha256, x.chemin]));
  return { I, exports, conversations, fichiers, parId };
}
export { chargerIndex };

// Champs d'enrichissement de l'index (titre corrigé, rattachements) : calculés à chaque passage, gardés d'un passage
// à l'autre. Un titre n'est remplacé que par un titre d'un rang au moins égal (voir titres.mjs).
export const CHAMPS_ENRICHIS = ['titre', 'titre_source', 'titre_origine', 'parent_conv_id', 'projet', 'cwd', 'lance_depuis'];
export function enrichir(connue, c, dossierSource) {
  const o = {};
  const nouveauRang = rangTitre(c.titre_origine || 'premier-message');
  const rangConnu = connue ? rangTitre(connue.titre_origine || 'premier-message') : -1;
  if (connue && rangConnu > nouveauRang) { o.titre = connue.titre; o.titre_origine = connue.titre_origine; }
  else { o.titre = couper(c.titre || 'Sans titre', 90); o.titre_origine = c.titre_origine || 'premier-message'; }
  // Titre d'origine : celui du premier import (nom du fichier), sinon celui que la source donnait.
  const source = connue ? (connue.titre_source || connue.titre) : (c.titre_source ? couper(c.titre_source, 90) : null);
  if (source && source !== o.titre) o.titre_source = source;
  const parent = c.parent_id || c.meta?.session_parente || connue?.parent_conv_id;
  if (parent) o.parent_conv_id = String(parent).includes('|') ? String(parent) : `${dossierSource}|${parent}`;
  if (c.projet || connue?.projet) o.projet = c.projet || connue.projet;
  const cwd = c.meta?.dossier || connue?.cwd;
  if (cwd) o.cwd = masquer(String(cwd)).texte;
  if (c.lance_depuis || connue?.lance_depuis) o.lance_depuis = c.lance_depuis || connue.lance_depuis;
  return o;
}
const memeEnrichissement = (a, b) => CHAMPS_ENRICHIS.every(k => (a?.[k] ?? null) === (b?.[k] ?? null));

function nomAuteur(m) {
  if (m.auteur === 'proprio') return 'L’utilisateur';
  if (m.role === 'tool') return 'Outil';
  if (m.role === 'system') return 'Système';
  return m.auteur || m.role;
}
function blocMd(m) {
  const quand = m.horodatage ? m.horodatage.replace('T', ' ').slice(0, 16) : '?';
  const alt = m.branche_alternative ? ' · branche alternative' : '';
  const pj = m.pieces_jointes?.length ? `\n\n_Pièces jointes : ${m.pieces_jointes.join(', ')}_` : '';
  if (m.role === 'tool') return `> ${quand} ${m.texte.replace(/\n/g, ' ')}\n\n`;
  return `### ${nomAuteur(m)} — ${quand}${alt}\n\n${m.texte}${pj}\n\n`;
}

// Copie masquée d'un fichier texte. Renvoie { donnees: Buffer, secrets: [] }.
function masquerFichier(rel, buf) {
  const t = buf.toString('utf8');
  const ext = extname(rel).toLowerCase();
  const secrets = [];
  if (ext === '.json') {
    try { const v = masquerJson(JSON.parse(t.replace(/^﻿/, '')), secrets); return { donnees: secrets.length ? Buffer.from(JSON.stringify(v), 'utf8') : buf, secrets }; } catch {}
  }
  if (ext === '.jsonl') {
    let change = false;
    const out = t.split('\n').map(l => {
      if (!l.trim()) return l;
      try { const s = []; const v = masquerJson(JSON.parse(l), s); if (s.length) { change = true; secrets.push(...s); return JSON.stringify(v); } return l; }
      catch { const r = masquer(l); if (r.secrets.length) { change = true; secrets.push(...r.secrets); } return r.texte; }
    });
    return { donnees: change ? Buffer.from(out.join('\n'), 'utf8') : buf, secrets };
  }
  const r = masquer(t);
  return { donnees: r.secrets.length ? Buffer.from(r.texte, 'utf8') : buf, secrets: r.secrets };
}

// Importe un export (zip, dossier ou fichier). brut = dossier Brut (racine/Brut). essai = rien n'est écrit.
// Dossier de la source dans Brut/conversations : claude-code/<machine> ; pour les autres sources, <source> sur le PC
// Windows historique (« pc ») et <source>/<machine> ailleurs (ex. codex/pc-ubuntu).
export function dossierDe(source, machine) {
  if (source === 'claude-code') return `claude-code/${machine || machineParDefaut()}`;
  return machine && machine !== 'pc' && ['codex', 'antigravity'].includes(source) ? `${source}/${machine}` : source;
}
export const machineParDefaut = () => process.platform === 'win32' ? 'pc' : process.env.JACQUARD_MACHINE || 'nas';

// Importe un export (zip, dossier ou fichier). brut = dossier Brut (racine/Brut). essai = rien n'est écrit.
// Mode synchro (copieExport: false) : pas de copie de l'export ni de manifeste (la source est lue en place, fichier par
// fichier, par server/importeurs/incremental.mjs) ; refExport nomme le passage (ex. synchro/pc/2026-11-26).
// entree : une entrée déjà ouverte (liste de fichiers filtrée) au lieu de chemin.
export function importer(chemin, { source = 'auto', brut, essai = false, machine = null, identites = {}, maintenant = new Date(), copieExport = true, refExport = null, entree: entreeDonnee = null, titres = null } = {}) {
  if (!brut) throw new Error('dossier Brut non précisé');
  const CONV = join(brut, 'conversations');
  const rapport = { chemin, source: null, statut: null, conversations: { nouvelles: 0, mises_a_jour: 0, inchangees: 0, enrichies: 0 }, messages: { total: 0, nouveaux: 0 }, secrets_messages: {}, secrets_export: {}, non_lus: [], export: null, doublons: 0 };
  let entree;
  try { entree = entreeDonnee || ouvrirEntree(resolve(chemin)); } catch (e) { return { ...rapport, statut: 'erreur', erreur: `illisible : ${e.message}` }; }
  let verrou = null;
  try {
    const lecteur = detecter(entree, source);
    if (!lecteur) return { ...rapport, statut: 'non-reconnu', erreur: `format non reconnu (${entree.type}, ${entree.fichiers.length} fichier(s))` };
    rapport.source = lecteur.source;
    if (!essai) verrou = verrouIndex(join(CONV, '_index'));
    const idx = chargerIndex(CONV);
    // Empreinte de l'export : du fichier, ou (dossier) des fichiers lus. En synchro : pas d'empreinte (la source bouge).
    let shaExport = !copieExport || entree.type === 'dossier' ? null : sha256Fichier(entree.chemin);
    if (shaExport && idx.exports.has(shaExport)) return { ...rapport, statut: 'deja-importe', export: idx.exports.get(shaExport).chemin };
    const mach = lecteur.source === 'claude-code' ? (machine || machineParDefaut()) : machine;
    const res = lecteur.lire(entree, { machine: mach, identites, titres });
    const dossierSource = dossierDe(lecteur.source, mach);
    const fichiersExport = [...new Set([...(res.fichiersUtilises || []), ...(res.piecesJointes || [])])];
    const shaFichiers = new Map();
    if (copieExport && entree.type === 'dossier') {
      for (const f of fichiersExport) shaFichiers.set(f, sha256Fichier(entree.cheminReel(f)));
      shaExport = sha256([...shaFichiers.entries()].map(([f, s]) => `${f}\t${s}`).join('\n'));
      if (idx.exports.has(shaExport)) return { ...rapport, statut: 'deja-importe', export: idx.exports.get(shaExport).chemin };
    }
    const dossierExport = copieExport ? `${jour(maintenant)}_${shaExport.slice(0, 8)}` : (refExport || `synchro/${mach || 'pc'}/${jour(maintenant)}`).split('/').pop();
    const relExport = copieExport ? `${dossierSource}/exports/${dossierExport}` : (refExport || `synchro/${mach || 'pc'}/${jour(maintenant)}`);
    rapport.export = relExport;
    rapport.non_lus = res.nonLus || [];

    // ---- Conversations ----
    const lignesIndex = [];
    const secretsMsg = [];
    for (const c of res.conversations) {
      const cle = `${dossierSource}|${c.id}`;
      const connue = idx.conversations.get(cle);
      const enr = enrichir(connue, c, dossierSource);
      // Titre écrit dans les messages et l'en-tête d'un NOUVEAU fil ; un fil existant garde le sien (ajout seul).
      const titre = connue ? (connue.titre_source || connue.titre) : enr.titre;
      const msgs = c.messages.map(m => {
        const r = masquer(String(m.texte ?? ''));
        secretsMsg.push(...r.secrets);
        const texte = r.texte;
        const o = {
          id: m.id || null, conv_id: String(c.id), source: lecteur.source, ...(mach ? { machine: mach } : {}), canal: c.canal || lecteur.source,
          conversation_titre: titre, horodatage: m.horodatage || null, role: m.role, auteur: m.auteur, modele: m.modele || null, texte,
          pieces_jointes: (m.pieces_jointes || []).map(p => masquer(String(p)).texte), parent_id: m.parent_id || null,
          sha256_texte: sha256(texte), export_ref: relExport,
          ...(m.branche_alternative ? { branche_alternative: true } : {}), ...(m.est_dicte ? { est_dicte: true } : {}),
        };
        if (!o.id) o.id = cleMessage(o).slice(2);
        return o;
      });
      rapport.messages.total += msgs.length;
      let chemin, nouveaux;
      if (connue) {
        chemin = connue.chemin;
        const vus = new Set(lignesJsonl(join(CONV, chemin)).filter(x => x.type !== 'conversation').map(cleMessage));
        nouveaux = msgs.filter(m => !vus.has(cleMessage(m)));
        if (!nouveaux.length) {
          // Rien de nouveau, mais un meilleur titre ou un rattachement : une ligne d'index de plus (le fil ne bouge pas).
          if (!memeEnrichissement(connue, enr)) {
            const e2 = { ...connue, ...enr, mis_a_jour: maintenant.toISOString() };
            for (const k of CHAMPS_ENRICHIS) if (!(k in enr)) delete e2[k];
            lignesIndex.push(e2); idx.conversations.set(cle, e2); rapport.conversations.enrichies++;
          } else rapport.conversations.inchangees++;
          continue;
        }
        rapport.conversations.mises_a_jour++;
      } else {
        const debut = c.debut || msgs[0]?.horodatage || maintenant.toISOString();
        const d = jour(debut);
        let base = `${dossierSource}/fils/${d.slice(0, 4)}/${d.slice(5, 7)}/${d}_${slug(titre)}_${idCourt(String(c.id).replace(/^.*:agent-/, 'agent'))}`;
        for (let i = 2; existsSync(join(CONV, base + '.jsonl')) && !essai; i++) base = base.replace(/(-\d+)?$/, `-${i}`);
        chemin = base + '.jsonl';
        nouveaux = msgs;
        rapport.conversations.nouvelles++;
      }
      rapport.messages.nouveaux += nouveaux.length;
      // Même conversation déjà archivée depuis une autre machine (Claude Code NAS et PC).
      let doublon_de = connue?.doublon_de || null;
      if (!doublon_de && mach) for (const autre of idx.parId.get(String(c.id)) || []) { if (autre !== cle && autre.split('|')[0].startsWith(lecteur.source)) { doublon_de = autre; rapport.doublons++; break; } }
      const tous = connue ? (connue.nb_messages || 0) + nouveaux.length : msgs.length;
      const horos = msgs.map(m => m.horodatage).filter(Boolean).sort();
      const entreeIndex = {
        dossier: dossierSource, source: lecteur.source, ...(mach ? { machine: mach } : {}), id: String(c.id), ...enr, canal: c.canal || lecteur.source,
        debut: connue?.debut && horos[0] ? [connue.debut, horos[0]].sort()[0] : (connue?.debut || horos[0] || null),
        fin: [connue?.fin, horos.at(-1)].filter(Boolean).sort().at(-1) || null,
        nb_messages: tous, nb_messages_proprio: (connue?.nb_messages_proprio || 0) + nouveaux.filter(m => m.auteur === 'proprio').length,
        chemin, export_ref: relExport, ...(doublon_de ? { doublon_de } : {}), mis_a_jour: maintenant.toISOString(),
      };
      lignesIndex.push(entreeIndex);
      idx.conversations.set(cle, entreeIndex);
      if (!idx.parId.has(String(c.id))) idx.parId.set(String(c.id), new Set());
      idx.parId.get(String(c.id)).add(cle);
      if (essai) continue;
      const f = join(CONV, chemin);
      const tete = connue ? [] : [{ type: 'conversation', source: lecteur.source, ...(mach ? { machine: mach } : {}), id: String(c.id), titre, canal: c.canal || lecteur.source, debut: entreeIndex.debut, fin: entreeIndex.fin, meta: c.meta ? masquerJson(c.meta) : {}, export_ref: relExport, cree_le: maintenant.toISOString() }];
      ajouter(f, [...tete, ...nouveaux]);
      const md = f.replace(/\.jsonl$/, '.md');
      const enTete = connue ? '' : `# ${titre}\n\n- Source : ${dossierSource} (${c.canal || lecteur.source})\n- Id : ${c.id}\n- Début : ${entreeIndex.debut || '?'}\n- Export : ${relExport}\n\n---\n\n`;
      appendFileSync(md, enTete + (connue ? `---\n\n_Ajouté le ${jour(maintenant)} (export ${dossierExport})_\n\n` : '') + nouveaux.map(blocMd).join(''), 'utf8');
    }
    rapport.secrets_messages = compterTypes(secretsMsg);

    // ---- Synchro : la source reste lue en place, pas de copie ni de manifeste ----
    if (!copieExport) {
      rapport.statut = rapport.messages.nouveaux ? (rapport.conversations.nouvelles ? 'nouveau' : 'mis-a-jour') : rapport.conversations.enrichies ? 'enrichi' : 'sans-nouveaute';
      if (!essai) {
        ajouter(join(idx.I, 'conversations.jsonl'), lignesIndex);
        if (rapport.messages.nouveaux) ajouter(join(idx.I, 'exports.jsonl'), [{ sha256: null, type: 'synchro', source: lecteur.source, dossier: dossierSource, nom_origine: entree.nom, chemin_origine: resolve(String(chemin)), chemin: relExport, date_import: maintenant.toISOString(), nb_conversations: rapport.conversations.nouvelles + rapport.conversations.mises_a_jour, nb_messages_nouveaux: rapport.messages.nouveaux, nb_secrets: 0, original_contient_secrets: null }]);
      }
      return rapport;
    }

    // ---- Copie de l'export (masquée si des secrets y sont trouvés) ----
    const destExport = join(CONV, relExport);
    const secretsExport = [];
    const manifesteFichiers = [];
    let copie = 'identique', taille = 0;
    if (entree.type === 'zip') {
      taille = statSync(entree.chemin).size;
      const masques = new Map();
      for (const f of entree.fichiers) if (estTexte(f)) { const r = masquerFichier(f, entree.lire(f)); if (r.secrets.length) { masques.set(f, r.donnees); secretsExport.push(...r.secrets); } }
      if (!essai) {
        mkdirSync(destExport, { recursive: true });
        if (masques.size) { copie = 'masquee'; ecrireZip(join(destExport, entree.nom), entree.fichiers.map(f => ({ nom: f, donnees: () => masques.get(f) || entree.lire(f) }))); }
        else copyFileSync(entree.chemin, join(destExport, entree.nom));
      } else if (masques.size) copie = 'masquee';
    } else if (entree.type === 'fichier') {
      taille = statSync(entree.chemin).size;
      const buf = entree.lire(entree.nom);
      const r = estTexte(entree.nom) ? masquerFichier(entree.nom, buf) : { donnees: buf, secrets: [] };
      secretsExport.push(...r.secrets);
      if (r.secrets.length) copie = 'masquee';
      if (!essai) { mkdirSync(destExport, { recursive: true }); r.secrets.length ? writeFileSync(join(destExport, entree.nom), r.donnees) : copyFileSync(entree.chemin, join(destExport, entree.nom)); }
    } else {
      const nouveauxFichiers = [];
      for (const f of fichiersExport) {
        const sha = shaFichiers.get(f);
        const t = entree.taille(f);
        taille += t;
        const deja = idx.fichiers.get(sha);
        if (deja) { manifesteFichiers.push({ fichier: f, sha256: sha, taille: t, deja_archive: deja }); continue; }
        const dest = join(destExport, 'fichiers', f);
        const relDest = `${relExport}/fichiers/${f}`;
        let r = { donnees: null, secrets: [] };
        if (estTexte(f)) r = masquerFichier(f, entree.lire(f));
        secretsExport.push(...r.secrets);
        manifesteFichiers.push({ fichier: f, sha256: sha, taille: t, copie: relDest, ...(r.secrets.length ? { masque: true, secrets: compterTypes(r.secrets) } : {}) });
        idx.fichiers.set(sha, relDest);
        nouveauxFichiers.push({ sha256: sha, chemin: relDest });
        if (essai) continue;
        mkdirSync(dirname(dest), { recursive: true });
        if (r.secrets.length) writeFileSync(dest, r.donnees); else copyFileSync(entree.cheminReel(f), dest);
      }
      if (secretsExport.length) copie = 'masquee';
      if (!essai) ajouter(join(idx.I, 'fichiers.jsonl'), nouveauxFichiers);
    }
    rapport.secrets_export = compterTypes(secretsExport);

    const manifeste = {
      source: lecteur.source, ...(mach ? { machine: mach } : {}), dossier: dossierSource,
      nom_origine: entree.nom, chemin_origine: resolve(chemin), type: entree.type, taille, sha256: shaExport,
      date_import: maintenant.toISOString(), lecteur: lecteur.source,
      nb_conversations: res.conversations.length, nb_messages: rapport.messages.total, nb_messages_nouveaux: rapport.messages.nouveaux,
      conversations: { ...rapport.conversations },
      nb_secrets: secretsExport.length, secrets_par_type: rapport.secrets_export, secrets_dans_messages: rapport.secrets_messages,
      copie, ...(copie === 'masquee' ? { original_contient_secrets: true, note: "La copie ci-jointe est masquée ; l'original (chemin_origine, sha256) n'a pas été modifié." } : {}),
      ...(manifesteFichiers.length ? { fichiers: manifesteFichiers } : {}),
      ...(rapport.non_lus.length ? { non_lus: rapport.non_lus } : {}),
    };
    rapport.original_contient_secrets = copie === 'masquee';
    rapport.statut = rapport.messages.nouveaux ? (rapport.conversations.nouvelles ? 'nouveau' : 'mis-a-jour') : 'sans-nouveaute';
    if (!essai) {
      mkdirSync(destExport, { recursive: true });
      writeFileSync(join(destExport, 'manifeste.json'), JSON.stringify(manifeste, null, 2), 'utf8');
      ajouter(join(idx.I, 'conversations.jsonl'), lignesIndex);
      ajouter(join(idx.I, 'exports.jsonl'), [{ sha256: shaExport, source: lecteur.source, dossier: dossierSource, nom_origine: entree.nom, chemin_origine: resolve(chemin), chemin: relExport, date_import: maintenant.toISOString(), nb_conversations: res.conversations.length, nb_messages_nouveaux: rapport.messages.nouveaux, nb_secrets: secretsExport.length, original_contient_secrets: copie === 'masquee' }]);
    }
    return rapport;
  } catch (e) {
    return { ...rapport, statut: 'erreur', erreur: e.message };
  } finally {
    if (verrou) verrou.liberer();
    if (!entreeDonnee) entree.fermer();
  }
}

// ---------- Corpus des messages de l’utilisateur ----------
const MOTS_FR = /\b(je|tu|il|nous|vous|les|des|une|est|pas|pour|que|qui|dans|avec|sur|mais|fait|faire|moi|mon|ma|mes|c'est|j'ai|ça|ce|cette|aussi|merci|oui|non|peux|veux|comment|pourquoi)\b/gi;
const MOTS_EN = /\b(the|you|is|are|and|for|that|this|with|what|how|why|can|please|have|it's|i'm|not|from|but|would|should|could|make|thanks|yes|no)\b/gi;
export function langue(t) {
  const s = String(t).replace(/```[\s\S]*?```/g, ' ');
  const fr = (s.match(MOTS_FR) || []).length + (s.match(/[éèêàçùœ]/gi) || []).length * 0.5;
  const en = (s.match(MOTS_EN) || []).length;
  if (fr === 0 && en === 0) return null;
  return fr >= en ? 'fr' : 'en';
}
// Message qui n'est que du code collé ou des journaux (drapeau, jamais de suppression).
export function codeOuLog(t) {
  const s = String(t).trim();
  const horsBlocs = s.replace(/```[\s\S]*?```/g, '').trim();
  if (s.length >= 40 && s.startsWith('```') && horsBlocs.length < 40) return true;
  if (s.length < 120) return false;
  const lignes = s.split('\n').filter(l => l.trim());
  if (lignes.length < 3) return false;
  const techniques = lignes.filter(l => /^\s*(at |\[?\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}|\d{2}:\d{2}:\d{2}|ERROR|WARN|INFO|DEBUG|Traceback|File "|[$#>] |PS [A-Z]:\\|[{}[\]();]+$|Log[A-Z]\w*:|\w+(Error|Exception)\b|(npm|pip|git|docker|node|python) |(const|let|var|def|class|import|from|function|return|if|for|while|public|private|#include)\b|<\/?[a-z][\w-]*[ >])|[;{}]\s*$|^\s{4,}\S/.test(l)).length;
  return techniques / lignes.length > 0.6;
}

function* fichiersJsonl(d) {
  let l; try { l = readdirSync(d, { withFileTypes: true }); } catch { return; }
  for (const e of l) { const p = join(d, e.name); if (e.isDirectory()) { if (!['fils', 'exports', '_prive'].includes(e.name)) yield* fichiersJsonl(p); } else if (e.name.endsWith('.jsonl')) yield p; }
}

// Régénère Brut/corpus/proprio/messages-AAAA.jsonl (+ stats.json). jacquard = archive des fils Jacquard
// (Brut/conversations/jacquard par défaut). Rien n'est envoyé ailleurs.
export function regenererCorpus(brut, { jacquard = null, essai = false } = {}) {
  const CONV = join(brut, 'conversations');
  const idx = chargerIndex(CONV);
  const parAnnee = new Map();
  const vus = new Set();
  const stats = { genere_le: new Date().toISOString(), total: 0, par_source: {}, par_langue: {}, par_annee: {}, code_ou_log: 0, dictes: 0, doublons_ignores: 0 };
  const garder = (o) => {
    const t = o.texte.trim();
    if (!t) return;
    const ms = Date.parse(o.horodatage || '') || 0, minute = Math.floor(ms / 60000), h = sha256(t);
    if (vus.has(`${h}|${minute}`) || vus.has(`${h}|${minute - 1}`) || vus.has(`${h}|${minute + 1}`)) { stats.doublons_ignores++; return; }
    vus.add(`${h}|${minute}`);
    const a = (o.horodatage || '0000').slice(0, 4);
    const ligne = { texte: t, horodatage: o.horodatage, source: o.source, canal: o.canal, conv_id: o.conv_id, chemin: o.chemin, langue: langue(t), longueur: t.length, est_dicte: o.est_dicte ?? null, code_ou_log: codeOuLog(t), ...(/^\/[a-z][\w-]*(\s|$)/.test(t) && t.length < 200 ? { commande: true } : {}) };
    if (!parAnnee.has(a)) parAnnee.set(a, []);
    parAnnee.get(a).push(ligne);
    stats.total++;
    stats.par_source[o.canal] = (stats.par_source[o.canal] || 0) + 1;
    stats.par_langue[ligne.langue || 'inconnue'] = (stats.par_langue[ligne.langue || 'inconnue'] || 0) + 1;
    stats.par_annee[a] = (stats.par_annee[a] || 0) + 1;
    if (ligne.code_ou_log) stats.code_ou_log++;
    if (ligne.est_dicte) stats.dictes++;
  };
  // Fils importés : les conversations marquées doublon_de sont déjà comptées dans l'autre source ; Jacquard est lu dans
  // son archive (plus bas), pas dans ses fils normalisés.
  const entrees = [...idx.conversations.values()].filter(x => !x.doublon_de && x.source !== 'jacquard').sort((a, b) => String(a.debut).localeCompare(String(b.debut)));
  for (const x of entrees) {
    const f = join(CONV, x.chemin);
    if (!existsSync(f)) continue;
    readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
      if (!l.includes('"auteur":"proprio"')) return;
      let m; try { m = JSON.parse(l); } catch { return; }
      if (m.auteur !== 'proprio') return;
      garder({ texte: m.texte, horodatage: m.horodatage, source: m.source, canal: m.canal || m.source, conv_id: m.conv_id, chemin: `conversations/${x.chemin}#L${i + 1}`, est_dicte: m.est_dicte });
    });
  }
  // Archive de Jacquard (AAAA/MM/<fil>.jsonl) : messages de l’utilisateur (role user, author proprio).
  const dJacquard = jacquard || join(CONV, 'jacquard');
  for (const f of fichiersJsonl(dJacquard)) {
    readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
      if (!l.trim()) return;
      let m; try { m = JSON.parse(l); } catch { return; }
      if (m.role !== 'user' || m.author !== 'proprio') return;
      const rel = f.startsWith(brut) ? f.slice(brut.length + 1).replace(/\\/g, '/') : f.replace(/\\/g, '/');
      garder({ texte: masquer(String(m.content || '')).texte, horodatage: m.created_at, source: 'jacquard', canal: 'jacquard', conv_id: m.thread_id, chemin: `${rel}#L${i + 1}`, est_dicte: m.dicte ?? m.dictee ?? null });
    });
  }
  if (!essai) {
    const D = join(brut, 'corpus', 'proprio');
    mkdirSync(D, { recursive: true });
    for (const [a, lignes] of parAnnee) {
      lignes.sort((x, y) => String(x.horodatage).localeCompare(String(y.horodatage)));
      const f = join(D, `messages-${a}.jsonl`);
      writeFileSync(f + '.tmp', lignes.map(l => JSON.stringify(l)).join('\n') + '\n', 'utf8');
      renameSync(f + '.tmp', f);
    }
    writeFileSync(join(D, 'stats.json'), JSON.stringify(stats, null, 2), 'utf8');
  }
  return stats;
}

// Identités de l’utilisateur par source (config/local.yaml › identites).
export async function chargerIdentites(root) {
  try {
    const { default: YAML } = await import('yaml');
    const f = join(root, 'config', 'local.yaml');
    return existsSync(f) ? (YAML.parse(readFileSync(f, 'utf8'))?.identites || {}) : {};
  } catch { return {}; }
}


