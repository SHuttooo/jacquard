// Messagerie unifiée, lot 2 (06/12) : AUTRES COMPTES MAIL par IMAP (lecture) et SMTP (envoi au clic de l’utilisateur).
// Gmail supplémentaire, Outlook, hébergeur… : serveur, port, identifiant, MOT DE PASSE D'APPLICATION.
// Sans dépendance : petit client IMAP en lecture seule (LOGIN, SELECT en lecture « EXAMINE », UID SEARCH, UID FETCH
// BODY.PEEK[] : rien n'est marqué lu ni modifié chez le fournisseur) et petit client SMTP (EHLO, STARTTLS, AUTH PLAIN,
// MAIL/RCPT/DATA). Le mail brut est lu par lireMail() (même analyseur que les imports .eml), rangé dans la boîte
// (réseau « mail », compte = identifiant choisi).
// Mots de passe : chiffrés (coffre de la boîte, AES-256-GCM) dans imap-comptes.json (0600) du dossier des secrets ; jamais
// renvoyés à l'interface ni écrits dans le dépôt.
import tls from 'node:tls';
import net from 'node:net';
import { readFileSync, writeFileSync, existsSync, renameSync, mkdirSync, chmodSync } from 'node:fs';
import { dirname, basename } from 'node:path';
import { randomBytes } from 'node:crypto';
import { lireMail } from './messages-imports.mjs';
import { risquePieceJointe } from './messages-modele.mjs';
import { LIMITE_RECUPERATION } from './messages-medias.mjs';

const ID_OK = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const HOTE_OK = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;
const ecrireSecret = (f, o) => { mkdirSync(dirname(f), { recursive: true, mode: 0o700 }); const t = `${f}.tmp-${randomBytes(4).toString('hex')}`; writeFileSync(t, JSON.stringify(o, null, 2), { mode: 0o600 }); renameSync(t, f); try { chmodSync(f, 0o600); } catch {} };
const quoter = s => `"${String(s).replace(/(["\\])/g, '\\$1')}"`;

