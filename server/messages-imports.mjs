// Messagerie unifiée (30/11) : lecture des FICHIERS D'EXPORT des réseaux (zéro compte, zéro connexion, zéro risque CGU).
// l’utilisateur exporte lui-même depuis l'application (WhatsApp « Exporter la discussion », paquet de données Discord,
// Telegram Desktop « Exporter l'historique », Instagram / Facebook « Télécharger vos informations », LinkedIn « Obtenir une
// copie de vos données », Slack « Exporter », SMS Backup & Restore sur Android, .eml / .mbox d'Outlook ou Thunderbird) et
// le dépose dans la vue Messagerie. Ici on ne fait que LIRE du texte : aucun lien suivi, aucune pièce jointe ouverte
// (les médias présents dans un zip sont rangés en quarantaine chiffrée, par empreinte, sans être décodés).
//
// Chaque lecteur rend { reseau, format, messages: [forme brute de normaliserMessage], titres: { conversation: titre },
// pieces: [{ nom, octets }] }. Les formats « non vérifiés sur un vrai export » sont signalés dans FORMATS.
import { openSync, readSync, closeSync, statSync, readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { ouvrirZip } from './importeurs/zip.mjs';
import discordImporteur from './importeurs/discord.mjs';
import { sansHtml, NOMS_INTERDITS } from './importeurs/commun.mjs';
import { idStable, risquePieceJointe, nomFichierSur } from './messages-modele.mjs';
import { imagesDistantes, LIMITE_RECUPERATION } from './messages-medias.mjs';

export const LIMITES = { original: 200 * 1024 ** 2, fichier: 2 * 1024 ** 3, texte: 300 * 1024 ** 2, entrees: 20000, piece: 50 * 1024 ** 2, pieces_total: 1024 ** 3 };

export const FORMATS = [
  { id: 'whatsapp-txt', reseau: 'whatsapp', nom: 'WhatsApp : « Exporter la discussion » (.txt ou .zip avec médias)', verifie: 'formats Android et iPhone (FR/EN) reproduits d’après la documentation et des exemples publics' },
  { id: 'discord', reseau: 'discord', nom: 'Discord : paquet de données (messages/c…/messages.json) ou DiscordChatExporter (.json)', verifie: 'lecteur déjà utilisé par l’archive des conversations' },
  { id: 'telegram-json', reseau: 'telegram', nom: 'Telegram Desktop : « Exporter l’historique », format JSON (result.json)', verifie: 'structure de Telegram Desktop 4.x/5.x' },
  { id: 'lignes-horodatees', reseau: 'signal', nom: 'Signal (via signal-export) ou tout texte « [AAAA-MM-JJ HH:MM] Nom: texte »', verifie: 'non vérifié sur un vrai export signal-export' },
  { id: 'sms-xml', reseau: 'sms', nom: 'SMS Android : sauvegarde XML de « SMS Backup & Restore »', verifie: 'structure publique de l’application' },
  { id: 'meta-json', reseau: 'messenger', nom: 'Instagram ou Messenger : « Télécharger vos informations », format JSON (messages/inbox/…/message_1.json)', verifie: 'structure Meta 2024-2026, accents réparés' },
  { id: 'linkedin-csv', reseau: 'linkedin', nom: 'LinkedIn : « Obtenir une copie de vos données » (messages.csv)', verifie: 'colonnes de l’export LinkedIn' },
  { id: 'slack-export', reseau: 'slack', nom: 'Slack : export de l’espace de travail (.zip : users.json, channels.json, <salon>/<jour>.json)', verifie: 'structure de l’export Slack standard' },
  { id: 'mail', reseau: 'outlook', nom: 'Mails : .eml (un message) ou .mbox (Outlook de l’école, Thunderbird, Google Takeout)', verifie: 'texte brut et quoted-printable/base64 ; HTML réduit en texte' },
  { id: 'csv-generique', reseau: 'autre', nom: 'Tableau CSV générique (colonnes date, de, texte, conversation)', verifie: 'format Jacquard' },
];

// ---------------- Entrée : un fichier (texte, json, xml, csv, eml, mbox) ou un zip ----------------
function lireEntreeZipSure(chemin, z, e, max) { // inflate plafonné : pas de « bombe zip »
  const fd = openSync(chemin, 'r');
  try {
    const h = Buffer.alloc(30); readSync(fd, h, 0, 30, e.posLocal);
    const debut = e.posLocal + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
    if (e.tailleC > max * 2 + 1024) throw new Error(`entrée trop grosse : ${e.nom}`);
    const brut = Buffer.alloc(e.tailleC); readSync(fd, brut, 0, e.tailleC, debut);
    if (e.methode === 0) return brut.subarray(0, max);
    if (e.methode === 8) return inflateRawSync(brut, { maxOutputLength: max });
    throw new Error(`compression ${e.methode} non gérée (${e.nom})`);
  } finally { closeSync(fd); }
}
export function ouvrirExport(chemin, nomOrigine = basename(chemin)) {
  const st = statSync(chemin);
  if (st.size > LIMITES.fichier) throw new Error('fichier trop gros (plus de 2 Go) : découpe l’export');
  let estZip = false;
  { const fd = openSync(chemin, 'r'); const b = Buffer.alloc(4); readSync(fd, b, 0, 4, 0); closeSync(fd); estZip = b.readUInt32LE(0) === 0x04034b50; }
  if (estZip) {
    const z = ouvrirZip(chemin);
    // Chemins d'entrée sûrs : pas de « ../ », pas de chemin absolu (zip-slip), pas de fichier de jetons ou de clés.
    const entrees = z.entrees.filter(e => !/(^|\/)\.\.(\/|$)|^\/|^[a-z]:/i.test(e.nom) && !NOMS_INTERDITS.test(e.nom)).slice(0, LIMITES.entrees);
    const parNom = new Map(entrees.map(e => [e.nom, e]));
    return { type: 'zip', nom: nomOrigine, fichiers: entrees.map(e => e.nom), taille: n => parNom.get(n)?.tailleD ?? 0,
      lire: (n, max = LIMITES.texte) => lireEntreeZipSure(chemin, z, parNom.get(n), max), fermer: () => z.fermer() };
  }
  const nom = nomFichierSur(nomOrigine);
  return { type: 'fichier', nom, fichiers: [nom], taille: () => st.size, lire: (_n, max = LIMITES.texte) => { if (st.size > max) throw new Error('fichier texte trop gros'); return readFileSync(chemin); }, fermer() {} };
}
const texte = (e, n) => e.lire(n).toString('utf8').replace(/^﻿/, '');

// ---------------- Dates ----------------
// Heure locale (Paris) sans fuseau dans l'export → instant ISO. Le décalage est calculé pour la date elle-même (été/hiver).
export function dateParis(a, mo, j, h = 0, mi = 0, s = 0) {
  const approx = Date.UTC(a, mo - 1, j, h, mi, s);
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(new Date(approx)).map(x => [x.type, x.value]));
  const vu = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return new Date(approx - (vu - approx)).toISOString();
}
const an4 = a => (a < 100 ? 2000 + a : a);

