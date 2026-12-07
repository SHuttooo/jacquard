// Gemini (application) via Google Takeout › Mon activité › Gemini Apps : MyActivity.json (ou .html).
// Takeout ne donne pas de conversations : chaque activité = une invite et la réponse. On les regroupe par jour
// (une « conversation » par journée, id gemini-AAAA-MM-JJ).
import { jsonDe, texteDe, iso, sansHtml, sha256 } from './commun.mjs';

const FICHIER = /(^|\/)(Gemini[^/]*\/)?(MyActivity|MonActivit[ée]|Mon activit[ée])\.(json|html)$/i;
// Noms de fichiers d'un zip parfois en NFD (« é » = e + accent combinant) : comparés en NFC.
const estActivite = f => FICHIER.test(String(f).normalize('NFC'));
// Takeout complet « Mon activité » : un MyActivity par produit (Recherche, YouTube…). Si des dossiers Gemini/Bard
// existent, seuls eux sont lus (le HTML n'a pas de champ « produit » pour trier activité par activité).
function fichiersGemini(fichiers) {
  const tous = fichiers.filter(estActivite);
  const dossierProduit = f => String(f).normalize('NFC').split('/').slice(-2, -1)[0] || '';
  const gemini = tous.filter(f => /Gemini|Bard/i.test(dossierProduit(f)));
  return gemini.length ? gemini : tous;
}
const PREFIXES = /^(Prompted|Asked|Vous avez demandé|A demandé|Requête envoyée|Invite envoyée|Demande)\s*:?\s*/i;

function activitesHtml(html) {
  const out = [];
  const blocs = html.split(/<div class="outer-cell/).slice(1);
  for (const b of blocs) {
    const cellules = [...b.matchAll(/<div class="content-cell[^"]*"[^>]*>([\s\S]*?)<\/div>/g)].map(m => m[1]);
    if (!cellules.length) continue;
    const premiere = cellules[0];
    const parties = premiere.split(/<br\s*\/?>/i);
    const dateBrute = sansHtml(parties.find(p => /\d{4}|\d{1,2}:\d{2}/.test(sansHtml(p)) && /(\d{1,2} [a-zéû]+\.? \d{4}|[A-Z][a-z]{2} \d{1,2}, \d{4})/i.test(sansHtml(p))) || '');
    const titre = sansHtml(parties[0] || '');
    const reste = sansHtml(premiere.replace(parties[0], '').replace(dateBrute, ''));
    out.push({ title: titre, time: dateBrute, reponse: reste, html: true });
  }
  return out;
}

function dateFr(s) {
  // « 25 nov. 2026, 14:03:12 UTC+1 » ou « Nov 25, 2026, 2:03:12 PM CET ».
  const mois = { janv: 0, jan: 0, fevr: 1, févr: 1, feb: 1, mars: 2, mar: 2, avr: 3, apr: 3, mai: 4, may: 4, juin: 5, jun: 5, juil: 6, jul: 6, aout: 7, août: 7, aug: 7, sept: 8, sep: 8, oct: 9, nov: 10, dec: 11, déc: 11 };
  s = String(s).replace(/[  ]/g, ' ');
  let m = s.match(/(\d{1,2}) ([a-zéû]+)\.? (\d{4}),? (?:à )?(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(UTC|GMT)?([+-]\d{1,2})(?::?(\d{2}))?|\s*(CEST|CET))?/i);
  if (m) {
    const mo = mois[m[2].toLowerCase().slice(0, 4)] ?? mois[m[2].toLowerCase().slice(0, 3)];
    if (mo !== undefined) {
      // Décalage : « UTC+1 », « GMT+02:00 », « CET » (+1), « CEST » (+2) ; sans indication, heure de Paris supposée.
      let dec = m[8] != null ? Number(m[8]) * 60 + Math.sign(Number(m[8]) || 1) * Number(m[9] || 0) : m[10] ? (m[10].toUpperCase() === 'CEST' ? 120 : 60) : null;
      if (dec == null) { const ete = mo > 2 && mo < 9 || (mo === 2 && +m[1] >= 25) || (mo === 9 && +m[1] < 25); dec = ete ? 120 : 60; }
      return new Date(Date.UTC(+m[3], mo, +m[1], +m[4], +m[5], +(m[6] || 0)) - dec * 60e3).toISOString();
    }
  }
  const d = new Date(s.replace(/ /g, ' ').replace(/ (CET|CEST|UTC[+-]\d+)$/, ''));
  return isNaN(d) ? null : d.toISOString();
}

export default {
  source: 'gemini',
  detecter(e) {
    const f = fichiersGemini(e.fichiers)[0];
    if (!f) return 0;
    const debut = e.lire(f).subarray(0, 30000).toString('utf8');
    return /Gemini|Bard/i.test(debut) || /Gemini/i.test(f) ? 10 : 0;
  },
  lire(e) {
    const parJour = new Map();
    const utilises = [];
    for (const f of fichiersGemini(e.fichiers)) {
      utilises.push(f);
      let acts = [];
      if (/\.json$/i.test(f)) acts = jsonDe(e, f) || [];
      else acts = activitesHtml(texteDe(e, f));
      for (const a of acts) {
        if (a.products && !a.products.some(p => /Gemini|Bard/i.test(p))) continue;
        if (a.header && !/Gemini|Bard/i.test(a.header) && !a.products) continue;
        const invite = String(a.title || '').replace(PREFIXES, '').trim();
        const quand = a.html ? dateFr(a.time) : iso(a.time);
        if (!invite || !quand) continue;
        const reponse = a.html ? a.reponse : sansHtml((a.safeHtmlItem || []).map(x => x.html).join('\n'));
        const jour = quand.slice(0, 10);
        if (!parJour.has(jour)) parJour.set(jour, []);
        const pj = (a.attachedFiles || a.imageFile ? [].concat(a.attachedFiles || [], a.imageFile || []) : []).map(String);
        const id = 'g:' + sha256(quand + invite).slice(0, 16);
        parJour.get(jour).push({ id, horodatage: quand, role: 'user', auteur: 'proprio', modele: null, texte: invite, pieces_jointes: pj, parent_id: null });
        if (reponse) parJour.get(jour).push({ id: id + ':r', horodatage: quand, role: 'assistant', auteur: 'gemini', modele: null, texte: reponse, pieces_jointes: [], parent_id: id });
      }
    }
    const conversations = [...parJour.entries()].map(([jour, messages]) => {
      messages.sort((a, b) => a.horodatage.localeCompare(b.horodatage) || (a.id.endsWith(':r') ? 1 : -1));
      return { id: `gemini-${jour}`, titre: `Gemini — ${jour}`, canal: 'gemini', debut: messages[0].horodatage, fin: messages.at(-1).horodatage, meta: { regroupement: 'jour' }, messages };
    });
    return { conversations, fichiersUtilises: e.type === 'dossier' ? utilises : e.fichiers };
  },
};