// ---------------- Client IMAP minimal ----------------
// Réponses lues octet par octet : une ligne peut annoncer un littéral {n} (n octets bruts, puis la suite de la ligne).
export async function ouvrirImap({ hote, port = 993, securise = true, delai_ms = 30000, connecter = null }) {
  const sock = connecter ? connecter() : securise ? tls.connect({ host: hote, port, servername: hote }) : net.connect({ host: hote, port });
  sock.setTimeout?.(delai_ms, () => sock.destroy(new Error('IMAP : délai dépassé')));
  let tampon = Buffer.alloc(0), attente = null, n = 0, ferme = null;
  const courant = { lignes: [], litteraux: [] };
  const lignesSansTag = [];
  sock.on('data', d => { tampon = Buffer.concat([tampon, d]); traiter(); });
  sock.on('error', e => { ferme = e; attente?.ko(e); });
  sock.on('close', () => { ferme = ferme || new Error('IMAP : connexion fermée'); attente?.ko(ferme); });
  let enCours = null; // { texte, litteraux, reste }
  function traiter() {
    for (;;) {
      if (enCours?.reste > 0) {
        if (tampon.length < enCours.reste) return;
        enCours.litteraux.push(tampon.subarray(0, enCours.reste)); tampon = tampon.subarray(enCours.reste); enCours.reste = 0;
      }
      const i = tampon.indexOf('\r\n'); if (i < 0) return;
      const l = tampon.subarray(0, i).toString('latin1'); tampon = tampon.subarray(i + 2);
      if (!enCours) enCours = { texte: '', litteraux: [], reste: 0 };
      enCours.texte += l;
      const lit = l.match(/\{(\d+)\}$/);
      if (lit) { enCours.reste = Number(lit[1]); enCours.texte += '\u0000'; continue; }
      const fini = enCours; enCours = null;
      if (attente && fini.texte.startsWith(`${attente.tag} `)) { const a = attente; attente = null; const ok = /^\S+ OK/i.test(fini.texte); const r = { lignes: courant.lignes.splice(0), litteraux: courant.litteraux.splice(0), fin: fini.texte };
        ok ? a.ok(r) : a.ko(Object.assign(new Error(`IMAP : ${fini.texte.replace(/^\S+\s+/, '').slice(0, 200)}`), { code: /AUTH|LOGIN|credentials|invalid/i.test(fini.texte) ? 'auth' : 'imap' })); }
      else if (attente) { courant.lignes.push(fini.texte); courant.litteraux.push(...fini.litteraux); }
      else lignesSansTag.push(fini.texte);
    }
  }
  const salut = await new Promise((ok, ko) => { const t = () => { if (lignesSansTag.length) return ok(lignesSansTag.shift()); if (ferme) return ko(ferme); setTimeout(t, 20); }; t(); });
  if (!/^\* (OK|PREAUTH)/i.test(salut)) throw new Error(`IMAP : accueil inattendu (${salut.slice(0, 80)})`);
  const commande = texte => new Promise((ok, ko) => { if (ferme) return ko(ferme); const tag = `J${++n}`; attente = { tag, ok, ko }; sock.write(`${tag} ${texte}\r\n`); });
  return {
    commande,
    async connexion(utilisateur, mot_de_passe) { return commande(`LOGIN ${quoter(utilisateur)} ${quoter(mot_de_passe)}`); },
    async examiner(dossier = 'INBOX') { const r = await commande(`EXAMINE ${quoter(dossier)}`); const v = r.lignes.join('\n').match(/UIDVALIDITY (\d+)/i); return { uidvalidity: v ? v[1] : null }; },
    async chercher(critere) { const r = await commande(`UID SEARCH ${critere}`); return (r.lignes.find(l => /^\* SEARCH/i.test(l)) || '').replace(/^\* SEARCH/i, '').trim().split(/\s+/).filter(Boolean).map(Number).filter(Number.isFinite); },
    async lireBrut(uid) { const r = await commande(`UID FETCH ${Number(uid)} (UID BODY.PEEK[])`); return r.litteraux[0] || null; },
    async fermer() { try { await commande('LOGOUT'); } catch {} try { sock.end(); } catch {} },
  };
}