// ---------------- WhatsApp ----------------
// Android : « 29/11/2026 14:03 - Paul: Salut » ; iPhone : « [29/11/2026, 14:03:12] Paul: Salut » (avec U+200E parfois).
// Lignes sans en-tête = suite du message précédent. Messages système (chiffrement, ajout au groupe) : ignorés.
const RE_WA = [
  /^‎?\[(\d{1,2})[/.](\d{1,2})[/.](\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp]\.?[Mm]\.?)?\]\s+([^:]{1,80}?):\s?([\s\S]*)$/,
  /^‎?(\d{1,2})[/.](\d{1,2})[/.](\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp]\.?[Mm]\.?)?\s+[-–]\s+([^:]{1,80}?):\s?([\s\S]*)$/,
];
const RE_WA_SYSTEME = /^‎?\[?(\d{1,2})[/.](\d{1,2})[/.](\d{2,4}),?\s+(\d{1,2}):(\d{2})/;
const RE_WA_PJ = [/<(?:attached|pièce jointe|joint)\s*:\s*([^>]+)>/i, /^‎?(\S+\.(?:jpe?g|png|gif|webp|mp4|opus|ogg|m4a|pdf|docx?|xlsx?|vcf|zip))\s*\((?:fichier joint|file attached)\)/i];
const RE_WA_OMIS = /^‎?<(médias? omis|media omitted|fichier omis)>$/i;
export function lireWhatsApp(t, { titre = 'WhatsApp', moi = [] } = {}) {
  const lignes = String(t).replace(/\r\n?/g, '\n').split('\n');
  const conversation = idStable('wa', titre);
  const msgs = [], occ = new Map();
  let dmy = null; // ordre jour/mois : détecté si un premier nombre > 12 apparaît (sinon jour/mois, usage français)
  for (const l of lignes) { const m = l.match(RE_WA[0]) || l.match(RE_WA[1]); if (m) { if (+m[1] > 12) { dmy = true; break; } if (+m[2] > 12) { dmy = false; break; } } }
  if (dmy === null) dmy = true;
  let cur = null;
  const pousser = () => { if (!cur) return; cur.texte = cur.texte.replace(/\s+$/, ''); const k = `${cur.date}|${cur.de.nom}|${cur.texte}`; const o = occ.get(k) || 0; occ.set(k, o + 1); cur.occurrence = o; msgs.push(cur); cur = null; };
  for (const l of lignes) {
    const m = l.match(RE_WA[0]) || l.match(RE_WA[1]);
    if (m) {
      pousser();
      let [, a1, a2, an, h, mi, s, ampm, de, corps] = m;
      let hh = +h; if (ampm) { const pm = /p/i.test(ampm); if (pm && hh < 12) hh += 12; if (!pm && hh === 12) hh = 0; }
      const [jour, mois] = dmy ? [+a1, +a2] : [+a2, +a1];
      const date = dateParis(an4(+an), mois, jour, hh, +mi, +(s || 0));
      const nom = de.replace(/^‎/, '').trim();
      const pj = []; let tx = corps.replace(/^‎/, '');
      for (const re of RE_WA_PJ) { const p = tx.match(re); if (p) { pj.push(p[1].trim()); tx = tx.replace(re, '').trim(); } }
      if (RE_WA_OMIS.test(tx.trim())) { pj.push('média non exporté'); tx = ''; }
      cur = { reseau: 'whatsapp', conversation, conversation_titre: titre, de: { nom }, moi: moi.includes(nom), date, texte: tx, pieces_jointes: pj };
    } else if (cur && !RE_WA_SYSTEME.test(l)) cur.texte += `\n${l}`;
    else if (!RE_WA_SYSTEME.test(l)) continue;
    else pousser(); // ligne système horodatée sans auteur
  }
  pousser();
  return msgs.filter(m => m.texte.trim() || m.pieces_jointes.length);
}
const titreWhatsApp = nom => String(nom || '').replace(/\.(txt|zip)$/i, '').replace(/^(Discussion WhatsApp avec|WhatsApp Chat with|WhatsApp Chat -|Chat WhatsApp avec)\s*/i, '').replace(/^_chat$/, '').trim() || 'WhatsApp';

// ---------------- Telegram Desktop (result.json) ----------------
const texteTelegram = t => Array.isArray(t) ? t.map(x => (typeof x === 'string' ? x : x?.text || '')).join('') : String(t ?? '');
export function lireTelegram(j) {
  const chats = j?.chats?.list || (Array.isArray(j?.messages) ? [j] : []);
  const moiId = j?.personal_information?.user_id != null ? `user${j.personal_information.user_id}` : null;
  const msgs = [], titres = {};
  for (const c of chats) {
    const conversation = String(c.id ?? c.name ?? 'telegram');
    titres[conversation] = c.name || (c.type === 'saved_messages' ? 'Messages enregistrés' : conversation);
    for (const m of c.messages || []) {
      if (m.type && m.type !== 'message') continue;
      const pj = [m.photo, m.file, m.sticker_emoji ? null : null].filter(x => typeof x === 'string').map(p => p.split('/').pop());
      msgs.push({ reseau: 'telegram', conversation, conversation_titre: titres[conversation], id: m.id, de: { nom: m.from || m.actor || 'inconnu', id: m.from_id || '' }, moi: !!moiId && m.from_id === moiId,
        date: m.date_unixtime ? Number(m.date_unixtime) * 1000 : m.date, texte: texteTelegram(m.text), pieces_jointes: pj });
    }
  }
  return { messages: msgs.filter(m => m.texte.trim() || m.pieces_jointes.length), titres };
}

// ---------------- Lignes horodatées ISO (signal-export en Markdown, journaux) ----------------
const RE_ISO = /^\[?(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?\]?\s*[-–]?\s*([^:]{1,80}?):\s?(.*)$/;
export function lireLignesHorodatees(t, { reseau = 'signal', titre = 'Signal', moi = [] } = {}) {
  const conversation = idStable(reseau, titre), msgs = [];
  let cur = null;
  for (const l of String(t).replace(/\r\n?/g, '\n').split('\n')) {
    const m = l.match(RE_ISO);
    if (m) { if (cur) msgs.push(cur); const nom = m[7].trim(); cur = { reseau, conversation, conversation_titre: titre, de: { nom }, moi: moi.includes(nom), date: dateParis(+m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] || 0)), texte: m[8], occurrence: msgs.length }; }
    else if (cur) cur.texte += `\n${l}`;
  }
  if (cur) msgs.push(cur);
  return msgs.map(m => ({ ...m, texte: m.texte.replace(/\n+$/, '') })).filter(m => m.texte.trim());
}

