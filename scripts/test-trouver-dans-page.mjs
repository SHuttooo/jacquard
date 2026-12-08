import assert from 'node:assert/strict';
import { routesAgents } from '../server/routes-agents.mjs';
import { telecharger } from '../server/telechargement.mjs';

const blocs = Array.from({ length: 60 }, (_, i) => `Paragraphe ${i} — ${'texte de la documentation '.repeat(5)}`.trim());
blocs[20] = 'Le RÉGLAGE\n     du capteur est facultatif.';
blocs[22] = 'Un réglage du capteur est possible après calibration.';
blocs[40] = 'Un réglage sans rapport.';
const page = `<html><body>${blocs.map(texte => `<p>${texte}</p>`).join('')}</body></html>`;
let requetes = 0;
const requete = async () => {
  requetes++;
  return { status: 200, headers: { 'content-type': 'text/html' }, corps: [Buffer.from(page)] };
};
async function appeler(url, mots, requetePage = requete) {
  return routesAgents({
    TOKEN: 'test',
    readBody: async () => ({ _project: 'test', url, mots }),
    ownerOf: () => 'proprio',
    runner: { logActivity() {} },
    db: { getProject: () => ({}), ancestors: () => [] },
    agentQuota: () => false,
    getRegles: () => ({}),
    telechargerFn: options => telecharger({ ...options, requete: requetePage }),
    json: (_res, statut, corps) => ({ statut, corps }),
  }, { headers: { 'x-jacquard-token': 'test' } }, { end() {} }, { p: '/api/agent/trouver_dans_page' });
}

const resultat = await appeler('https://example.com/doc', ['réglage', 'capteur']);
assert.equal(resultat.statut, 200);
assert.deepEqual(resultat.corps, { paragraphes: blocs.slice(19, 24).map(p => p.replace(/\s+/g, ' ')) });
assert.ok(JSON.stringify(resultat.corps).length < blocs.join('\n').length * 0.2);
assert.deepEqual((await appeler('https://example.com/doc', ['introuvable'])).corps, { paragraphes: [] });
assert.equal((await appeler('https://example.com/doc', [' '])).statut, 400);
const prive = await appeler('http://127.0.0.1/doc', ['capteur']);
assert.equal(prive.statut, 403);
assert.match(prive.corps.error, /privé|local/i);
assert.equal(requetes, 2);

const redirige = await appeler('https://example.com/doc', ['capteur'], async () => ({
  status: 302, headers: { location: 'http://192.168.1.1/page' },
}));
assert.equal(redirige.statut, 403);
console.log('Extraits sous 20 % de la page, contexte sans doublon et adresses privées refusées.');
