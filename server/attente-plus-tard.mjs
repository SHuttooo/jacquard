// « Plus tard » sur un élément de « En attente de toi » (fiche 9db84380d7ad, 08/12, demande Q264 : « soit effacer ou
// mettre à plus tard ou répondre en texte » ; « une liste à plus tard qui se remplit »).
// Module pur (sans base) : calcule l'échéance d'un report à partir du choix de l'utilisateur, en heure de Paris.
//   '1h'     → dans une heure ;
//   'soir'   → aujourd'hui 20:00 (Paris) ; refusé s'il est déjà passé ;
//   'demain' → demain 09:00 (Paris) ;
//   'date'   → la date donnée (ISO, ou « AAAA-MM-JJTHH:MM » lu en heure de Paris), dans le futur, au plus 1 an ;
//   'sans'   → pas d'échéance : l'élément reste dans « À plus tard » jusqu'à ce que l'utilisateur le reprenne.
export const CHOIX_PLUS_TARD = ['1h', 'soir', 'demain', 'date', 'sans'];
export const HEURE_SOIR = 20, HEURE_DEMAIN = 9;

const FMT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
/** Composantes de l'heure de Paris à l'instant t (ms). */
export function partsParis(t) {
  const o = {}; for (const p of FMT.formatToParts(new Date(t))) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return o; // { year, month, day, hour, minute, second }
}
/** Heure de Paris (a, m, j, h, mi) → instant (ms), changement d'heure compris. */
export function parisVersMs(a, m, j, h = 0, mi = 0) {
  const voulu = Date.UTC(a, m - 1, j, h, mi);
  let t = voulu;
  for (let i = 0; i < 3; i++) {
    const p = partsParis(t);
    const vu = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    if (vu === voulu) break;
    t += voulu - vu;
  }
  return t;
}

/** Le jour existe-t-il au calendrier (pas de 31 février ni de mois 13) ? */
export function dateExiste(a, m, j) {
  if (!(m >= 1 && m <= 12 && j >= 1 && j <= 31)) return false;
  const d = new Date(Date.UTC(a, m - 1, j));
  return d.getUTCFullYear() === a && d.getUTCMonth() === m - 1 && d.getUTCDate() === j;
}

/**
 * Rend { jusqua: ISO | null, libelle } ou { error }.
 * choix : un de CHOIX_PLUS_TARD ; date : pour « date » ; maintenant : ms (tests).
 */
export function echeancePlusTard(choix, { date = null, maintenant = Date.now() } = {}) {
  const c = String(choix || '').trim();
  if (!CHOIX_PLUS_TARD.includes(c)) return { error: `choix : ${CHOIX_PLUS_TARD.join(', ')}` };
  if (c === 'sans') return { jusqua: null, libelle: 'sans date' };
  if (c === '1h') return { jusqua: new Date(maintenant + 3600e3).toISOString(), libelle: 'dans 1 h' };
  const p = partsParis(maintenant);
  if (c === 'soir') {
    const t = parisVersMs(p.year, p.month, p.day, HEURE_SOIR, 0);
    if (t <= maintenant) return { error: `ce soir (${HEURE_SOIR} h) est déjà passé : choisis « demain » ou une date` };
    return { jusqua: new Date(t).toISOString(), libelle: `ce soir ${HEURE_SOIR} h` };
  }
  if (c === 'demain') {
    const lendemain = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
    const t = parisVersMs(lendemain.getUTCFullYear(), lendemain.getUTCMonth() + 1, lendemain.getUTCDate(), HEURE_DEMAIN, 0);
    return { jusqua: new Date(t).toISOString(), libelle: `demain ${HEURE_DEMAIN} h` };
  }
  // date
  const s = String(date || '').trim();
  let t = NaN, decale = null;
  const jma = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  // Le 31 février, le 31 avril, le mois 13, 25:00… : refusés (jamais décalés en silence au jour suivant).
  if (jma && !dateExiste(+jma[1], +jma[2], +jma[3])) return { error: `date : le ${jma[3]}/${jma[2]}/${jma[1]} n’existe pas` };
  const local = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/.exec(s); // champ « date et heure » du navigateur : heure de Paris
  if (local) {
    const [a, m, j, h, mi] = local.slice(1).map(Number);
    if (h > 23 || mi > 59) return { error: `date : ${local[4]}:${local[5]} n’est pas une heure` };
    t = parisVersMs(a, m, j, h, mi);
    // Heure sautée au passage à l'heure d'été (02:xx n'existe pas) : décalée d'une heure vers l'avant (03:xx), et dit,
    // plutôt qu'enregistrée une heure plus tôt.
    const p = partsParis(t);
    if (p.year !== a || p.month !== m || p.day !== j || p.hour !== h || p.minute !== mi) {
      t = parisVersMs(a, m, j, h + 1, mi);
      decale = `${String(h).padStart(2, '0')}:${local[5]} n’existe pas ce jour-là (passage à l’heure d’été) : décalé à ${String(h + 1).padStart(2, '0')}:${local[5]}`;
    }
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(s)) {
    const hm = /T(\d{2}):(\d{2})/.exec(s);
    if (+hm[1] > 23 || +hm[2] > 59) return { error: `date : ${hm[1]}:${hm[2]} n’est pas une heure` };
    t = Date.parse(s);
  }
  if (!Number.isFinite(t)) return { error: 'date : AAAA-MM-JJTHH:MM (heure de Paris) ou ISO complet' };
  if (t <= maintenant) return { error: 'date : elle doit être dans le futur' };
  if (t > maintenant + 366 * 86400e3) return { error: 'date : au plus un an' };
  return { jusqua: new Date(t).toISOString(), libelle: decale ? `à la date choisie, ${decale}` : 'à la date choisie', ...(decale ? { decale } : {}) };
}

/** « jusqu’au mar. 9 déc. 09:00 » (heure de Paris), pour les messages à l'agent et la liste. */
export function libelleJusqua(iso) {
  if (!iso) return 'sans date';
  return new Date(iso).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
