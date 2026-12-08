// Messagerie unifiée (lot 5) : une seule boîte pour les mails Gmail perso et pro (déjà tenus par server/gmail.mjs),
// puis Discord plus tard (même forme de source). Les réponses ne sont que des BROUILLONS : une réponse préparée (par
// l’utilisateur dans la vue, ou par un agent avec proposer_envoi + reponse_a) devient une ligne de la table « envois » en
// attente, la carte habituelle « Message à valider ». Le SEUL chemin d'envoi reste la route de l'interface
// POST /api/envois/:id { decision: 'envoyer' } (session de l’utilisateur, phrase de confiance sur le téléphone) ; ce module
// n'a aucune fonction d'envoi et aucun outil d'agent n'en reçoit.
//
// Une source = { canal, compte, id, disponible(), lister({ requete, max }), lire(id) }. Les messages sont normalisés :
// { cle, canal, compte, id, fil, de, de_nom, de_adresse, a, objet, date, extrait, non_lu, important, libelles }.

export const CANAUX = ['gmail', 'discord'];
// Boîte de réception par défaut : 14 derniers jours, sans les promotions ni les réseaux sociaux.
export const REQUETE_DEFAUT = 'in:inbox newer_than:14d -category:promotions -category:social';

const uneLigne = s => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();
export function decouperAdresse(s) {
  const t = uneLigne(s);
  const m = t.match(/^\s*"?([^"<]*?)"?\s*<([^<>\s]+@[^<>\s]+)>\s*$/);
  if (m) return { nom: m[1].trim() || m[2], adresse: m[2].toLowerCase() };
  const a = t.match(/[^\s<>"(),;:]+@[^\s<>"(),;:]+\.[a-z]{2,}/i);
  return { nom: t.replace(/<[^>]*>/g, '').trim() || (a ? a[0] : ''), adresse: a ? a[0].toLowerCase() : '' };
}
const isoDe = d => { const x = new Date(d || 0); return isNaN(x) ? null : x.toISOString(); };

export function normaliserGmail(m, compte) {
  const de = decouperAdresse(m.de);
  const lib = m.libelles || [];
  return { cle: `gmail:${compte}:${m.id}`, canal: 'gmail', compte, id: m.id, fil: m.fil || null, de: uneLigne(m.de), de_nom: de.nom, de_adresse: de.adresse,
    a: uneLigne(m.a), objet: uneLigne(m.objet) || '(sans objet)', date: isoDe(m.date), extrait: String(m.extrait || '').slice(0, 300),
    non_lu: lib.includes('UNREAD'), important: lib.includes('IMPORTANT') || lib.includes('STARRED'), libelles: lib, entetes_auto: m.entetes_auto || null };
}

// Source Gmail d'un compte (perso / pro) : lecture seule (chercher, lire).
export function sourceGmail(gmail, compte) {
  return {
    canal: 'gmail', compte, id: `gmail:${compte}`,
    nom: (() => { try { return gmail.liste().find(c => c.id === compte)?.nom || compte; } catch { return compte; } })(),
    disponible: () => { try { return !!gmail.existe(compte); } catch { return false; } },
    // État du compte (échéance du jeton en mode Test, autorisation retirée) : lu sans appeler Google.
    etat: () => { try { return gmail.etat().comptes.find(c => c.compte === compte) || null; } catch { return null; } },
    lister: async ({ requete = '', max = 25 } = {}) => (await gmail.chercher(compte, requete || REQUETE_DEFAUT, max)).map(m => normaliserGmail(m, compte)),
    lire: async id => { const m = await gmail.lire(compte, id); return { ...normaliserGmail({ ...m, libelles: [] }, compte), texte: m.texte, cc: uneLigne(m.cc), pieces_jointes: m.pieces_jointes || [], entetes_auto: m.entetes_auto || null, repondre_a: uneLigne(m.reponse_a || ''), message_id: uneLigne(m.message_id || ''), references: uneLigne(m.references || '') }; },
  };
}

// Discord : prévu (bot ou export), pas encore branché. La vue l'affiche comme « bientôt » sans rien appeler.
export function sourceDiscord() {
  return { canal: 'discord', compte: 'discord', nom: 'Discord', id: 'discord', bientot: true, disponible: () => false, lister: async () => [], lire: async () => { throw new Error('Discord pas encore branché'); } };
}

