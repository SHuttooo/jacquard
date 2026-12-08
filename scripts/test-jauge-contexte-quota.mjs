import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { lireQuotas, notePlanEvent } from '../server/quota.mjs';

const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
function charger(blocs, environnement) {
  const code = blocs.map(nom => app.match(new RegExp(`^(?:async )?function ${nom}\\(.*?^}`, 'ms'))[0]).join('\n');
  return runInNewContext(`${code}\n({ ${blocs.join(', ')} });`, environnement);
}

function jauge(api, quotas = []) {
  const S = { thread: { id: 'pilote' }, conso: { pilote: { contexte: 192348 } }, quotas, ctx: { seuil: 120000 } };
  let html;
  const { usagePopover, surEvCtx } = charger(['usagePopover', 'surEvCtx', 'rafraichirCtx'], {
    S, api, rendreChipsCtx() {}, rendreRond() {}, fmtTok: n => String(n),
    provName: id => id === 'claude' ? 'Claude' : id, esc: String, santeHtml: () => '',
    popover: (_, contenu) => { html = contenu; }, $: () => ({ style: {} }), innerHeight: 800, innerWidth: 1200,
  });
  return { surEvCtx, ouvrir: async () => {
    await usagePopover({ getBoundingClientRect: () => ({ top: 500 }) });
    return html;
  } };
}

test('La jauge affiche le contexte après la fin du résumé', async () => {
  const ui = jauge(async url => url.endsWith('/contexte') ? { tokens: 53367, seuil: 120000 } : {});
  ui.surEvCtx({ type: 'compaction', etat: 'fini', thread_id: 'pilote' }, true);
  assert.match(await ui.ouvrir(), /Contexte : 53367 sur 120000/);
});

test('La fenêtre relit le forfait hebdomadaire Claude à chaque ouverture', async () => {
  const fournisseurs = [{ id: 'claude', type: 'claude-cli' }];
  const ui = jauge(async url => url === '/api/quotas' ? { quotas: await lireQuotas({ fournisseurs, abonnements: {} }) } : {});
  for (const utilisation of [0.92, 0.99]) {
    notePlanEvent('claude', { rateLimitType: 'seven_day', utilization: utilisation });
    assert.match(await ui.ouvrir(), new RegExp(`<b>Claude</b>[\\s\\S]*Semaine, tous modèles[\\s\\S]*<b>${utilisation * 100} %</b>`));
  }
});