// ---------------- Client SMTP minimal (envoi au clic de l’utilisateur seulement) ----------------
const b64 = s => Buffer.from(String(s), 'utf8').toString('base64');
const motEncode = s => (/^[\x20-\x7e]*$/.test(String(s)) ? String(s) : `=?UTF-8?B?${b64(s)}?=`);
// fichiers (07/12) : [{ nom, octets }] → multipart/mixed (texte + pièces jointes en base64).
export function construireMail({ de, a, objet, texte, en_reponse_a = null, references = null, date = new Date(), domaine = 'jacquard.local', fichiers = [] }) {
  const id = `<${randomBytes(12).toString('hex')}@${String(de).split('@')[1]?.replace(/[^a-z0-9.-]/gi, '') || domaine}>`;
  const corpsTexte = b64(String(texte || '').replace(/\r?\n/g, '\r\n')).replace(/.{76}/g, '$&\r\n');
  const frontiere = `jacquard-${randomBytes(8).toString('hex')}`;
  const h = [`From: ${de}`, `To: ${a}`, `Subject: ${motEncode(objet || '')}`, `Date: ${date.toUTCString().replace('GMT', '+0000')}`, `Message-ID: ${id}`, 'MIME-Version: 1.0',
    ...(fichiers.length ? [`Content-Type: multipart/mixed; boundary="${frontiere}"`] : ['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64']),
    ...(en_reponse_a ? [`In-Reply-To: ${en_reponse_a}`] : []), ...(references || en_reponse_a ? [`References: ${[references, en_reponse_a].filter(Boolean).join(' ')}`] : [])];
  if (h.some(l => /[\r\n]/.test(l))) throw new Error('en-tête de mail invalide');
  if (!fichiers.length) return { brut: `${h.join('\r\n')}\r\n\r\n${corpsTexte}\r\n`, message_id: id };
  let total = 0;
  const parts = [`--${frontiere}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', corpsTexte];
  for (const f of fichiers) {
    total += f.octets.length; if (total > 20 * 1024 ** 2) throw new Error('pièces jointes trop lourdes (20 Mo au plus)');
    const n = motEncode(String(f.nom).replace(/["\r\n\\]/g, '_'));
    parts.push(`--${frontiere}`, `Content-Type: application/octet-stream; name="${n}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${n}"`, '', f.octets.toString('base64').replace(/.{76}/g, '$&\r\n'));
  }
  parts.push(`--${frontiere}--`, '');
  return { brut: `${h.join('\r\n')}\r\n\r\n${parts.join('\r\n')}`, message_id: id };
}
export async function envoyerSmtp({ hote, port = 587, securite = 'starttls', utilisateur, mot_de_passe, de, a, brut, delai_ms = 30000, connecter = null }) {
  if (!/^[^\s<>@]+@[^\s<>@]+$/.test(String(a)) || !/^[^\s<>@]+@[^\s<>@]+$/.test(String(de))) throw new Error('adresse invalide');
  let sock = connecter ? connecter() : securite === 'tls' ? tls.connect({ host: hote, port, servername: hote }) : net.connect({ host: hote, port });
  let tampon = '', attente = null, erreur = null;
  const brancher = s => { s.setTimeout?.(delai_ms, () => s.destroy(new Error('SMTP : délai dépassé'))); s.on('data', d => { tampon += d.toString('latin1'); verifier(); }); s.on('error', e => { erreur = e; attente?.ko(e); }); };
  function verifier() {
    const lignes = tampon.split('\r\n'); const i = lignes.findIndex(l => /^\d{3} /.test(l)); if (i < 0 || !attente) return;
    const rep = lignes.slice(0, i + 1).join('\n'); tampon = lignes.slice(i + 1).join('\r\n');
    const a = attente; attente = null; const code = Number(rep.match(/^(\d{3}) /m)?.[1] || rep.slice(0, 3));
    a.ok({ code, texte: rep });
  }
  const lire = attendu => new Promise((ok, ko) => { if (erreur) return ko(erreur); attente = { ok: r => (attendu.includes(Math.floor(r.code / 100)) || attendu.includes(r.code) ? ok(r) : ko(Object.assign(new Error(`SMTP : ${r.texte.replace(/\n/g, ' ').slice(0, 200)}`), { code: r.code === 535 ? 'auth' : 'smtp' }))), ko }; verifier(); });
  const dire = (cmd, attendu) => { const p = lire(attendu); sock.write(`${cmd}\r\n`); return p; };
  brancher(sock);
  try {
    await lire([2]);
    let ehlo = await dire('EHLO jacquard', [2]);
    if (securite === 'starttls' && !connecter) {
      if (!/STARTTLS/i.test(ehlo.texte)) throw new Error('SMTP : le serveur ne propose pas STARTTLS (choisis « TLS » port 465)');
      await dire('STARTTLS', [2]);
      sock.removeAllListeners('data');
      sock = tls.connect({ socket: sock, servername: hote }); brancher(sock);
      await new Promise((ok, ko) => { sock.once('secureConnect', ok); sock.once('error', ko); });
      ehlo = await dire('EHLO jacquard', [2]);
    }
    await dire(`AUTH PLAIN ${Buffer.from(`\u0000${utilisateur}\u0000${mot_de_passe}`, 'utf8').toString('base64')}`, [235]);
    await dire(`MAIL FROM:<${de}>`, [2]);
    await dire(`RCPT TO:<${a}>`, [2]);
    await dire('DATA', [354]);
    await dire(`${String(brut).replace(/\r\n\./g, '\r\n..')}\r\n.`, [2]);
    await dire('QUIT', [2]).catch(() => {});
  } finally { try { sock.end(); } catch {} }
  return { ok: true };
}

// ---------------- Comptes ----------------
// imap-comptes.json : [{ id, nom, adresse, imap: { hote, port, securise }, smtp: { hote, port, securite } | null, utilisateur, mdp (chiffré) }]
export function creerComptesImap({ fichier, coffre, ouvrir = ouvrirImap, smtp = envoyerSmtp, maintenant = () => new Date() }) {
  const lire = () => { try { return existsSync(fichier) ? JSON.parse(readFileSync(fichier, 'utf8')) : []; } catch { return []; } };
  const ecrire = l => ecrireSecret(fichier, l);
  const motDePasse = c => coffre().dechiffrer(c.mdp).toString('utf8');
  const publique = c => ({ id: c.id, nom: c.nom, adresse: c.adresse, imap: c.imap, smtp: c.smtp || null, utilisateur: c.utilisateur, derniere_synchro: c.derniere_synchro || null, erreur: c.erreur || null });
  function valider(b, existant = null) {
    const id = String(b.id || existant?.id || String(b.nom || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'mail');
    if (!ID_OK.test(id)) throw new Error('identifiant du compte : lettres minuscules, chiffres, - et _');
    const nom = String(b.nom ?? existant?.nom ?? '').replace(/\s+/g, ' ').trim().slice(0, 40); if (!nom) throw new Error('donne un nom au compte (ex. « Mail école »)');
    const adresse = String(b.adresse ?? existant?.adresse ?? '').trim().toLowerCase(); if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(adresse)) throw new Error('adresse mail invalide');
    const hi = String(b.imap_hote ?? existant?.imap?.hote ?? '').trim().toLowerCase(); if (!HOTE_OK.test(hi)) throw new Error('serveur IMAP invalide (ex. imap.gmail.com)');
    const pi = Number(b.imap_port ?? existant?.imap?.port ?? 993); if (!(pi > 0 && pi < 65536)) throw new Error('port IMAP invalide');
    const hs = String(b.smtp_hote ?? existant?.smtp?.hote ?? '').trim().toLowerCase(); if (hs && !HOTE_OK.test(hs)) throw new Error('serveur SMTP invalide (ex. smtp.gmail.com)');
    const ps = Number(b.smtp_port ?? existant?.smtp?.port ?? 587);
    const utilisateur = String(b.utilisateur ?? existant?.utilisateur ?? adresse).trim().slice(0, 200);
    return { id, nom, adresse, imap: { hote: hi, port: pi, securise: true }, smtp: hs ? { hote: hs, port: ps, securite: ps === 465 ? 'tls' : 'starttls' } : null, utilisateur };
  }
  return {
    lister: () => lire().map(publique),
    existe: id => lire().some(c => c.id === id),
    lire1: id => { const c = lire().find(x => x.id === id); return c ? publique(c) : null; },
    ajouter(b) {
      const l = lire(); if (l.length >= 10) throw new Error('10 comptes mail au plus');
      const c = valider(b);
      if (l.some(x => x.id === c.id)) throw new Error(`le compte « ${c.id} » existe déjà`);
      const mdp = String(b.mot_de_passe || ''); if (mdp.length < 4) throw new Error('mot de passe d’application manquant');
      ecrire([...l, { ...c, mdp: coffre().chiffrer(mdp), cree_le: maintenant().toISOString() }]);
      return publique(c);
    },
    modifier(id, b) {
      const l = lire(); const i = l.findIndex(x => x.id === id); if (i < 0) throw new Error('compte inconnu');
      const c = { ...l[i], ...valider({ ...b, id }, l[i]) };
      if (b.mot_de_passe) c.mdp = coffre().chiffrer(String(b.mot_de_passe));
      l[i] = c; ecrire(l); return publique(c);
    },
    retirer(id) { const l = lire(); if (!l.some(x => x.id === id)) throw new Error('compte inconnu'); ecrire(l.filter(x => x.id !== id)); return true; },
    async tester(id) {
      const c = lire().find(x => x.id === id); if (!c) throw new Error('compte inconnu');
      const s = await ouvrir({ hote: c.imap.hote, port: c.imap.port, securise: c.imap.securise !== false });
      try { await s.connexion(c.utilisateur, motDePasse(c)); await s.examiner('INBOX'); } finally { await s.fermer(); }
      return { ok: true };
    },
    // Nouveaux mails de la boîte de réception → boîte unifiée. Premier passage : les 50 derniers.
    async synchroniser(boite, id, { max = 50 } = {}) {
      const l = lire(); const c = l.find(x => x.id === id); if (!c) throw new Error('compte inconnu');
      const s = await ouvrir({ hote: c.imap.hote, port: c.imap.port, securise: c.imap.securise !== false });
      let r = { ajoutes: 0, doublons: 0, rejets: 0, lus: 0 };
      try {
        await s.connexion(c.utilisateur, motDePasse(c));
        const { uidvalidity } = await s.examiner('INBOX');
        const cle = `imap:${id}`;
        let cur = {}; try { cur = JSON.parse(boite.curseur(cle) || '{}'); } catch {}
        if (cur.uidvalidity !== uidvalidity) cur = { uidvalidity, dernier: 0 };
        let uids = cur.dernier ? await s.chercher(`UID ${cur.dernier + 1}:*`) : await s.chercher('ALL');
        uids = uids.filter(u => u > (cur.dernier || 0)).sort((a, b) => a - b).slice(-max);
        const msgs = [];
        for (const u of uids) {
          const brut = await s.lireBrut(u); if (!brut) continue;
          try {
            const { message, pieces = [] } = lireMail(brut.toString('utf8'), { reseau: 'mail', moi: [c.adresse] }) /* comme les imports .eml */;
            // Médias (07/12) : pièces jointes rangées en quarantaine (chiffrées, par empreinte, jamais ouvertes) pour être vues.
            if (boite.garderPieceJointe) message.pieces_jointes = message.pieces_jointes.map((p, i) => { const o = pieces[i]?.octets; if (!o || o.length > LIMITE_RECUPERATION) return p; const risque = risquePieceJointe(p.nom, o); return { ...p, sha256: boite.garderPieceJointe(o, p.nom, risque), ...(risque ? { risque } : {}) }; });
            msgs.push({ ...message, compte: id, id: message.id || `uid-${uidvalidity}-${u}` });
          } catch {}
          cur.dernier = Math.max(cur.dernier || 0, u);
        }
        if (msgs.length) r = { ...boite.ajouter(msgs, { origine: 'imap', nom: `imap:${id}`, format: 'imap' }), lus: uids.length };
        boite.curseur(cle, JSON.stringify(cur));
        c.derniere_synchro = maintenant().toISOString(); c.erreur = null;
      } catch (e) { c.erreur = e.message; ecrire(l); throw e; }
      finally { await s.fermer(); }
      ecrire(l);
      return r;
    },
    // Envoi réel : SEULEMENT sur le clic « Envoyer » de l’utilisateur (route POST /api/envois/:id).
    async envoyer(id, { a, objet, texte, en_reponse_a = null, references = null, fichiers = [] }) {
      const c = lire().find(x => x.id === id); if (!c) throw new Error('compte mail inconnu');
      if (!c.smtp) throw new Error(`pas de serveur d’envoi (SMTP) pour « ${c.nom} » : « Copier » ou ajoute le serveur SMTP`);
      const { brut, message_id } = construireMail({ de: c.adresse, a, objet, texte, en_reponse_a, references, fichiers: fichiers.map(p => ({ nom: basename(p), octets: readFileSync(p) })) });
      await smtp({ hote: c.smtp.hote, port: c.smtp.port, securite: c.smtp.securite, utilisateur: c.utilisateur, mot_de_passe: motDePasse(c), de: c.adresse, a, brut });
      return { message_id, de: c.adresse };
    },
  };
}
