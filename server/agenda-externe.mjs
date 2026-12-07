// Agenda externe en LECTURE seule (lot D, 06/12/2026) : CalDAV (REPORT calendar-query) ou abonnement .ics (GET), sans
// dépendance. Rend les événements sous la même forme que l'agenda Google (gmail.evenements), pour l'outil lire_agenda.
// iCalendar : VEVENT, dates UTC / avec TZID / flottantes (Europe/Paris) / journée entière ; répétitions RRULE courantes
// (DAILY, WEEKLY avec BYDAY, MONTHLY, YEARLY ; INTERVAL, COUNT, UNTIL), EXDATE et occurrences modifiées (RECURRENCE-ID).
// Pas de création d'événement ici : proposer_evenement reste réservé à l'agenda Google (carte d'accord).
const FUSEAU = 'Europe/Paris';
const JOURS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/** Lignes iCalendar dépliées → [{ nom, params, valeur }]. Pur. */
export function lignesIcs(texte) {
  return String(texte || '').replace(/\r?\n[ \t]/g, '').split(/\r?\n/).filter(Boolean).map(l => {
    const i = l.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/); if (i < 0) return null;
    const [nom, ...ps] = l.slice(0, i).split(';');
    const params = Object.fromEntries(ps.map(p => { const j = p.indexOf('='); return [p.slice(0, j).toUpperCase(), p.slice(j + 1).replace(/^"|"$/g, '')]; }));
    return { nom: nom.toUpperCase(), params, valeur: l.slice(i + 1) };
  }).filter(Boolean);
}
const texteIcs = v => String(v || '').replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');

// Décalage (ms) d'un fuseau à un instant donné : heure locale vue dans le fuseau − UTC.
function decalage(ms, fuseau) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: fuseau, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms;
}
/** Heure murale dans un fuseau → instant UTC (ms). Pur. */
export function versUtc(a, mo, j, h, mi, s, fuseau = FUSEAU) {
  const naif = Date.UTC(a, mo - 1, j, h, mi, s);
  let fz = fuseau; try { new Intl.DateTimeFormat('en-US', { timeZone: fz }); } catch { fz = FUSEAU; }
  const t1 = naif - decalage(naif, fz);
  return naif - decalage(t1, fz);
}
/** Valeur DATE / DATE-TIME → { ms, journee: 'AAAA-MM-JJ' | null }. Pur. */
export function lireDate(valeur, params = {}) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(String(valeur || '').trim());
  if (!m) return null;
  const [, a, mo, j, h, mi, s, z] = m;
  if (h == null || params.VALUE === 'DATE') return { ms: Date.UTC(+a, +mo - 1, +j), journee: `${a}-${mo}-${j}` };
  if (z) return { ms: Date.UTC(+a, +mo - 1, +j, +h, +mi, +s), journee: null };
  return { ms: versUtc(+a, +mo, +j, +h, +mi, +s, params.TZID || FUSEAU), journee: null };
}
const dureeMs = d => { const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(d || '')); if (!m) return null; return (m[1] === '-' ? -1 : 1) * (((+m[2] || 0) * 7 + (+m[3] || 0)) * 86400e3 + (+m[4] || 0) * 3600e3 + (+m[5] || 0) * 60e3 + (+m[6] || 0) * 1e3); };

/** Texte iCalendar → VEVENT bruts { uid, titre, lieu, description, debut, fin, rrule, exdates, recurrenceId, annule }. Pur. */
export function evenementsBruts(texte) {
  const out = []; let e = null, profondeur = 0;
  for (const l of lignesIcs(texte)) {
    if (l.nom === 'BEGIN' && l.valeur.toUpperCase() === 'VEVENT') { e = { exdates: [] }; profondeur = 0; continue; }
    if (!e) continue;
    if (l.nom === 'BEGIN') { profondeur++; continue; } // VALARM… ignorés
    if (l.nom === 'END' && profondeur) { profondeur--; continue; }
    if (l.nom === 'END' && l.valeur.toUpperCase() === 'VEVENT') { if (e.debut) out.push(e); e = null; continue; }
    if (profondeur) continue;
    switch (l.nom) {
      case 'UID': e.uid = l.valeur; break;
      case 'SUMMARY': e.titre = texteIcs(l.valeur); break;
      case 'LOCATION': e.lieu = texteIcs(l.valeur); break;
      case 'DESCRIPTION': e.description = texteIcs(l.valeur); break;
      case 'DTSTART': e.debut = lireDate(l.valeur, l.params); break;
      case 'DTEND': e.fin = lireDate(l.valeur, l.params); break;
      case 'DURATION': e.duree = dureeMs(l.valeur); break;
      case 'RRULE': e.rrule = Object.fromEntries(l.valeur.split(';').map(x => x.split('=')).map(([k, v]) => [k.toUpperCase(), v])); break;
      case 'EXDATE': for (const v of l.valeur.split(',')) { const d = lireDate(v, l.params); if (d) e.exdates.push(d.ms); } break;
      case 'RECURRENCE-ID': e.recurrenceId = lireDate(l.valeur, l.params)?.ms ?? null; break;
      case 'STATUS': e.annule = l.valeur.toUpperCase() === 'CANCELLED'; break;
    }
  }
  return out;
}