// Données simulées (démonstration sans compte connecté, tests). Aucune vraie adresse.
export function sourceSimulee(compte = 'perso', maintenant = new Date()) { // démonstration seulement : « perso » et « pro » d'exemple
  const il = h => new Date(maintenant.getTime() - h * 3600e3).toISOString();
  const base = {
    perso: [
      { id: 'demo-p1', fil: 'demo-tp1', de: 'Club de randonnée <bureau@rando-exemple.org>', a: 'proprio@exemple.org', objet: 'Sortie de dimanche : covoiturage', date: il(3), extrait: 'Bonjour à tous, qui peut prendre des passagers dimanche ? Départ 8 h du parking…', libelles: ['INBOX', 'UNREAD'], texte: 'Bonjour à tous,\n\nQui peut prendre des passagers dimanche ? Départ 8 h du parking de la mairie.\n\nLe bureau', message_id: '<demo-p1@rando-exemple.org>' },
      { id: 'demo-p2', fil: 'demo-tp2', de: 'Banque Exemple <ne-pas-repondre@banque-exemple.fr>', a: 'proprio@exemple.org', objet: 'Votre relevé est disponible', date: il(30), extrait: 'Votre relevé du mois est disponible dans votre espace client.', libelles: ['INBOX'], texte: 'Votre relevé du mois est disponible dans votre espace client.', message_id: '<demo-p2@banque-exemple.fr>' },
    ],
    pro: [
      { id: 'demo-r1', fil: 'demo-tr1', de: 'Claire RH <claire.rh@entreprise-exemple.fr>', a: 'proprio.pro@exemple.org', objet: 'Candidature : proposition d’entretien', date: il(1), extrait: 'Bonjour l’utilisateur, suite à votre candidature, seriez-vous disponible mardi ou jeudi…', libelles: ['INBOX', 'UNREAD', 'IMPORTANT'], texte: 'Bonjour l’utilisateur,\n\nSuite à votre candidature, seriez-vous disponible mardi ou jeudi prochain pour un entretien de 30 minutes ?\n\nBien cordialement,\nClaire', message_id: '<demo-r1@entreprise-exemple.fr>', reponse_a: 'recrutement@entreprise-exemple.fr' },
      { id: 'demo-r2', fil: 'demo-tr2', de: 'École Exemple <direction@ecole-exemple.fr>', a: 'proprio.pro@exemple.org', objet: 'Planning des cours de robotique', date: il(50), extrait: 'Voici le planning du trimestre, merci de confirmer vos créneaux.', libelles: ['INBOX'], texte: 'Voici le planning du trimestre, merci de confirmer vos créneaux.', message_id: '<demo-r2@ecole-exemple.fr>' },
    ],
  }[compte] || [];
  return {
    canal: 'gmail', compte, nom: compte === 'pro' ? 'Pro' : 'Perso', id: `gmail:${compte}`, simulee: true, disponible: () => true,
    lister: async ({ requete = '' } = {}) => base.filter(m => !requete || `${m.de} ${m.objet} ${m.texte}`.toLowerCase().includes(String(requete).toLowerCase().replace(/^in:inbox.*$/, ''))).map(m => normaliserGmail(m, compte)),
    lire: async id => { const m = base.find(x => x.id === id); if (!m) throw new Error('message introuvable'); return { ...normaliserGmail(m, compte), texte: m.texte, cc: '', pieces_jointes: [], repondre_a: m.reponse_a || '', message_id: m.message_id, references: '' }; },
  };
}