// ---------------- SMS Backup & Restore (XML) ----------------
const ent = s => String(s ?? '').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const attrs = s => Object.fromEntries([...String(s).matchAll(/([\w:-]+)="([^"]*)"/g)].map(m => [m[1], ent(m[2])]));
const numero = a => String(a || '').replace(/[^\d+]/g, '').replace(/^0033/, '+33').replace(/^0(\d{9})$/, '+33$1');
export function lireSmsXml(t, { moi = 'Moi' } = {}) {
  const msgs = [], titres = {};
  for (const m of String(t).matchAll(/<sms\b([^>]*?)\/?>/g)) {
    const a = attrs(m[1]); const conv = numero(a.address) || 'inconnu';
    const nom = a.contact_name && a.contact_name !== '(Unknown)' ? a.contact_name : conv;
    titres[conv] = nom;
    const envoye = a.type === '2';
    msgs.push({ reseau: 'sms', conversation: conv, conversation_titre: nom, de: envoye ? { nom: moi } : { nom, id: conv }, moi: envoye, date: Number(a.date), texte: a.body || '', lu: a.read === '1' || envoye, occurrence: 0 });
  }
  for (const m of String(t).matchAll(/<mms\b([^>]*)>([\s\S]*?)<\/mms>/g)) {
    const a = attrs(m[1]); const conv = numero(a.address) || 'inconnu';
    const nom = a.contact_name && a.contact_name !== '(Unknown)' ? a.contact_name : conv; titres[conv] = nom;
    const parts = [...m[2].matchAll(/<part\b([^>]*?)\/?>/g)].map(p => attrs(p[1]));
    const envoye = a.msg_box === '2';
    msgs.push({ reseau: 'sms', conversation: conv, conversation_titre: nom, de: envoye ? { nom: moi } : { nom, id: conv }, moi: envoye, date: Number(a.date), texte: parts.filter(p => p.ct === 'text/plain').map(p => p.text || '').join('\n'),
      pieces_jointes: parts.filter(p => p.ct && !/^(text\/plain|application\/smil)/.test(p.ct)).map(p => ({ nom: p.cl || p.name || 'mms', type: p.ct })) });
  }
  return { messages: msgs.filter(m => m.texte.trim() || m.pieces_jointes?.length), titres };
}

// ---------------- Instagram / Messenger (Meta, JSON) ----------------
// Meta écrit l'UTF-8 octet par octet en « Ã© » : réparé (latin1 → utf8) quand c'est le cas.
const reparerMeta = s => { const t = String(s ?? ''); if (!/[Â-ô][\u0080-¿]/.test(t)) return t; try { const r = Buffer.from(t, 'latin1').toString('utf8'); return r.includes('�') ? t : r; } catch { return t; } };
export function lireMeta(j, { reseau = 'messenger', chemin = '', moi = [] } = {}) {
  const conversation = String(j.thread_path || chemin.replace(/\/message_\d+\.json$/, '') || 'meta').split('/').pop();
  const titre = reparerMeta(j.title || (j.participants || []).map(p => reparerMeta(p.name)).join(', '));
  const msgs = (j.messages || []).map((m, i) => {
    const nom = reparerMeta(m.sender_name || 'inconnu');
    const pj = [...(m.photos || []), ...(m.videos || []), ...(m.audio_files || []), ...(m.files || [])].map(p => String(p.uri || '').split('/').pop()).filter(Boolean);
    const tx = [reparerMeta(m.content || ''), m.share?.link ? `[partage] ${m.share.link}` : ''].filter(Boolean).join('\n');
    return { reseau, conversation, conversation_titre: titre, de: { nom }, moi: moi.includes(nom), date: Number(m.timestamp_ms), texte: tx, pieces_jointes: pj, occurrence: i };
  });
  return { messages: msgs.filter(m => m.texte.trim() || m.pieces_jointes.length), titres: { [conversation]: titre } };
}

// ---------------- CSV (LinkedIn, générique) ----------------
export function csv(t) {
  const lignes = []; let champ = '', ligne = [], g = false; const s = String(t);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (g) { if (c === '"' && s[i + 1] === '"') { champ += '"'; i++; } else if (c === '"') g = false; else champ += c; }
    else if (c === '"') g = true; else if (c === ',') { ligne.push(champ); champ = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; ligne.push(champ); lignes.push(ligne); ligne = []; champ = ''; }
    else champ += c;
  }
  if (champ || ligne.length) { ligne.push(champ); lignes.push(ligne); }
  const [tete, ...corps] = lignes;
  return corps.filter(l => l.length > 1 || (l[0] || '').trim()).map(l => Object.fromEntries((tete || []).map((k, i) => [k.trim().toUpperCase(), l[i] ?? ''])));
}
export function lireLinkedIn(t, { moi = [] } = {}) {
  const msgs = [], titres = {};
  for (const r of csv(t)) {
    const conv = r['CONVERSATION ID'] || idStable('li', r.FROM, r.TO);
    titres[conv] = r['CONVERSATION TITLE'] || [r.FROM, r.TO].filter(Boolean).join(' / ');
    const nom = r.FROM || 'inconnu';
    msgs.push({ reseau: 'linkedin', conversation: conv, conversation_titre: titres[conv], de: { nom, id: r['SENDER PROFILE URL'] || '' }, moi: moi.includes(nom) || r.FOLDER === 'SENT',
      date: String(r.DATE || '').replace(' UTC', 'Z').replace(' ', 'T'), texte: sansHtml(r.CONTENT || ''), meta: r.SUBJECT ? { objet: r.SUBJECT } : {}, occurrence: msgs.length });
  }
  return { messages: msgs.filter(m => m.texte.trim()), titres };
}
export function lireCsvGenerique(t, { reseau = 'autre' } = {}) {
  const col = (r, ...ks) => { for (const k of ks) if (r[k] != null && r[k] !== '') return r[k]; return ''; };
  const msgs = csv(t).map((r, i) => ({ reseau, conversation: col(r, 'CONVERSATION', 'FIL', 'THREAD', 'CHAT') || 'import', de: { nom: col(r, 'DE', 'FROM', 'AUTEUR', 'SENDER') || 'inconnu' },
    moi: /^(1|oui|true|moi)$/i.test(col(r, 'MOI', 'ME', 'ENVOYE')), date: col(r, 'DATE', 'HORODATAGE', 'TIMESTAMP'), texte: col(r, 'TEXTE', 'TEXT', 'MESSAGE', 'CONTENU', 'CONTENT'), occurrence: i }));
  return { messages: msgs.filter(m => m.texte.trim()), titres: {} };
}