// Occurrences (débuts en ms) d'une règle de répétition, de debut jusqu'à jusquA. Borne : 2 000 itérations.
function occurrences(debutMs, r, jusquA, { journee = false, fuseau = FUSEAU } = {}) {
  const freq = String(r.FREQ || '').toUpperCase();
  const pas = Math.max(1, Number(r.INTERVAL) || 1);
  const compte = r.COUNT ? Number(r.COUNT) : Infinity;
  const fin = r.UNTIL ? (lireDate(r.UNTIL)?.ms ?? jusquA) : Infinity;
  const borne = Math.min(jusquA, fin);
  // Heure murale du premier début (pour garder 9h00 à travers les changements d'heure).
  const p = journee ? { h: 0, mi: 0, s: 0 } : (() => { const d = new Date(debutMs + decalage(debutMs, fuseau)); return { h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() }; })();
  const jour0 = new Date(journee ? debutMs : debutMs + decalage(debutMs, fuseau));
  const instant = (a, mo, j) => journee ? Date.UTC(a, mo, j) : versUtc(a, mo + 1, j, p.h, p.mi, p.s, fuseau);
  const res = []; let n = 0;
  const pousser = t => { if (t < debutMs || t > borne || n >= compte) return false; res.push(t); n++; return true; };
  const A = jour0.getUTCFullYear(), M = jour0.getUTCMonth(), J = jour0.getUTCDate();
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) return [debutMs];
  const parJour = r.BYDAY ? r.BYDAY.split(',').map(x => JOURS.indexOf(x.replace(/^[+-]?\d+/, '').toUpperCase())).filter(x => x >= 0) : null;
  for (let k = 0; k < 2000 && n < compte; k++) {
    if (freq === 'DAILY') { const t = instant(A, M, J + k * pas); if (t > borne) break; pousser(t); }
    else if (freq === 'WEEKLY') {
      const lundi = J - ((jour0.getUTCDay() + 6) % 7) + k * 7 * pas; // semaine k (débute lundi)
      const jours = parJour || [jour0.getUTCDay()];
      const ts = jours.map(d => instant(A, M, lundi + ((d + 6) % 7))).sort((a, b) => a - b);
      if (ts[0] > borne) break;
      for (const t of ts) pousser(t);
    } else if (freq === 'MONTHLY') { const t = instant(A, M + k * pas, J); if (t > borne) break; if (new Date(journee ? t : t + decalage(t, fuseau)).getUTCDate() === J) pousser(t); }
    else { const t = instant(A + k * pas, M, J); if (t > borne) break; pousser(t); }
  }
  return res;
}