// Toutes les sources d'un coup : une source en erreur (compte pas connecté, autorisation expirée) n'empêche pas les autres ;
// son état est rendu à part (la vue propose alors de connecter le compte).
export async function boiteUnifiee(sources, { requete = '', max = 25, canal = null, compte = null } = {}) {
  const choisies = sources.filter(s => (!canal || s.canal === canal) && (!compte || s.compte === compte));
  const etats = [], messages = [];
  await Promise.all(choisies.map(async s => {
    if (s.bientot) { etats.push({ source: s.id, canal: s.canal, compte: s.compte, nom: s.nom || s.compte, ok: false, bientot: true }); return; }
    if (!s.disponible()) { etats.push({ source: s.id, canal: s.canal, compte: s.compte, nom: s.nom || s.compte, ok: false, code: 'non_connecte' }); return; }
    // Jeton expiré (7 jours du mode Test écoulés, ou refus de Google déjà vu) : état clair « déconnecté », sans appel ni erreur.
    const et = s.etat?.() || null, ech = et?.echeance || null;
    if (et?.expire) { etats.push({ source: s.id, canal: s.canal, compte: s.compte, nom: s.nom || s.compte, ok: false, code: 'expire', ...(ech ? { echeance: ech } : {}), erreur: `compte ${s.compte} déconnecté : l’autorisation Google a expiré${ech?.depasse ? ` le ${new Date(ech.expire_le).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' })}` : ''}, reconnecte-toi` }); return; }
    try { const l = await s.lister({ requete, max }); messages.push(...l); etats.push({ source: s.id, canal: s.canal, compte: s.compte, nom: s.nom || s.compte, ok: true, n: l.length, ...(ech ? { echeance: ech } : {}), ...(s.simulee ? { simulee: true } : {}) }); }
    catch (e) { etats.push({ source: s.id, canal: s.canal, compte: s.compte, nom: s.nom || s.compte, ok: false, code: e.code || 'erreur', erreur: e.message }); }
  }));
  messages.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const ordre = sources.map(s => s.id);
  etats.sort((a, b) => ordre.indexOf(a.source) - ordre.indexOf(b.source));
  return { messages: messages.slice(0, Math.max(1, Math.min(100, Number(max) * Math.max(1, choisies.length) || 50))), sources: etats, non_lus: messages.filter(m => m.non_lu).length };
}

// Réponse à un message lu : champs d'un envoi (table « envois ») à faire valider. Rien ne part d'ici.
// - destinataire : « Répondre à » s'il existe, sinon l'expéditeur ; objet préfixé « Re: » une seule fois ;
// - citation du message d'origine (facultative) ; fil Gmail et en-têtes In-Reply-To / References pour rester dans la conversation.
export function preparerReponse(msg, { texte = '', citer = true } = {}) {
  if (!msg || msg.canal !== 'gmail') throw new Error('réponse possible seulement pour un mail (Discord : plus tard)');
  const dest = decouperAdresse(msg.repondre_a || msg.de).adresse || decouperAdresse(msg.de).adresse;
  if (!dest) throw new Error('adresse de l’expéditeur illisible : écris le destinataire à la main');
  const objet = /^\s*(re|ré|rép)\s*:/i.test(msg.objet || '') ? uneLigne(msg.objet) : `Re: ${uneLigne(msg.objet || '')}`.trim();
  const quand = msg.date ? new Date(msg.date).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'long', timeStyle: 'short' }) : '';
  const cite = citer && msg.texte ? `\n\n${quand ? `Le ${quand}, ` : ''}${msg.de_nom || msg.de} a écrit :\n${String(msg.texte).slice(0, 4000).split('\n').map(l => `> ${l}`).join('\n')}` : '';
  const refs = [msg.references, msg.message_id].filter(Boolean).join(' ').trim();
  return {
    canal: 'gmail', compte: msg.compte, destinataires: dest, cc: '', objet: objet.slice(0, 300), texte: `${String(texte || '').trim()}${cite}`.slice(0, 20000),
    reponse_a: { canal: 'gmail', compte: msg.compte, id: msg.id, fil: msg.fil || null, message_id: msg.message_id || null, references: refs || null, objet: uneLigne(msg.objet).slice(0, 200), de: uneLigne(msg.de).slice(0, 200) },
  };
}

// Lecture sûre de la colonne envois.reponse_a (JSON) pour gmail.brouillon / gmail.envoyer.
export function reponseDeEnvoi(e) {
  try { const r = JSON.parse(e?.reponse_a || 'null'); return r && r.canal === 'gmail' ? { fil: r.fil || null, message_id: r.message_id || null, references: r.references || null } : null; } catch { return null; }
}

// Agent : proposer_envoi avec reponse_a (id du mail, ou { compte, id }) → destinataire, objet, fil et en-têtes repris du
// mail d'origine (lu par Jacquard, lecture seule). Le texte reste celui de l'agent ; la citation du mail suit (citer: false
// pour l'enlever). Le résultat n'est qu'une PROPOSITION (table envois, carte à valider) : rien ne part.
export async function reponsePourAgent(gmail, b = {}) {
  const ra = b.reponse_a && typeof b.reponse_a === 'object' ? b.reponse_a : { id: String(b.reponse_a || '') };
  if (!ra.id) throw new Error('reponse_a : id du mail (donné par chercher_mails) ou { compte, id }');
  const ids = gmail.comptes();
  const compte = [ra.compte, b.compte].find(c => c && ids.includes(c)) || ids[0];
  if (!compte) throw Object.assign(new Error('aucun compte Google connecté'), { code: 'non_connecte' });
  const msg = await sourceGmail(gmail, compte).lire(String(ra.id));
  return preparerReponse(msg, { texte: String(b.texte || ''), citer: b.citer !== false });
}
