// Adresses dictées à l'oral : quand un destinataire n'a jamais échangé de mail avec l’utilisateur,
// on cherche dans ses mails (envoyés et reçus) des adresses proches (même domaine, distance d'édition faible)
// pour les proposer sur la carte d'envoi (« Vouliez-vous dire … ? »). Rien n'est changé sans son clic.

export function distance(a, b) {
  a = String(a); b = String(b);
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prec = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prec + (a[i - 1] === b[j - 1] ? 0 : 1));
      prec = t;
    }
  }
  return d[b.length];
}

const RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
export const adresses = s => [...new Set((String(s || '').match(RE) || []).map(x => x.toLowerCase()))];

// Adresses proches de `cible` parmi `connues` : même domaine (ou domaine à 1 près), partie locale à <= 3 modifications.
export function proches(cible, connues, max = 3) {
  const [loc, dom] = cible.toLowerCase().split('@');
  const seuil = Math.min(3, Math.max(1, Math.floor(loc.length / 3)));
  return [...new Set(connues)].filter(x => x !== cible.toLowerCase()).map(x => {
    const [l2, d2] = x.split('@');
    const dd = d2 === dom ? 0 : distance(d2, dom);
    return { adresse: x, d: distance(l2, loc) + dd, dd };
  }).filter(x => x.dd <= 1 && x.d > 0 && x.d <= seuil).sort((p, q) => p.d - q.d).slice(0, max).map(x => x.adresse);
}

// Pour chaque destinataire jamais vu dans les mails : { dicte, proposees[] }. gmail = module server/gmail.mjs.
export async function suggerer(gmail, compte, destinataires) {
  const out = [];
  for (const a of adresses(destinataires)) {
    const connu = await gmail.chercher(compte, `from:${a} OR to:${a} OR cc:${a}`, 1);
    if (connu.length) continue;
    const dom = a.split('@')[1];
    const vus = [];
    for (const q of [`in:sent to:${dom}`, `from:${dom}`]) for (const m of await gmail.chercher(compte, q, 25)) vus.push(...adresses(`${m.de} ${m.a}`));
    const p = proches(a, vus);
    out.push({ dicte: a, proposees: p });
  }
  return out;
}