/** Événements d'un texte iCalendar entre deux dates, triés, à la forme de l'agenda Google. Pur. */
export function evenementsIcs(texte, { debut, fin, requete = '', max = 20, lien = null } = {}) {
  const t0 = (debut ? new Date(debut) : new Date()).getTime();
  const t1 = fin ? new Date(fin).getTime() : t0 + 7 * 86400e3;
  if (isNaN(t0) || isNaN(t1)) throw new Error('dates : format ISO attendu (ex. 2026-12-01 ou 2026-12-01T09:00:00+01:00)');
  const bruts = evenementsBruts(texte);
  const modifiees = new Set(bruts.filter(e => e.uid && e.recurrenceId != null).map(e => `${e.uid}@${e.recurrenceId}`));
  const out = [];
  for (const e of bruts) {
    if (e.annule) continue;
    const journee = !!e.debut.journee;
    const duree = e.fin ? e.fin.ms - e.debut.ms : e.duree != null ? e.duree : journee ? 86400e3 : 0;
    const debuts = e.rrule && e.recurrenceId == null ? occurrences(e.debut.ms, e.rrule, t1, { journee }) : [e.debut.ms];
    for (const d of debuts) {
      if (e.rrule && e.recurrenceId == null && (e.exdates.includes(d) || modifiees.has(`${e.uid}@${d}`))) continue;
      const f = d + duree;
      if (f < t0 || d > t1 || (f === t0 && duree > 0)) continue;
      const iso = ms => journee ? new Date(ms).toISOString().slice(0, 10) : new Date(ms).toISOString();
      out.push({ id: `${e.uid || 'ev'}${debuts.length > 1 ? `@${d}` : ''}`.slice(0, 200), titre: e.titre || '(sans titre)', debut: iso(d), fin: iso(f), lieu: e.lieu || '', description: String(e.description || '').slice(0, 500), participants: [], lien, _t: d });
    }
  }
  const mots = String(requete || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/\s+/).filter(Boolean);
  const garde = mots.length ? out.filter(e => { const t = `${e.titre} ${e.lieu} ${e.description}`.toLowerCase().normalize('NFD').replace(/\p{M}/gu, ''); return mots.every(m => t.includes(m)); }) : out;
  return garde.sort((a, b) => a._t - b._t).slice(0, Math.min(Math.max(Number(max) || 20, 1), 50)).map(({ _t, ...e }) => e);
}

// ---------- Transport ----------
const MAX_OCTETS = 8 * 1024 * 1024;
const enteteAuth = c => (c.utilisateur && c.secret ? { authorization: `Basic ${Buffer.from(`${c.utilisateur}:${c.secret}`, 'utf8').toString('base64')}` } : {});
async function lireCorps(r) {
  const t = await r.text();
  if (t.length > MAX_OCTETS) throw new Error('agenda trop gros (8 Mo au plus)');
  return t;
}
const stamp = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
const desXml = s => String(s).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&#13;/g, '\r').replace(/&#10;/g, '\n').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Les calendar-data d'une réponse multistatus CalDAV. Pur. */
export function donneesCaldav(xml) {
  return [...String(xml || '').matchAll(/<(?:[\w-]+:)?calendar-data\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?calendar-data>/gi)].map(m => desXml(m[1]));
}

/**
 * Événements d'un compte externe (type caldav ou ics). compte : { type, url, utilisateur?, secret? }.
 * fetch_ remplaçable (tests). Rend la liste à la forme de gmail.evenements.
 */
export async function evenementsExterne(compte, { debut, fin, requete = '', max = 20 } = {}, { fetch: fetch_ = globalThis.fetch, delai_ms = 20000 } = {}) {
  const t0 = debut ? new Date(debut) : new Date();
  const t1 = fin ? new Date(fin) : new Date(t0.getTime() + 7 * 86400e3);
  if (isNaN(t0) || isNaN(t1)) throw new Error('dates : format ISO attendu (ex. 2026-12-01 ou 2026-12-01T09:00:00+01:00)');
  const signal = AbortSignal.timeout(delai_ms);
  let textes;
  if (compte.type === 'ics') {
    const r = await fetch_(compte.url, { headers: { accept: 'text/calendar, */*;q=0.5', ...enteteAuth(compte) }, redirect: 'follow', signal });
    if (!r.ok) throw new Error(`agenda : réponse ${r.status} du serveur`);
    textes = [await lireCorps(r)];
  } else if (compte.type === 'caldav') {
    const corps = `<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${stamp(t0.getTime() - 86400e3)}" end="${stamp(t1.getTime())}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
    const r = await fetch_(compte.url, { method: 'REPORT', headers: { depth: '1', 'content-type': 'application/xml; charset=utf-8', ...enteteAuth(compte) }, body: corps, redirect: 'follow', signal });
    if (r.status === 401 || r.status === 403) throw new Error('agenda CalDAV : connexion refusée (identifiant ou mot de passe d’application)');
    if (!r.ok && r.status !== 207) throw new Error(`agenda CalDAV : réponse ${r.status} (l’adresse doit être celle d’un calendrier, pas du compte)`);
    textes = donneesCaldav(await lireCorps(r));
  } else throw new Error(`pas un agenda : ${compte.type}`);
  return evenementsIcs(textes.join('\n'), { debut: t0.toISOString(), fin: t1.toISOString(), requete, max });
}
