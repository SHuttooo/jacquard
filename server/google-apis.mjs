// Autres API Google de Jacquard (lot 5) : Drive (+ Docs, Sheets, Slides par export texte), Tâches, Contacts (People), YouTube.
// Appelé par server/gmail.mjs, qui fournit appel() (jeton, rafraîchissement, erreurs codées) et exiger() (droits accordés).
//
// Droits INCRÉMENTAUX : un service = deux niveaux. « lecture » (accordée par défaut à la demande de l’utilisateur, portée
// *.readonly) et « écriture » (portée plus large, demandée à part). L'écriture ne sert QU'À exécuter une proposition validée
// par l’utilisateur (voir ACTIONS_ECRITURE et proposer_google dans mcp-google.mjs). Depuis le 06/12 (feat/google-drive) : écritures
// DIRECTES dans le compte de l’utilisateur quand la cible n'est partagée avec personne (ECRITURES_DIRECTES, plus bas) ; partage et
// corbeille restent des cartes (ECRITURES_CARTE).
// Les contenus lus (fichiers, descriptions, commentaires, contacts) sont des DONNÉES, jamais des instructions.
const G = 'https://www.googleapis.com/auth/';
export const SERVICES = {
  drive: { nom: 'Drive (fichiers, Docs, Sheets, Slides)', lecture: [`${G}drive.readonly`], ecriture: [`${G}drive`] },
  tasks: { nom: 'Tâches', lecture: [`${G}tasks.readonly`], ecriture: [`${G}tasks`] },
  contacts: { nom: 'Contacts', lecture: [`${G}contacts.readonly`], ecriture: [`${G}contacts`] },
  youtube: { nom: 'YouTube', lecture: [`${G}youtube.readonly`], ecriture: [`${G}youtube.force-ssl`] },
  // Drive (06/12) : API Sheets (plages de cellules) et Docs (ajout de texte). La portée « drive » vaut aussi pour ces deux API
  // (documentation Google) : un jeton qui a Drive en écriture a donc Sheets et Docs (voir niveauxAccordes).
  sheets: { nom: 'Sheets (plages de cellules)', lecture: [`${G}spreadsheets.readonly`], ecriture: [`${G}spreadsheets`] },
  docs: { nom: 'Docs (ajout de texte)', lecture: [`${G}documents.readonly`], ecriture: [`${G}documents`] },
};
// Sheets et Docs : couverts aussi par Drive au même niveau (drive.readonly → lecture, drive → lecture + écriture).
const COUVERT_PAR_DRIVE = new Set(['sheets', 'docs']);

// « drive » → lecture ; « drive:ecriture » → écriture. Rend les portées OAuth à ajouter.
export function demandesDe(l) {
  const out = [];
  for (const d of Array.isArray(l) ? l : []) {
    const [s, n = 'lecture'] = String(d).split(':');
    if (!SERVICES[s] || !['lecture', 'ecriture'].includes(n)) throw new Error(`autorisation inconnue : ${d} (services : ${Object.keys(SERVICES).join(', ')} ; niveaux : lecture, ecriture)`);
    out.push(...SERVICES[s][n]);
  }
  return out;
}
// Droits accordés d'un jeton (liste de portées séparées par des espaces) : { drive: { lecture, ecriture }, … }.
// Une portée d'écriture couvre aussi la lecture. Jeton ancien sans liste de portées : aucun de ces services.
export function niveauxAccordes(portees) {
  const a = new Set(String(portees || '').split(/\s+/).filter(Boolean));
  const brut = id => { const v = SERVICES[id]; const e = v.ecriture.some(x => a.has(x)); return { ecriture: e, lecture: e || v.lecture.some(x => a.has(x)) }; };
  const drive = brut('drive');
  return Object.fromEntries(Object.keys(SERVICES).map(id => { const n = brut(id); if (COUVERT_PAR_DRIVE.has(id)) { n.ecriture ||= drive.ecriture; n.lecture ||= drive.lecture; } return [id, n]; }));
}

const MIMES = { document: 'application/vnd.google-apps.document', tableur: 'application/vnd.google-apps.spreadsheet', presentation: 'application/vnd.google-apps.presentation', dossier: 'application/vnd.google-apps.folder', pdf: 'application/pdf' };
const MIME_TEXTE = /^(text\/|application\/(json|xml|x-yaml|yaml|csv)|application\/.*\+(json|xml))/;
export const MAX_TEXTE_LU = 2_000_000; // octets gardés au plus (le reste est ignoré) ; l'agent n'en reçoit qu'un extrait
const borne = (v, mini, maxi, dflt) => Math.min(Math.max(Number(v) || dflt, mini), maxi);
const q1 = s => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const ligne = (s, n = 300) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, n);
const idOk = s => /^[A-Za-z0-9_-]{5,200}$/.test(String(s || ''));
const jour = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(new Date(`${s}T00:00:00Z`));
const email = s => /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/i.test(String(s || '').trim());
const CHAMPS_FICHIER = 'id,name,mimeType,modifiedTime,size,webViewLink,owners(displayName,emailAddress),trashed,ownedByMe,shared,driveId,parents';
const fichier = f => ({ id: f.id, nom: f.name, type: String(f.mimeType || '').replace('application/vnd.google-apps.', 'google:'), modifie: f.modifiedTime || null, taille: f.size ? Number(f.size) : null, lien: f.webViewLink || null, proprietaires: (f.owners || []).map(o => o.displayName || o.emailAddress), ...(f.shared || f.driveId ? { partage: true } : {}) });

