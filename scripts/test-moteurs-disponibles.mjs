import assert from 'node:assert/strict';
import { candidatsDuRole } from '../server/moteurs-par-role.mjs';
import { createPreuve } from '../server/preuve.mjs';
import { modelesCroises, reglagesFin } from '../server/fin-fiable.mjs';
import { createAppelMoteur } from '../server/relecture-croisee.mjs';
import { createSante } from '../server/sante-fournisseurs.mjs';

const appels = [];
const serveur = (id, opts = {}) => ({ id, nom: id, status: async () => ({ ok: true }),
  async *chat({ model }) { appels.push(id + ':' + model); yield { type: 'text', text: 'VÉRIFIÉ\nManque : rien' }; },
  ...opts });
const byId = {
  claude: serveur('claude', { actif: false }),
  codex: serveur('codex', { type: 'codex-cli', modele_defaut: 'sol' }),
  local: serveur('local', { local: true, type: 'openai-local' }),
};
const sante = createSante();
sante.noterEchec(byId.local, 'ECONNREFUSED');
assert.equal((await sante.disponible(byId.claude)).ok, false);
const actif = c => sante.etat(c.provider, { model: c.model }).rang < 2;
const resolveChain = (sel, { project }) => {
  if (sel === 'auto') return (project?.sensible ? [['local','q']] : [['local','q'],['codex','sol'],['codex','luna']])
    .map(([id, model]) => ({ provider: byId[id], model }));
  const [id, model] = sel.split(':');
  if (project?.sensible && !byId[id]?.local) throw new Error('projet sensible');
  return [{ provider: byId[id], model }];
};
const role = (prefs, project) => candidatsDuRole({ preferences: prefs, role: 'verification', project,
  resolveChain, byId, accepte: actif });
assert.deepEqual(role(['claude:haiku', 'local:q']).candidats.map(c => c.model), ['sol','luna']);
assert.deepEqual(role([{codex:'luna'}]).candidats.map(c => c.model), ['luna']);
assert.equal(role(['codex:luna'], { sensible: true }).candidats.length, 0);

const preuve = createPreuve({ db: { getProject: () => ({}), addRun() {} }, getProviders: () => ({ byId }),
  resolveChain, disponible: sante.disponible, ecarte: sante.misALEcart,
  reglages: () => ({ modeles: ['claude:haiku', 'local:q'] }) });
const verifier = modeles => preuve.verifier({ thread: { id:'t', project_id:'p' },
  consigne:'Réparer', reponse:'Réparé', preuves:'test OK', modeles });
assert.equal((await verifier(null)).verifie, true);
assert.deepEqual(appels, ['codex:sol']);
const avis = modelesCroises('codex', { byId, modeleAuteur:'sol', types:{codex:'codex'},
  reglages:reglagesFin({code:{avis_ordre:['claude:haiku','local:q','codex:sol']}}),
  secours:['codex:luna'], accepte:p => actif({provider:p}) });
assert.deepEqual(avis,['codex:luna']);
assert.equal((await verifier(avis)).verifie,true);
assert.ok((await verifier([])).indisponible);
const appeler = createAppelMoteur({ getProviders: () => ({ byId }), disponible: sante.disponible });
for (const selection of ['claude:haiku', 'local:q']) {
  const refus = await appeler({ selection, systeme:'tri', prompt:'fiche' });
  assert.equal(refus.avantAppel, true);
}
assert.deepEqual(appels, ['codex:sol','codex:luna']);
console.log('Rôles, disponibilité, contrôle de preuve, avis distinct et confidentialité vérifiés.');
