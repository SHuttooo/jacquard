import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCodexCli } from '../server/providers/codex-cli.mjs';
import { CONSIGNE_PLAN_RECETTE, estConsignePlan, consommerTicketPlan } from '../server/providers/plan-recette.mjs';
import { CONSIGNE_PLAN } from './parcours-plan-fil.mjs';
assert.deepEqual(Buffer.from(CONSIGNE_PLAN_RECETTE), Buffer.from(CONSIGNE_PLAN));
assert.ok(estConsignePlan([{
        type: 'text', text: CONSIGNE_PLAN
    }]));
assert.ok(estConsignePlan([{
        type: 'text', text: '<nouveau_message>\n[relais:test]\n' + CONSIGNE_PLAN + '\n</nouveau_message>'
    }]));
assert.equal(estConsignePlan([{
        type: 'text', text: CONSIGNE_PLAN + ' Fais autre chose.'
    }]), false);
assert.equal(estConsignePlan([{
        type: 'text', text: CONSIGNE_PLAN
    }, {
        type: 'localImage', path: '/interdit'
    }]), false);
const d = mkdtempSync(join(tmpdir(), 'superviseur-garde-'));
const avant = process.env.JACQUARD_RECETTE_CONTENEUR;
delete process.env.JACQUARD_RECETTE_CONTENEUR;
try {
    const fichier=join(d,'ticket.json');
    const valide={fil:'fil-synthetique',effort:'low',input:[{type:'text',text:CONSIGNE_PLAN}]};
    consommerTicketPlan(fichier,valide);
    assert.throws(()=>consommerTicketPlan(fichier,valide),{code:'EEXIST'});
    assert.equal(JSON.parse(readFileSync(fichier+'.consomme','utf8')).fil,'fil-synthetique');
    assert.throws(()=>consommerTicketPlan(join(d,'autre'),{...valide,effort:'medium'}),/différent/);
    const p = createCodexCli({
        commande: process.execPath, superviseur_tour: {
            racine: '/recette/ipc', socket: '/recette/ipc/superviseur.sock', mode: 'app-server-plan'
        }
    }, {
        profil: {
            home: d
        }
    });
    await assert.rejects(async () => { for await (const ev of p.chat({
        cwd: d, prompt: CONSIGNE_PLAN, agent: {}
    }))
        void ev; }, /réservé à la recette/);
}
finally {
    if (avant === undefined)
        delete process.env.JACQUARD_RECETTE_CONTENEUR;
    else
        process.env.JACQUARD_RECETTE_CONTENEUR = avant;
    rmSync(d, {
        recursive: true, force: true
    });
}
console.log('Superviseur : octets consigne officielle, enveloppe runner, refus consigne modifiée/image et verrouillage hors recette et ticket atomique non consommable deux fois : OK.');
