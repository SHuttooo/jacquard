import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CONSIGNE } from './parcours-code-mesure.mjs';
import { armerPermisCode, fournisseurBancCode, MODELE_BANC_CODE } from '../server/permis-parcours-code.mjs';

test('le fournisseur du parcours ne reçoit que le tour autorisé, une seule fois', async t => {
  const data = mkdtempSync(join(tmpdir(), 'permis-code-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const cwd = join(data, 'jacquard');
  mkdirSync(cwd);
  const recues = [];
  const faux = {
    async *chat(req) { recues.push(req); yield { type: 'text', text: 'réponse fictive' }; },
    async status() { assert.fail('Le statut ne doit pas joindre le fournisseur.'); },
    prechauffer() { assert.fail('Le préchauffage ne doit pas être exposé.'); },
  };
  const fournisseur = fournisseurBancCode(data, faux);
  const req = {
    model: MODELE_BANC_CODE,
    cwd,
    prompt: '<contexte_projet>Projet de test</contexte_projet>\n\n<nouveau_message>\n[relais:test]\n' + CONSIGNE
      + '\n</nouveau_message>\n\nRéponds uniquement au nouveau message ci-dessus.',
    agent: { effort: 'medium', env: { JACQUARD_FIL: 'fil-autorise' } },
  };
  const executer = async requete => {
    const reponses = [];
    for await (const reponse of fournisseur.chat(requete)) reponses.push(reponse);
    return reponses;
  };
  const refus = /sans permis valide et disponible/;
  assert.equal((await fournisseur.status()).ok, true);
  assert.equal(fournisseur.prechauffer, undefined);
  await assert.rejects(executer(req), refus);
  const permis = { fil: 'fil-autorise', cwd, modele: MODELE_BANC_CODE, effort: 'medium', consigne: CONSIGNE };
  const fermer = armerPermisCode(data, permis);
  assert.throws(() => armerPermisCode(data, permis), { code: 'EEXIST' });

  // Cas de la synthèse réelle, ainsi qu'une variante qui recyclerait modèle, effort et texte du banc.
  await assert.rejects(executer({ cwd, model: 'gpt-6-luna', prompt: 'Réécris la fiche à jour.', agent: {} }), refus);
  await assert.rejects(executer({ ...req, agent: { effort: 'medium' } }), refus);
  await assert.rejects(executer({ ...req, model: 'gpt-6-luna' }), refus);
  await assert.rejects(executer({ ...req, agent: { ...req.agent, effort: 'low' } }), refus);
  await assert.rejects(executer({ ...req, cwd: data }), refus);
  await assert.rejects(executer({ ...req, sessionId: 'ancienne-session' }), refus);
  await assert.rejects(executer({ ...req, prompt: req.prompt.replace(CONSIGNE, CONSIGNE + ' Ajoute une synthèse.') }), refus);
  await assert.rejects(executer({ ...req, prompt: 'Réécris la fiche à jour.\n\n' + CONSIGNE }), refus);
  assert.deepEqual(recues, []);

  const resultats = await Promise.allSettled([executer(req), executer(req)]);
  assert.equal(resultats.filter(x => x.status === 'fulfilled').length, 1);
  assert.equal(resultats.filter(x => x.status === 'rejected' && refus.test(x.reason.message)).length, 1);
  assert.deepEqual(recues, [req]);
  fermer();
  await assert.rejects(executer(req), refus);

  const revoquer = armerPermisCode(data, permis);
  revoquer();
  await assert.rejects(executer(req), refus);
  assert.deepEqual(recues, [req]);
});