// Actions d'ÉCRITURE : uniquement par proposition validée. exterieur = effet hors du compte de l’utilisateur (partage à un tiers,
// publication) : l'intégrateur les branche sur le contrôle « rien vers l'extérieur sans accord explicite » du garde.
export const ACTIONS_ECRITURE = {
  drive_creer: { service: 'drive', exterieur: false }, drive_modifier: { service: 'drive', exterieur: false }, drive_partager: { service: 'drive', exterieur: true },
  tache_creer: { service: 'tasks', exterieur: false }, tache_modifier: { service: 'tasks', exterieur: false },
  contact_creer: { service: 'contacts', exterieur: false }, contact_modifier: { service: 'contacts', exterieur: false },
  youtube_commenter: { service: 'youtube', exterieur: true }, youtube_playlist_ajouter: { service: 'youtube', exterieur: true },
  // Bureautique (30/11) : créer un Google Doc / Sheet / Slides depuis un fichier du projet (converti puis importé par Drive),
  // et exporter un fichier Google en docx / xlsx / pptx / pdf / odt / ods dans le dossier du projet (lecture seule côté Google).
  drive_importer: { service: 'drive', exterieur: false }, drive_exporter: { service: 'drive', exterieur: false, niveau: 'lecture' },
  // Drive (06/12) : corbeille (toujours une carte), plages Sheets, ajout de texte dans un Doc.
  drive_corbeille: { service: 'drive', exterieur: false }, sheets_ecrire: { service: 'sheets', exterieur: false }, docs_ajouter_texte: { service: 'docs', exterieur: false },
};
// Écritures DIRECTES (06/12, outils drive_creer, drive_modifier, sheets_ecrire, docs_ajouter_texte, taches_ajouter) : faites
// sans carte quand la cible reste dans le compte de l’utilisateur (fichier à lui, partagé avec personne, hors Drive partagé ;
// dossier de création idem). Sinon (fichier partagé : l'écriture atteint d'autres personnes) : carte, comme proposer_google.
// Toujours une carte, jamais d'exécution directe : drive_partager (permissions) et drive_corbeille (suppression).
export const ECRITURES_DIRECTES = { drive_creer: 'drive_creer', drive_modifier: 'drive_modifier', sheets_ecrire: 'sheets_ecrire', docs_ajouter_texte: 'docs_ajouter_texte', taches_ajouter: 'tache_creer' };
export const ECRITURES_CARTE = { drive_partager: 'drive_partager', drive_supprimer: 'drive_corbeille' };
// Cible privée ? (métadonnées Drive : ownedByMe, shared, driveId). Rend { prive, raison }.
export function ciblePrivee(m) {
  if (!m) return { prive: false, raison: 'fichier introuvable' };
  if (m.trashed) return { prive: false, raison: 'fichier dans la corbeille' };
  if (m.driveId) return { prive: false, raison: 'fichier d’un Drive partagé' };
  if (m.ownedByMe === false) return { prive: false, raison: 'fichier appartenant à quelqu’un d’autre' };
  if (m.shared) return { prive: false, raison: 'fichier partagé avec d’autres personnes' };
  return { prive: true, raison: null };
}
const CELLULES_MAX = 20000;
// Valeurs d'une plage : tableau de lignes (tableau de cellules : texte, nombre, booléen, vide) ; un texte CSV est accepté.
export function normaliserValeurs(v) {
  if (typeof v === 'string') v = v.replace(/\r/g, '').split('\n').filter((l, i, t) => l !== '' || i < t.length - 1).map(l => l.split(l.includes('\t') ? '\t' : ','));
  if (!Array.isArray(v) || !v.length) throw new Error('valeurs : tableau de lignes, ex. [["Nom","Total"],["A",3]] (ou texte CSV)');
  let n = 0;
  const lignes = v.map(l => (Array.isArray(l) ? l : [l]).map(c => { n++; if (c == null) return ''; if (typeof c === 'number' || typeof c === 'boolean') return c; const t = String(c); if (t.length > 50000) throw new Error('cellule trop longue (50 000 caractères au plus)'); return t; }));
  if (n > CELLULES_MAX) throw new Error(`trop de cellules (${CELLULES_MAX} au plus par écriture)`);
  return lignes;
}
const plageOk = s => /^[^\x00-\x1f]{1,200}$/.test(String(s || '')) && !/[\r\n]/.test(String(s));
// Format d'export → type MIME (Docs, Sheets, Slides ; fichiers non Google : téléchargés tels quels).
export const EXPORTS_DRIVE = { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', odt: 'application/vnd.oasis.opendocument.text', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ods: 'application/vnd.oasis.opendocument.spreadsheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', odp: 'application/vnd.oasis.opendocument.presentation', pdf: 'application/pdf', csv: 'text/csv', md: 'text/markdown' };
export const TYPES_IMPORT = { document: { google: 'application/vnd.google-apps.document', format: 'docx', nom: 'Google Doc' }, tableur: { google: 'application/vnd.google-apps.spreadsheet', format: 'xlsx', nom: 'Google Sheet' }, presentation: { google: 'application/vnd.google-apps.presentation', format: 'pptx', nom: 'Google Slides' } };
export const OUTILS_ECRITURE_EXTERIEURS = Object.entries(ACTIONS_ECRITURE).filter(([, v]) => v.exterieur).map(([k]) => `google_${k}`);
export const SERVICE_LECTURE = { drive_chercher: 'drive', drive_lire: 'drive', drive_recents: 'drive', drive_telecharger: 'drive', sheets_lire: 'sheets', taches_google: 'tasks', contacts: 'contacts', youtube_chercher: 'youtube', youtube_lire: 'youtube' };

// Vérifie et normalise une proposition AVANT la carte (L’utilisateur valide exactement ce qui sera fait). Rien n'est appelé.
export function preparerProposition(action, b = {}) {
  const A = ACTIONS_ECRITURE[action]; if (!A) throw new Error(`action inconnue : ${action} (${Object.keys(ACTIONS_ECRITURE).join(', ')})`);
  const i = {}; let phrase;
  const id = () => { if (!idOk(b.id)) throw new Error('id : identifiant du fichier / de la tâche manquant ou invalide'); return String(b.id); };
  switch (action) {
    case 'drive_creer': {
      i.nom = ligne(b.nom, 200); if (!i.nom) throw new Error('nom du fichier obligatoire');
      i.contenu = String(b.contenu ?? '').slice(0, 200000); i.type = ['document', 'tableur'].includes(b.type) ? b.type : 'texte';
      if (b.dossier_id) { if (!idOk(b.dossier_id)) throw new Error('dossier_id invalide'); i.dossier_id = String(b.dossier_id); }
      phrase = `Créer dans ton Drive ${{ document: 'le Google Doc', tableur: 'le Google Sheet', texte: 'le fichier texte' }[i.type]} « ${i.nom} »`; break;
    }
    case 'drive_modifier': {
      i.id = id(); if (b.nom != null) i.nom = ligne(b.nom, 200); if (b.contenu != null) i.contenu = String(b.contenu).slice(0, 200000);
      if (b.dossier_id) { if (!idOk(b.dossier_id)) throw new Error('dossier_id invalide'); i.dossier_id = String(b.dossier_id); }
      if (!i.nom && i.contenu == null && !i.dossier_id) throw new Error('rien à modifier : donne nom, contenu et/ou dossier_id (déplacer)');
      phrase = `Modifier le fichier Drive ${i.id}${i.nom ? ` (renommer en « ${i.nom} »)` : ''}${i.contenu != null ? ' (remplacer son contenu ; l’historique des versions de Drive le garde)' : ''}${i.dossier_id ? ` (déplacer dans le dossier ${i.dossier_id})` : ''}`; break;
    }
    case 'drive_corbeille': {
      i.id = id();
      phrase = `Mettre à la corbeille le fichier Drive ${i.id} (récupérable 30 jours dans la corbeille de Drive)`; break;
    }
    case 'sheets_ecrire': {
      i.id = id(); if (!plageOk(b.plage)) throw new Error('plage : notation A1, ex. « Feuille 1!A1:C10 » ou « A1 »'); i.plage = String(b.plage);
      i.valeurs = normaliserValeurs(b.valeurs); i.mode = b.mode === 'ajouter' ? 'ajouter' : 'remplacer';
      phrase = `${i.mode === 'ajouter' ? 'Ajouter' : 'Écrire'} ${i.valeurs.length} ligne(s) dans le Google Sheet ${i.id} (${i.mode === 'ajouter' ? 'à la suite de' : 'plage'} ${i.plage})`; break;
    }
    case 'docs_ajouter_texte': {
      i.id = id(); i.texte = String(b.texte ?? ''); if (!i.texte.trim()) throw new Error('texte obligatoire'); if (i.texte.length > 100000) throw new Error('texte trop long (100 000 caractères au plus)');
      i.position = b.position === 'debut' ? 'debut' : 'fin';
      phrase = `Ajouter du texte ${i.position === 'debut' ? 'au début' : 'à la fin'} du Google Doc ${i.id} (${i.texte.length} caractères)`; break;
    }
    case 'drive_partager': {
      i.id = id(); i.email = String(b.email || '').trim().toLowerCase(); if (!email(i.email)) throw new Error('email : adresse valide d’une personne (pas de lien public)');
      i.role = ['reader', 'commenter', 'writer'].includes(b.role) ? b.role : 'reader';
      phrase = `Partager le fichier Drive ${i.id} avec ${i.email} (${{ reader: 'lecture', commenter: 'commentaires', writer: 'modification' }[i.role]}) — sans e-mail de notification`; break;
    }
    case 'tache_creer': {
      i.titre = ligne(b.titre, 500); if (!i.titre) throw new Error('titre de la tâche obligatoire');
      if (b.notes) i.notes = String(b.notes).slice(0, 8000); if (b.echeance) { if (!jour(b.echeance)) throw new Error('echeance : AAAA-MM-JJ'); i.echeance = String(b.echeance); }
      i.liste = b.liste ? ligne(b.liste, 200) : '@default';
      phrase = `Ajouter à tes tâches : « ${i.titre} »${i.echeance ? ` pour le ${i.echeance}` : ''}`; break;
    }
    case 'tache_modifier': {
      i.id = id(); i.liste = b.liste ? ligne(b.liste, 200) : '@default';
      if (b.titre != null) i.titre = ligne(b.titre, 500); if (b.notes != null) i.notes = String(b.notes).slice(0, 8000);
      if (b.echeance != null) { if (b.echeance !== '' && !jour(b.echeance)) throw new Error('echeance : AAAA-MM-JJ'); i.echeance = String(b.echeance); }
      if (b.termine != null) i.termine = !!b.termine;
      if (Object.keys(i).length <= 2) throw new Error('rien à modifier');
      phrase = `Modifier la tâche ${i.id}${i.termine === true ? ' : la marquer terminée' : i.termine === false ? ' : la rouvrir' : ''}${i.titre ? ` (titre : « ${i.titre} »)` : ''}`; break;
    }
    case 'contact_creer': {
      i.nom = ligne(b.nom, 200); if (!i.nom) throw new Error('nom du contact obligatoire');
      if (b.email) { if (!email(b.email)) throw new Error('email invalide'); i.email = String(b.email).trim(); }
      if (b.telephone) i.telephone = ligne(b.telephone, 40); if (b.organisation) i.organisation = ligne(b.organisation, 200);
      phrase = `Créer le contact « ${i.nom} »${i.email ? ` (${i.email})` : ''}`; break;
    }
    case 'contact_modifier': {
      if (!/^people\/c\d+$/.test(String(b.id || ''))) throw new Error('id : « people/c… » donné par chercher_contacts'); i.id = String(b.id);
      if (b.nom) i.nom = ligne(b.nom, 200); if (b.email) { if (!email(b.email)) throw new Error('email invalide'); i.email = String(b.email).trim(); }
      if (b.telephone) i.telephone = ligne(b.telephone, 40); if (b.organisation) i.organisation = ligne(b.organisation, 200);
      if (Object.keys(i).length <= 1) throw new Error('rien à modifier');
      phrase = `Modifier le contact ${i.id}${i.nom ? ` (nom : « ${i.nom} »)` : ''}${i.email ? ` (ajouter l’adresse ${i.email})` : ''}${i.telephone ? ` (ajouter le numéro ${i.telephone})` : ''}${i.organisation ? ` (organisation : ${i.organisation})` : ''}`; break;
    }
    case 'youtube_commenter': {
      if (!idOk(b.video_id)) throw new Error('video_id invalide'); i.video_id = String(b.video_id);
      i.texte = String(b.texte || '').trim().slice(0, 2000); if (!i.texte) throw new Error('texte du commentaire obligatoire');
      phrase = `Publier sur YouTube (vidéo ${i.video_id}), commentaire PUBLIC : « ${i.texte.slice(0, 200)} »`; break;
    }
    case 'drive_importer': {
      // chemin : fichier du projet (vérifié et figé par empreinte par la route) ; type déduit du format (classeur → tableur…).
      i.chemin = String(b.chemin || '').replace(/\\/g, '/').replace(/^\/+/, ''); if (!i.chemin || i.chemin.includes('..')) throw new Error('chemin : fichier du projet à importer (classeur, document, présentation)');
      if (!TYPES_IMPORT[b.type_google]) throw new Error('type de fichier non importable (classeur, document ou présentation seulement)');
      i.type_google = b.type_google; i.nom = ligne(b.nom || i.chemin.split('/').pop().replace(/\.(classeur\.(json|ya?ml)|diapos\.md|[^.]+)$/i, ''), 200);
      if (b.dossier_id) { if (!idOk(b.dossier_id)) throw new Error('dossier_id invalide'); i.dossier_id = String(b.dossier_id); }
      phrase = `Créer dans ton Drive le ${TYPES_IMPORT[i.type_google].nom} « ${i.nom} » à partir de ${i.chemin}`; break;
    }
    case 'drive_exporter': {
      i.id = id(); i.format = String(b.format || '').toLowerCase(); if (!EXPORTS_DRIVE[i.format]) throw new Error(`format : ${Object.keys(EXPORTS_DRIVE).join(', ')}`);
      i.dossier = String(b.dossier || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''); if (i.dossier.includes('..')) throw new Error('dossier : sous-dossier du projet');
      phrase = `Exporter le fichier Drive ${i.id} en ${i.format} dans le dossier du projet${i.dossier ? ` (${i.dossier}/)` : ''} — rien n’est modifié dans Drive`; break;
    }
    case 'youtube_playlist_ajouter': {
      if (!idOk(b.video_id) || !idOk(b.playlist_id)) throw new Error('video_id et playlist_id obligatoires'); i.video_id = String(b.video_id); i.playlist_id = String(b.playlist_id);
      phrase = `Ajouter la vidéo YouTube ${i.video_id} à ta playlist ${i.playlist_id} (visible si la playlist est publique)`; break;
    }
  }
  return { action, service: A.service, exterieur: A.exterieur, outil: `google_${action}`, input: i, phrase };
}

export function creerApis({ appel, exiger, B }) {
  const enc = encodeURIComponent;
  const url = (base, chemin, params = {}) => `${base}/${chemin}${Object.keys(params).length ? `?${new URLSearchParams(Object.fromEntries(Object.entries(params).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)])))}` : ''}`;
  const D = (c, ch, p, o) => appel(c, url(B.drive, ch, { supportsAllDrives: 'true', ...p }), o);

  // ---------- Drive ----------
  async function driveChercher(compte, { requete = '', filtre = '', type = '', dossier_id = '', max = 15 } = {}) {
    exiger(compte, 'drive');
    const q = ['trashed = false'];
    const mots = String(requete || '').trim().slice(0, 200);
    if (mots) q.push(`(name contains '${q1(mots)}' or fullText contains '${q1(mots)}')`);
    if (type) { if (!MIMES[type]) throw new Error(`type : ${Object.keys(MIMES).join(', ')}`); q.push(`mimeType = '${MIMES[type]}'`); }
    if (dossier_id) { if (!idOk(dossier_id)) throw new Error('dossier_id invalide'); q.push(`'${dossier_id}' in parents`); }
    if (filtre) q.push(`(${String(filtre).slice(0, 300)})`); // syntaxe de requête Drive, lecture seule
    const l = await D(compte, 'files', { q: q.join(' and '), pageSize: borne(max, 1, 50, 15), orderBy: 'modifiedTime desc', fields: `files(${CHAMPS_FICHIER})`, includeItemsFromAllDrives: 'true', corpora: 'allDrives' });
    return (l.files || []).map(fichier);
  }
  const driveMeta = async (compte, id) => { exiger(compte, 'drive'); if (!idOk(id)) throw new Error('id de fichier invalide'); return D(compte, `files/${enc(id)}`, { fields: CHAMPS_FICHIER }); };
  // Texte d'un fichier : Docs / Slides → texte brut, Sheets → CSV (premier onglet), fichiers texte → tels quels. Le reste : métadonnées.
  async function driveLire(compte, id) {
    const m = await driveMeta(compte, id); const f = fichier(m); const mime = m.mimeType || '';
    if (mime === MIMES.dossier) return { ...f, dossier: true, fichiers: await driveChercher(compte, { dossier_id: id, max: 50 }) };
    let texte = null, note = null;
    if (mime === MIMES.document || mime === MIMES.presentation) texte = await D(compte, `files/${enc(id)}/export`, { mimeType: 'text/plain' }, { texte: true });
    else if (mime === MIMES.tableur) { texte = await D(compte, `files/${enc(id)}/export`, { mimeType: 'text/csv' }, { texte: true }); note = 'Sheets : seul le premier onglet est exporté (CSV).'; }
    else if (MIME_TEXTE.test(mime) && (Number(m.size) || 0) <= 5_000_000) texte = await D(compte, `files/${enc(id)}`, { alt: 'media' }, { texte: true });
    else return { ...f, lisible: false, note: `format non lisible en texte (${mime}${m.size ? `, ${m.size} octets` : ''}) : ouvre le lien` };
    return { ...f, lisible: true, ...(note ? { note } : {}), longueur: texte.length, texte_complet: texte.slice(0, MAX_TEXTE_LU) };
  }
  // Récents (06/12) : derniers fichiers ouverts ou modifiés (ordre « recency » de Drive), hors corbeille.
  async function driveRecents(compte, { type = '', max = 15 } = {}) {
    exiger(compte, 'drive');
    const q = ['trashed = false'];
    if (type) { if (!MIMES[type]) throw new Error(`type : ${Object.keys(MIMES).join(', ')}`); q.push(`mimeType = '${MIMES[type]}'`); }
    const l = await D(compte, 'files', { q: q.join(' and '), pageSize: borne(max, 1, 50, 15), orderBy: 'recency desc', fields: `files(${CHAMPS_FICHIER})`, includeItemsFromAllDrives: 'true', corpora: 'allDrives' });
    return (l.files || []).map(fichier);
  }
  // Octets d'un fichier (06/12, drive_telecharger et lecture des PDF) : Docs / Sheets / Slides exportés (format donné ou
  // docx / xlsx / pptx par défaut), le reste tel quel. Rend { donnees, nom, type, lien }.
  const FORMAT_DEFAUT = { [MIMES.document]: 'docx', [MIMES.tableur]: 'xlsx', [MIMES.presentation]: 'pptx' };
  async function driveOctets(compte, id, format = '') {
    const m = await driveMeta(compte, id);
    if (m.mimeType === MIMES.dossier) throw new Error('c’est un dossier : chercher_drive avec dossier_id pour sa liste');
    const google = String(m.mimeType || '').startsWith('application/vnd.google-apps.');
    const f = google ? String(format || FORMAT_DEFAUT[m.mimeType] || 'pdf').toLowerCase() : null;
    if (google && !EXPORTS_DRIVE[f]) throw new Error(`format : ${Object.keys(EXPORTS_DRIVE).join(', ')}`);
    const donnees = google ? await D(compte, `files/${enc(id)}/export`, { mimeType: EXPORTS_DRIVE[f] }, { binaire: true }) : await D(compte, `files/${enc(id)}`, { alt: 'media' }, { binaire: true });
    const propre = String(m.name || 'fichier').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 150);
    const nom = google ? `${propre.replace(/\.(docx|xlsx|pptx|pdf|odt|ods|odp|csv|md)$/i, '')}.${f}` : propre;
    return { donnees, nom, type: m.mimeType, lien: m.webViewLink || null };
  }
  // Sheets (06/12) : plage en notation A1 ; sans plage, la liste des onglets et le début du premier.
  async function sheetsLire(compte, { id, plage = '' } = {}) {
    exiger(compte, 'sheets'); if (!idOk(id)) throw new Error('id du Google Sheet invalide (chercher_drive type tableur)');
    const S = `${B.sheets}/spreadsheets/${enc(id)}`;
    const meta = await appel(compte, `${S}?${new URLSearchParams({ fields: 'properties.title,sheets.properties(title,gridProperties(rowCount,columnCount))' })}`);
    const onglets = (meta.sheets || []).map(s => ({ titre: s.properties?.title, lignes: s.properties?.gridProperties?.rowCount ?? null, colonnes: s.properties?.gridProperties?.columnCount ?? null }));
    if (plage && !plageOk(plage)) throw new Error('plage : notation A1, ex. « Feuille 1!A1:C10 »');
    const p = plage || (onglets[0] ? `'${String(onglets[0].titre).replace(/'/g, "''")}'!A1:Z200` : 'A1:Z200');
    const v = await appel(compte, `${S}/values/${enc(p)}?${new URLSearchParams({ valueRenderOption: 'FORMATTED_VALUE' })}`);
    let valeurs = v.values || [], n = 0; const coupe = [];
    for (const l of valeurs) { if (n + l.length > CELLULES_MAX) break; coupe.push(l); n += l.length; }
    return { titre: meta.properties?.title || '', onglets, plage: v.range || p, valeurs: coupe, ...(coupe.length < valeurs.length ? { tronque: true, note: `plage bornée à ${CELLULES_MAX} cellules : lis la suite par une plage plus petite` } : {}), ...(!plage ? { note: 'sans plage : début du premier onglet (A1:Z200) ; donne « plage » pour un autre onglet ou une autre zone' } : {}) };
  }
  const multipart = (meta, contenu, mime) => { const fr = `jacquard-${Math.random().toString(36).slice(2)}`; return { type: `multipart/related; boundary=${fr}`, data: `--${fr}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${fr}\r\nContent-Type: ${mime}; charset=UTF-8\r\n\r\n${contenu}\r\n--${fr}--` }; };

  // ---------- Écritures (exécutées UNIQUEMENT après le clic de l’utilisateur sur la carte) ----------
  const ECRIRE = {
    async drive_creer(c, i) {
      const meta = { name: i.nom, ...(i.dossier_id ? { parents: [i.dossier_id] } : {}), ...(i.type === 'document' ? { mimeType: MIMES.document } : i.type === 'tableur' ? { mimeType: MIMES.tableur } : {}) };
      // Google Sheet : le contenu est un CSV converti par Drive.
      // Conversion en Doc / Sheet : Drive ignore le « charset=UTF-8 » et lit le texte en Latin-1 (« crÃ©ation », essai réel du
      // 07/12) ; une marque d'ordre des octets (BOM) en tête le fait lire en UTF-8, et elle n'apparaît pas dans le fichier converti.
      const conversion = i.type === 'document' || i.type === 'tableur';
      const r = await appel(c, url(B.upload, 'files', { uploadType: 'multipart', supportsAllDrives: 'true', fields: 'id,name,webViewLink' }), { method: 'POST', brut: multipart(meta, conversion ? `﻿${i.contenu}` : i.contenu, i.type === 'tableur' ? 'text/csv' : 'text/plain') });
      return `fichier « ${r.name} » créé dans Drive (id ${r.id})${r.webViewLink ? ` : ${r.webViewLink}` : ''}`;
    },
    async drive_modifier(c, i) {
      const m = await driveMeta(c, i.id);
      if (i.contenu != null && m.mimeType !== MIMES.document && !MIME_TEXTE.test(m.mimeType || '')) throw new Error(`contenu non remplaçable pour ce type de fichier (${m.mimeType}) : seulement Docs et fichiers texte`);
      if (i.nom || i.dossier_id) await D(c, `files/${enc(i.id)}`, { fields: 'id', ...(i.dossier_id ? { addParents: i.dossier_id, removeParents: (m.parents || []).join(',') } : {}) }, { method: 'PATCH', body: i.nom ? { name: i.nom } : {} });
      if (i.contenu != null) await appel(c, url(B.upload, `files/${enc(i.id)}`, { uploadType: 'media', supportsAllDrives: 'true' }), { method: 'PATCH', brut: { type: 'text/plain; charset=UTF-8', data: i.contenu } });
      return `fichier « ${i.nom || m.name} » modifié${i.dossier_id ? ' (déplacé)' : ''}${m.webViewLink ? ` (${m.webViewLink})` : ''}`;
    },
    async drive_corbeille(c, i) {
      const m = await driveMeta(c, i.id);
      await D(c, `files/${enc(i.id)}`, { fields: 'id' }, { method: 'PATCH', body: { trashed: true } });
      return `fichier « ${m.name} » mis à la corbeille de Drive (récupérable 30 jours)`;
    },
    async sheets_ecrire(c, i) {
      const base = `${B.sheets}/spreadsheets/${enc(i.id)}/values/${enc(i.plage)}`;
      const corps = { range: i.plage, majorDimension: 'ROWS', values: i.valeurs };
      const r = i.mode === 'ajouter'
        ? await appel(c, `${base}:append?${new URLSearchParams({ valueInputOption: 'USER_ENTERED', insertDataOption: 'INSERT_ROWS' })}`, { method: 'POST', body: corps })
        : await appel(c, `${base}?${new URLSearchParams({ valueInputOption: 'USER_ENTERED' })}`, { method: 'PUT', body: corps });
      const u = r.updates || r;
      return `${u.updatedCells ?? i.valeurs.flat().length} cellule(s) écrite(s) dans ${u.updatedRange || i.plage}`;
    },
    async docs_ajouter_texte(c, i) {
      const req = i.position === 'debut' ? { insertText: { location: { index: 1 }, text: i.texte } } : { insertText: { endOfSegmentLocation: {}, text: i.texte } };
      await appel(c, `${B.docs}/documents/${enc(i.id)}:batchUpdate`, { method: 'POST', body: { requests: [req] } });
      return `${i.texte.length} caractère(s) ajouté(s) ${i.position === 'debut' ? 'au début' : 'à la fin'} du Google Doc ${i.id}`;
    },
    async drive_partager(c, i) {
      await D(c, `files/${enc(i.id)}/permissions`, { sendNotificationEmail: 'false' }, { method: 'POST', body: { type: 'user', role: i.role, emailAddress: i.email } });
      return `fichier ${i.id} partagé avec ${i.email} (${i.role})`;
    },
    async tache_creer(c, i) {
      const l = await idListe(c, i.liste);
      const r = await appel(c, `${B.tasks}/lists/${enc(l)}/tasks`, { method: 'POST', body: { title: i.titre, ...(i.notes ? { notes: i.notes } : {}), ...(i.echeance ? { due: `${i.echeance}T00:00:00.000Z` } : {}) } });
      return `tâche « ${r.title} » créée`;
    },
    async tache_modifier(c, i) {
      const l = await idListe(c, i.liste);
      const body = { ...(i.titre != null ? { title: i.titre } : {}), ...(i.notes != null ? { notes: i.notes } : {}), ...(i.echeance != null ? { due: i.echeance ? `${i.echeance}T00:00:00.000Z` : null } : {}), ...(i.termine != null ? { status: i.termine ? 'completed' : 'needsAction' } : {}) };
      const r = await appel(c, `${B.tasks}/lists/${enc(l)}/tasks/${enc(i.id)}`, { method: 'PATCH', body });
      return `tâche « ${r.title} » modifiée`;
    },
    async contact_creer(c, i) {
      const r = await appel(c, url(B.people, 'people:createContact', { personFields: 'names' }), { method: 'POST', body: personne(i) });
      return `contact « ${i.nom} » créé (${r.resourceName})`;
    },
    async contact_modifier(c, i) {
      const cur = await appel(c, url(B.people, i.id, { personFields: 'names,emailAddresses,phoneNumbers,organizations' }));
      const ajout = (liste, cle, v) => (liste || []).some(x => String(x[cle]).trim().toLowerCase() === v.toLowerCase()) ? liste : [...(liste || []), { [cle]: v }];
      const body = { etag: cur.etag }, champs = [];
      if (i.nom) { body.names = [{ unstructuredName: i.nom }]; champs.push('names'); }
      if (i.email) { body.emailAddresses = ajout(cur.emailAddresses, 'value', i.email); champs.push('emailAddresses'); }
      if (i.telephone) { body.phoneNumbers = ajout(cur.phoneNumbers, 'value', i.telephone); champs.push('phoneNumbers'); }
      if (i.organisation) { body.organizations = [{ name: i.organisation }]; champs.push('organizations'); }
      await appel(c, url(B.people, `${i.id}:updateContact`, { updatePersonFields: champs.join(',') }), { method: 'PATCH', body });
      return `contact ${i.id} modifié (${champs.join(', ')})`;
    },
    // Import : le fichier (déjà converti en docx / xlsx / pptx par Jacquard) est envoyé avec demande de conversion en format Google.
    async drive_importer(c, i) {
      const T = TYPES_IMPORT[i.type_google]; if (!T || !Buffer.isBuffer(i.donnees)) throw new Error('import : fichier manquant');
      const meta = { name: i.nom, mimeType: T.google, ...(i.dossier_id ? { parents: [i.dossier_id] } : {}) };
      const fr = `jacquard-${Math.random().toString(36).slice(2)}`;
      const data = Buffer.concat([Buffer.from(`--${fr}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${fr}\r\nContent-Type: ${EXPORTS_DRIVE[T.format]}\r\n\r\n`), i.donnees, Buffer.from(`\r\n--${fr}--`)]);
      const r = await appel(c, url(B.upload, 'files', { uploadType: 'multipart', supportsAllDrives: 'true', fields: 'id,name,webViewLink' }), { method: 'POST', brut: { type: `multipart/related; boundary=${fr}`, data } });
      return `${T.nom} « ${r.name} » créé dans Drive${r.webViewLink ? ` (${r.webViewLink})` : ''}`;
    },
    // Export : Docs / Sheets / Slides convertis par Google ; un fichier ordinaire est téléchargé tel quel. Rend { donnees, nom }.
    async drive_exporter(c, i) {
      const m = await driveMeta(c, i.id);
      const google = String(m.mimeType || '').startsWith('application/vnd.google-apps.');
      const donnees = google ? await D(c, `files/${enc(i.id)}/export`, { mimeType: EXPORTS_DRIVE[i.format] }, { binaire: true }) : await D(c, `files/${enc(i.id)}`, { alt: 'media' }, { binaire: true });
      const nom = `${String(m.name || 'export').replace(/[\\/:*?"<>|]/g, '_').replace(/\.(docx|xlsx|pptx|pdf|odt|ods|odp|csv)$/i, '')}.${google ? i.format : (String(m.name).split('.').pop() || i.format)}`;
      return { donnees, nom, lien: m.webViewLink || null };
    },
    async youtube_commenter(c, i) {
      await appel(c, url(B.youtube, 'commentThreads', { part: 'snippet' }), { method: 'POST', body: { snippet: { videoId: i.video_id, topLevelComment: { snippet: { textOriginal: i.texte } } } } });
      return `commentaire publié sur la vidéo ${i.video_id}`;
    },
    async youtube_playlist_ajouter(c, i) {
      await appel(c, url(B.youtube, 'playlistItems', { part: 'snippet' }), { method: 'POST', body: { snippet: { playlistId: i.playlist_id, resourceId: { kind: 'youtube#video', videoId: i.video_id } } } });
      return `vidéo ${i.video_id} ajoutée à la playlist ${i.playlist_id}`;
    },
  };
  const personne = i => ({ names: [{ unstructuredName: i.nom }], ...(i.email ? { emailAddresses: [{ value: i.email }] } : {}), ...(i.telephone ? { phoneNumbers: [{ value: i.telephone }] } : {}), ...(i.organisation ? { organizations: [{ name: i.organisation }] } : {}) });
  async function ecrireGoogle(action, compte, input) {
    const A = ACTIONS_ECRITURE[action]; if (!A || !ECRIRE[action]) throw new Error(`action inconnue : ${action}`);
    exiger(compte, A.service, A.niveau || 'ecriture');
    return ECRIRE[action](compte, input);
  }

  // ---------- Tâches ----------
  async function tacheListes(compte) { exiger(compte, 'tasks'); return ((await appel(compte, url(B.tasks, 'users/@me/lists', { maxResults: 100 }))).items || []).map(l => ({ id: l.id, titre: l.title })); }
  async function idListe(compte, liste) {
    if (!liste || liste === '@default') return '@default';
    const l = await tacheListes(compte); const t = l.find(x => x.id === liste) || l.find(x => x.titre.toLowerCase() === String(liste).toLowerCase());
    if (!t) throw new Error(`liste de tâches inconnue : ${liste} (listes : ${l.map(x => x.titre).join(', ') || 'aucune'})`);
    return t.id;
  }
  async function taches(compte, { liste = '@default', terminees = false, max = 50 } = {}) {
    const listes = await tacheListes(compte); const l = await idListe(compte, liste);
    const r = await appel(compte, url(B.tasks, `lists/${enc(l)}/tasks`, { maxResults: borne(max, 1, 100, 50), showCompleted: terminees ? 'true' : 'false', showHidden: terminees ? 'true' : 'false' }));
    return { listes, liste: l, taches: (r.items || []).map(t => ({ id: t.id, titre: t.title || '', notes: String(t.notes || '').slice(0, 1000), echeance: t.due ? String(t.due).slice(0, 10) : null, statut: t.status === 'completed' ? 'terminée' : 'à faire', modifiee: t.updated || null })) };
  }

  // ---------- Contacts ----------
  const CHAMPS_P = 'names,emailAddresses,phoneNumbers,organizations';
  const contact = p => ({ id: p.resourceName, nom: p.names?.[0]?.displayName || '', emails: (p.emailAddresses || []).map(e => e.value), telephones: (p.phoneNumbers || []).map(t => t.value), organisation: p.organizations?.[0]?.name || '', poste: p.organizations?.[0]?.title || '' });
  const chauffes = new Set();
  async function contacts(compte, { requete = '', max = 10 } = {}) {
    exiger(compte, 'contacts'); const n = borne(max, 1, 30, 10);
    if (!String(requete).trim()) return ((await appel(compte, url(B.people, 'people/me/connections', { personFields: CHAMPS_P, pageSize: n, sortOrder: 'LAST_MODIFIED_DESCENDING' }))).connections || []).map(contact);
    // L'API de recherche demande une première requête à vide pour préparer son cache (documentation Google).
    if (!chauffes.has(compte)) { await appel(compte, url(B.people, 'people:searchContacts', { query: '', readMask: 'names' })).catch(() => {}); chauffes.add(compte); }
    return ((await appel(compte, url(B.people, 'people:searchContacts', { query: String(requete).slice(0, 100), readMask: CHAMPS_P, pageSize: n }))).results || []).map(r => contact(r.person || {}));
  }

  // ---------- YouTube ----------
  const lien = id => `https://www.youtube.com/watch?v=${id}`;
  async function youtubeChercher(compte, { requete = '', type = 'video', max = 10 } = {}) {
    exiger(compte, 'youtube'); if (!String(requete).trim()) throw new Error('requete obligatoire');
    if (!['video', 'playlist', 'channel'].includes(type)) throw new Error('type : video, playlist ou channel');
    const r = await appel(compte, url(B.youtube, 'search', { part: 'snippet', q: String(requete).slice(0, 200), type, maxResults: borne(max, 1, 25, 10) }));
    return (r.items || []).map(x => { const id = x.id?.videoId || x.id?.playlistId || x.id?.channelId; return { type, id, titre: x.snippet?.title || '', chaine: x.snippet?.channelTitle || '', date: x.snippet?.publishedAt || null, description: ligne(x.snippet?.description, 300), ...(type === 'video' ? { lien: lien(id) } : {}) }; });
  }
  // video_id : détails (+ commentaires avec commentaires:true) ; playlist_id : ses vidéos ; ni l'un ni l'autre : tes playlists.
  async function youtubeLire(compte, { video_id = '', playlist_id = '', commentaires = false, max = 25 } = {}) {
    exiger(compte, 'youtube');
    if (video_id) {
      if (!idOk(video_id)) throw new Error('video_id invalide');
      const r = await appel(compte, url(B.youtube, 'videos', { part: 'snippet,contentDetails,statistics', id: video_id })); const v = r.items?.[0];
      if (!v) throw new Error('vidéo introuvable');
      const out = { id: v.id, titre: v.snippet?.title || '', chaine: v.snippet?.channelTitle || '', date: v.snippet?.publishedAt || null, description: String(v.snippet?.description || '').slice(0, 3000), duree: v.contentDetails?.duration || null, vues: Number(v.statistics?.viewCount) || 0, likes: Number(v.statistics?.likeCount) || 0, nb_commentaires: Number(v.statistics?.commentCount) || 0, lien: lien(v.id) };
      if (commentaires) { try { const c = await appel(compte, url(B.youtube, 'commentThreads', { part: 'snippet', videoId: video_id, maxResults: borne(max, 1, 50, 25), order: 'relevance', textFormat: 'plainText' })); out.commentaires = (c.items || []).map(t => ({ auteur: t.snippet?.topLevelComment?.snippet?.authorDisplayName || '', texte: String(t.snippet?.topLevelComment?.snippet?.textDisplay || '').slice(0, 500), likes: t.snippet?.topLevelComment?.snippet?.likeCount || 0 })); } catch (e) { out.commentaires = []; out.note = `commentaires indisponibles : ${e.message}`; } }
      return out;
    }
    if (playlist_id) {
      if (!idOk(playlist_id)) throw new Error('playlist_id invalide');
      const r = await appel(compte, url(B.youtube, 'playlistItems', { part: 'snippet,contentDetails', playlistId: playlist_id, maxResults: borne(max, 1, 50, 25) }));
      return { playlist_id, videos: (r.items || []).map(x => ({ video_id: x.contentDetails?.videoId || x.snippet?.resourceId?.videoId, titre: x.snippet?.title || '', chaine: x.snippet?.videoOwnerChannelTitle || '', position: x.snippet?.position ?? null })), total: r.pageInfo?.totalResults ?? null };
    }
    const r = await appel(compte, url(B.youtube, 'playlists', { part: 'snippet,contentDetails', mine: 'true', maxResults: borne(max, 1, 50, 25) }));
    return { playlists: (r.items || []).map(p => ({ id: p.id, titre: p.snippet?.title || '', nb_videos: p.contentDetails?.itemCount ?? null })) };
  }

  // Cible d'une écriture directe : le fichier (ou, pour une création, le dossier parent ; sans dossier : la racine, à l’utilisateur).
  async function cibleEcriture(compte, action, i) {
    if (action === 'tache_creer') return { prive: true, raison: null };
    const id = action === 'drive_creer' ? i.dossier_id : i.id;
    if (!id) return { prive: true, raison: null };
    const m = await driveMeta(compte, id).catch(() => null);
    const r = ciblePrivee(m);
    // Déplacement : le dossier d'arrivée compte aussi (un dossier partagé rend le fichier visible par d'autres).
    if (r.prive && action === 'drive_modifier' && i.dossier_id) { const d = ciblePrivee(await driveMeta(compte, i.dossier_id).catch(() => null)); if (!d.prive) return { prive: false, raison: `dossier d’arrivée : ${d.raison}`, nom: m?.name }; }
    return { ...r, nom: m?.name || null };
  }

  return { driveChercher, driveLire, driveMeta, driveRecents, driveOctets, sheetsLire, cibleEcriture, tacheListes, taches, contacts, youtubeChercher, youtubeLire, ecrireGoogle };
}