// ---------------- Slack (export d'espace de travail) ----------------
export function lireSlack(e, { moi = [] } = {}) {
  const js = n => { try { return JSON.parse(texte(e, n)); } catch { return null; } };
  const pre = e.fichiers.find(f => /(^|\/)users\.json$/.test(f))?.replace(/users\.json$/, '') ?? '';
  const users = new Map((js(`${pre}users.json`) || []).map(u => [u.id, u.real_name || u.profile?.real_name || u.name || u.id]));
  const salons = new Map([...(js(`${pre}channels.json`) || []), ...(js(`${pre}groups.json`) || []), ...(js(`${pre}dms.json`) || []), ...(js(`${pre}mpims.json`) || [])].map(c => [c.name || c.id, c]));
  const msgs = [], titres = {};
  for (const f of e.fichiers.filter(x => /\/\d{4}-\d{2}-\d{2}\.json$/.test(x))) {
    const salon = f.slice(pre.length).split('/')[0];
    titres[salon] = `#${salon}`;
    for (const m of js(f) || []) {
      if (m.type !== 'message' || m.subtype === 'channel_join') continue;
      const nom = users.get(m.user) || m.user_profile?.real_name || m.user || 'inconnu';
      const tx = String(m.text || '').replace(/<@(\w+)>/g, (_, id) => `@${users.get(id) || id}`).replace(/<(https?:[^|>]+)\|?[^>]*>/g, '$1');
      msgs.push({ reseau: 'slack', conversation: salons.get(salon)?.id || salon, conversation_titre: titres[salon], id: m.client_msg_id || `${salon}-${m.ts}`, de: { nom, id: m.user || '' }, moi: moi.includes(nom) || moi.includes(m.user),
        date: Number(m.ts) * 1000, texte: tx, pieces_jointes: (m.files || []).map(x => x.name || x.title || 'fichier') });
      titres[salons.get(salon)?.id || salon] = `#${salon}`;
    }
  }
  return { messages: msgs.filter(m => m.texte.trim() || m.pieces_jointes.length), titres };
}

