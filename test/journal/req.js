// req.js MÉTHODE CHEMIN [CORPS] [ajout|lecture|aucun|faux]
const [m, u, b, j = 'ajout'] = process.argv.slice(2);
const t = j === 'lecture' ? process.env.LEC : j === 'aucun' ? '' : j === 'faux' ? 'x'.repeat(64) : require('fs').readFileSync('/run/secrets/journal_jeton', 'utf8').trim();
const h = { 'content-type': 'application/json' }; if (t) h['x-journal-jeton'] = t;
fetch('http://jt-journal:7791' + u, { method: m, headers: h, body: b || undefined })
  .then(async r => console.log(r.status + ' ' + await r.text()), e => console.log('ERR ' + e.message));