// ---------------- Mails (.eml, .mbox) ----------------
function decoderMot(s) { // =?utf-8?B?…?= / =?iso-8859-1?Q?…?=
  return String(s || '').replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_, cs, enc, t) => {
    const b = /b/i.test(enc) ? Buffer.from(t, 'base64') : Buffer.from(t.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
    return /utf-?8/i.test(cs) ? b.toString('utf8') : b.toString('latin1');
  }).replace(/\?=\s+=\?/g, '');
}
function entetes(bloc) {
  const h = {}; let der = null;
  for (const l of bloc.split(/\r?\n/)) { if (/^\s/.test(l) && der) { h[der] += ' ' + l.trim(); continue; } const m = l.match(/^([\w-]+):\s*(.*)$/); if (m) { der = m[1].toLowerCase(); h[der] = h[der] ? h[der] : m[2]; } }
  return h;
}
function decoderCorps(corps, h) {
  const enc = String(h['content-transfer-encoding'] || '').toLowerCase();
  const cs = (String(h['content-type'] || '').match(/charset="?([\w-]+)/i) || [])[1] || 'utf-8';
  let b;
  if (enc === 'base64') b = Buffer.from(corps.replace(/\s+/g, ''), 'base64');
  else if (enc === 'quoted-printable') b = Buffer.from(corps.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))), 'latin1');
  else b = Buffer.from(corps, /utf-?8/i.test(cs) ? 'utf8' : 'latin1');
  return { buf: b, texte: /utf-?8/i.test(cs) ? b.toString('utf8') : b.toString('latin1') };
}
function parties(brut, h, out = { texte: null, html: null, pj: [] }, prof = 0) {
  const ct = String(h['content-type'] || 'text/plain');
  const fr = ct.match(/boundary="?([^";]+)"?/i);
  if (/^multipart\//i.test(ct) && fr && prof < 8) {
    for (const p of brut.split(`--${fr[1]}`).slice(1)) {
      if (p.startsWith('--')) break;
      const i = p.search(/\r?\n\r?\n/); if (i < 0) continue;
      parties(p.slice(i).replace(/^\r?\n\r?\n/, ''), entetes(p.slice(0, i)), out, prof + 1);
    }
    return out;
  }
  const disp = String(h['content-disposition'] || '');
  const nomPj = decoderMot((disp.match(/filename\*?="?([^";]+)"?/i) || ct.match(/name="?([^";]+)"?/i) || [])[1] || '');
  if (/attachment/i.test(disp) || (nomPj && !/^text\/(plain|html)/i.test(ct))) { const d = decoderCorps(brut, h); out.pj.push({ nom: nomPj || 'piece-jointe', type: ct.split(';')[0].trim(), octets: d.buf }); return out; }
  if (/^text\/plain/i.test(ct) && out.texte == null) out.texte = decoderCorps(brut, h).texte;
  else if (/^text\/html/i.test(ct) && out.html == null) out.html = decoderCorps(brut, h).texte;
  return out;
}
export function lireMail(brut, { reseau = 'outlook', moi = [] } = {}) {
  const s = String(brut);
  const i = s.search(/\r?\n\r?\n/);
  const h = entetes(i < 0 ? s : s.slice(0, i));
  const corps = i < 0 ? '' : s.slice(i).replace(/^\r?\n\r?\n/, '');
  const p = parties(corps, h);
  const de = decoderMot(h.from || 'inconnu');
  const adresse = (de.match(/<([^>]+)>/) || de.match(/([^\s<>"]+@[^\s<>"]+)/) || [])[1]?.toLowerCase() || '';
  const refs = String(h.references || '').match(/<[^>]+>/g) || [];
  const racine = refs[0] || (String(h['in-reply-to'] || '').match(/<[^>]+>/) || [])[0] || h['message-id'] || idStable(h.subject, h.date);
  const objet = decoderMot(h.subject || '(sans objet)');
  return {
    message: { reseau, conversation: racine, conversation_titre: objet.replace(/^\s*((re|ré|rép|tr|fwd?)\s*:\s*)+/i, '') || objet, id: h['message-id'] || undefined, de: { nom: de.replace(/<[^>]*>/, '').replace(/"/g, '').trim() || adresse, id: adresse },
      moi: moi.includes(adresse), date: h.date, texte: `${objet}\n\n${p.texte ?? (p.html ? sansHtml(p.html) : '')}`.trim(), pieces_jointes: p.pj.map(x => ({ nom: x.nom, type: x.type, taille: x.octets.length })),
      meta: { message_id: h['message-id'] || '', references: h.references || '', repondre_a: h['reply-to'] || '', objet, a: h.to || '', cc: h.cc || '', ...(p.html && imagesDistantes(p.html).length ? { images_distantes: imagesDistantes(p.html) } : {}) } },
    pieces: p.pj,
  };
}
export function lireMbox(t, o) {
  const blocs = String(t).split(/\r?\n(?=From [^\n]*\d{4}\r?\n)/).map(b => b.replace(/^From [^\n]*\n/, '')).filter(b => /^[\w-]+:/m.test(b));
  return blocs.map(b => lireMail(b.replace(/^>From /gm, 'From '), o));
}

// ---------------- Détection et lecture d'un export complet ----------------
export function detecter(e) {
  const f = e.fichiers, j = f.filter(x => /\.json$/i.test(x));
  const tete = n => { try { return e.lire(n, 64 * 1024).subarray(0, 4000).toString('utf8'); } catch { return ''; } };
  if (f.some(x => /(^|\/)messages\/c?\d+\/(messages\.(json|csv)|channel\.json)$/i.test(x))) return 'discord';
  if (f.some(x => /(^|\/)(inbox|message_requests|e2ee_cutover|archived_threads)\/[^/]+\/message_\d+\.json$/i.test(x))) return 'meta-json';
  if (f.some(x => /(^|\/)channels\.json$/.test(x)) && f.some(x => /\/\d{4}-\d{2}-\d{2}\.json$/.test(x))) return 'slack-export';
  for (const n of j.slice(0, 5)) { const d = tete(n); if (/"guild"\s*:/.test(d) && /"channel"\s*:/.test(d)) return 'discord'; if (/"chats"\s*:|"personal_information"\s*:|"type"\s*:\s*"(personal_chat|private_group|saved_messages|private_supergroup)"/.test(d)) return 'telegram-json'; }
  const xml = f.find(x => /\.xml$/i.test(x)); if (xml && /<smses\b|<sms\b/.test(tete(xml))) return 'sms-xml';
  const csvf = f.find(x => /\.csv$/i.test(x)); if (csvf) { const d = tete(csvf).split('\n')[0].toUpperCase(); if (/CONVERSATION ID/.test(d) && /CONTENT/.test(d)) return 'linkedin-csv'; if (/TEXTE|TEXT|MESSAGE|CONTENT/.test(d)) return 'csv-generique'; }
  if (f.some(x => /\.(eml|mbox)$/i.test(x))) return 'mail';
  const txt = f.filter(x => /\.txt$/i.test(x));
  for (const n of txt.slice(0, 5)) { const d = tete(n).split('\n').slice(0, 30); if (d.some(l => RE_WA[0].test(l) || RE_WA[1].test(l))) return 'whatsapp-txt'; if (d.some(l => RE_ISO.test(l))) return 'lignes-horodatees'; }
  const md = f.find(x => /\.md$/i.test(x)); if (md && tete(md).split('\n').some(l => RE_ISO.test(l))) return 'lignes-horodatees';
  return null;
}

// options : { reseau (forcé), compte, moi: [noms ou adresses de l’utilisateur], identites (config local.yaml) }
export function lireExport(e, o = {}) {
  const format = o.format || detecter(e);
  if (!format) throw new Error('format d’export non reconnu (formats acceptés : voir la liste sous la zone de dépôt)');
  const moi = (o.moi || []).map(String);
  const reseauDe = defaut => o.reseau || defaut;
  let r;
  if (format === 'whatsapp-txt') {
    const n = e.fichiers.find(x => /(^|\/)_chat\.txt$/i.test(x)) || e.fichiers.find(x => /\.txt$/i.test(x));
    const titre = titreWhatsApp(e.type === 'zip' ? e.nom : basename(n));
    r = { messages: lireWhatsApp(texte(e, n), { titre, moi }), titres: {} };
    if (e.type === 'zip') { const avec = new Set(r.messages.flatMap(m => m.pieces_jointes)); r.medias = e.fichiers.filter(x => x !== n && avec.has(basename(x))); }
  } else if (format === 'discord') {
    const ent = { fichiers: e.fichiers, type: e.type === 'zip' ? 'zip' : 'fichier', lire: n => e.lire(n) };
    const d = discordImporteur.lire(ent, { identites: { discord: { pseudos: moi, ids: moi } } });
    r = { messages: [], titres: {} };
    for (const c of d.conversations) { r.titres[c.id] = c.titre; for (const m of c.messages) r.messages.push({ reseau: 'discord', conversation: c.id, conversation_titre: c.titre, id: m.id, de: { nom: m.auteur === 'proprio' ? 'Moi' : m.auteur }, moi: m.auteur === 'proprio', date: m.horodatage, texte: m.texte, pieces_jointes: m.pieces_jointes, meta: { serveur: c.meta?.serveur || '' } }); }
  } else if (format === 'telegram-json') {
    const n = e.fichiers.find(x => /(^|\/)result\.json$/i.test(x)) || e.fichiers.find(x => /\.json$/i.test(x));
    r = lireTelegram(JSON.parse(texte(e, n)));
  } else if (format === 'lignes-horodatees') {
    const n = e.fichiers.find(x => /\.(md|txt)$/i.test(x));
    const titre = (e.type === 'zip' ? e.nom : basename(n)).replace(/\.(md|txt|zip)$/i, '').replace(/^chat$/i, 'Signal');
    r = { messages: lireLignesHorodatees(texte(e, n), { reseau: reseauDe('signal'), titre, moi }), titres: {} };
  } else if (format === 'sms-xml') r = lireSmsXml(texte(e, e.fichiers.find(x => /\.xml$/i.test(x))), { moi: 'Moi' });
  else if (format === 'meta-json') {
    r = { messages: [], titres: {} };
    for (const n of e.fichiers.filter(x => /\/message_\d+\.json$/i.test(x))) {
      const res = reseauDe(/instagram/i.test(n) || /instagram/i.test(e.nom) ? 'instagram' : 'messenger');
      const x = lireMeta(JSON.parse(texte(e, n)), { reseau: res, chemin: n, moi }); r.messages.push(...x.messages); Object.assign(r.titres, x.titres);
    }
  } else if (format === 'linkedin-csv') r = lireLinkedIn(texte(e, e.fichiers.find(x => /\.csv$/i.test(x))), { moi });
  else if (format === 'csv-generique') r = lireCsvGenerique(texte(e, e.fichiers.find(x => /\.csv$/i.test(x))), { reseau: reseauDe('autre') });
  else if (format === 'slack-export') r = lireSlack(e, { moi });
  else if (format === 'mail') {
    r = { messages: [], titres: {}, pieces: [] };
    for (const n of e.fichiers.filter(x => /\.(eml|mbox)$/i.test(x))) {
      const l = /\.mbox$/i.test(n) ? lireMbox(texte(e, n), { reseau: reseauDe('outlook'), moi }) : [lireMail(texte(e, n), { reseau: reseauDe('outlook'), moi })];
      for (const x of l) { r.messages.push(x.message); r.pieces.push(...x.pieces); }
    }
  } else throw new Error(`format inconnu : ${format}`);
  const compte = o.compte || 'principal';
  for (const m of r.messages) { m.compte = compte; if (o.reseau && format !== 'meta-json') m.reseau = o.reseau; }
  // Pièces jointes présentes dans l'export : lues en octets (plafonnées), jamais décodées ; rangées en quarantaine par l'appelant.
  const pieces = [...(r.pieces || [])];
  let total = 0;
  for (const n of r.medias || []) {
    if (total > LIMITES.pieces_total) break;
    if (e.taille(n) > LIMITES.piece) continue;
    try { const oct = e.lire(n, LIMITES.piece); total += oct.length; pieces.push({ nom: basename(n), octets: oct }); } catch {}
  }
  return { format, reseau: r.messages[0]?.reseau || reseauDe(FORMATS.find(f => f.id === format)?.reseau), messages: r.messages, titres: r.titres, pieces: pieces.map(p => ({ ...p, risque: risquePieceJointe(p.nom, p.octets) })) };
}

// Importe un fichier dans la boîte : original gardé (chiffré), messages ajoutés (dédupliqués), pièces en quarantaine.
export function importerDans(boite, chemin, { nom = basename(chemin), ...o } = {}) {
  const e = ouvrirExport(chemin, nom);
  try {
    const lu = lireExport(e, o);
    // L'export d'origine est gardé (chiffré) jusqu'à 200 Mo ; au-delà, seuls les messages et pièces jointes le sont
    // (chiffrer plusieurs Go d'un bloc saturerait la mémoire du NAS).
    const taille = statSync(chemin).size;
    const orig = taille <= LIMITES.original ? boite.garderOriginal(readFileSync(chemin), nom) : { sha256: null, note: 'export d’origine trop gros : non recopié' };
    const parNom = new Map();
    for (const p of lu.pieces) { const sha = boite.garderPieceJointe(p.octets, p.nom, p.risque); parNom.set(p.nom, { sha256: sha, taille: p.octets.length, risque: p.risque }); }
    for (const m of lu.messages) m.pieces_jointes = (m.pieces_jointes || []).map(p => { const nomP = typeof p === 'string' ? p : p.nom; const q = parNom.get(nomP); return { ...(typeof p === 'object' ? p : {}), nom: nomP, ...(q ? { sha256: q.sha256, taille: q.taille, risque: q.risque } : { risque: risquePieceJointe(nomP) }) }; });
    const r = boite.ajouter(lu.messages, { titres: lu.titres, origine: 'import', nom, format: lu.format, sha256: orig.sha256 });
    boite.journaliser('import', { nom, format: lu.format, reseau: lu.reseau, ajoutes: r.ajoutes, doublons: r.doublons });
    return { ...r, format: lu.format, reseau: lu.reseau, lus: lu.messages.length, pieces: lu.pieces.length, original: orig.sha256 };
  } finally { e.fermer(); }
}
export const extensionAcceptee = n => ['.txt', '.zip', '.json', '.xml', '.csv', '.eml', '.mbox', '.md'].includes(extname(String(n)).toLowerCase());
