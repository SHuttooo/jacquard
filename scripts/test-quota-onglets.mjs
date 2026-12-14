import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import YAML from 'yaml';
import { ciblesCompaction, createFilContexte } from '../server/fil-contexte.mjs';
import { lireQuotas } from '../server/quota.mjs';

test('Plafond du pilote même après une session à socle lourd', () => {
  const cible = ciblesCompaction({ provider: 'claude', fenetre: 1000000, coordinateur: true, socle: 98000,
    regles: { compaction_tokens_coordinateur: 120000, compaction_marge: 50000 } });
  assert.equal(cible.seuil, 120000);
  assert.ok(141000 > cible.seuil);
});

test('La jauge et le tour ordinaire tiennent compte du même socle', () => {
  const db = { raw: { prepare: () => ({ all: () => [], get: () => null }), exec() {} } };
  const fil = createFilContexte({ db, getRegles: () => ({ moteur: { compaction_pct: 0.4, compaction_marge: 50000 } }),
    socleFil: id => id === 'grand' ? 100000 : 0 });
  const thread = { id: 'grand', provider: { type: 'claude-cli', fenetre: 200000 } };
  assert.equal(fil.ciblesFil(thread).seuil, fil.ciblesFil(thread, { socle: 100000 }).seuil);
  assert.equal(fil.ciblesFil({ ...thread, id: 'autre' }).seuil, 80000);
});

test('Le nom affiché vient du forfait configuré', async () => {
  const { abonnements } = YAML.parse(readFileSync(new URL('../config/fournisseurs.yaml', import.meta.url), 'utf8'));
  const lire = async () => (await lireQuotas({ fournisseurs: [{ id: 'claude', type: 'claude-cli' }], abonnements }))[0];
  assert.equal((await lire()).plan, 'Max 20x');
  abonnements.claude.plan = 'Pro';
  assert.equal((await lire()).plan, 'Pro');
});

test('Ouverture immédiate, onglets, réponse tardive ignorée après fermeture', async () => {
  const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  const code = ['usagePopover', 'santeHtml', 'santeDetail', 'fournisseurRond'].map(n =>
    app.match(new RegExp('^(?:async )?function ' + n + '\\(.*?^}', 'ms'))[0]).join('\n');
  const S = { thread: { id: 'f' }, sel: 'codex:sol', ctx: { tokens: 10, seuil: 120000 }, conso: {},
    quotas: ['claude', 'codex', 'mistral'].map(provider => ({ provider, fenetres: [{ nom: 'Limite ' + provider, usedPct: 20 }] })),
    sante: [{ id: 'mistral', nom: 'Mistral' }] };
  const mistral = { dataset: { fournisseur: 'mistral' }, focus() {} };
  const p = { style: {}, offsetWidth: 350, querySelectorAll: () => [mistral] };
  let finir, html = '', ouvertures = 0;
  const attente = new Promise(r => { finir = r; });
  const ouvrir = runInNewContext(code + '\nusagePopover', { S, api: () => attente, rafraichirCtx() {}, rendreRond() {}, fmtTok: String,
    esc: String, provName: String, nonInstalle: () => true, provDe: () => ({ detail: 'installation très longue'.repeat(10) }),
    santeEtat: () => 'absent', SANTE_LIB: { absent: 'non installé' },
    popover: (_, h) => { html = h; ouvertures++; }, $: () => p, innerHeight: 800, innerWidth: 1200 });
  const tour = ouvrir({ getBoundingClientRect: () => ({ top: 500, left: 200 }) });
  assert.match(html, /Contexte : 10 sur 120000/);
  assert.match(html, /Limite codex/);
  assert.doesNotMatch(html, /Limite claude|installation très longue/);
  assert.match(html, /data-fournisseur="claude"/);
  S.ctx.compaction_coupee = '2026-12-01';
  let stop = false;
  mistral.onclick({ stopPropagation() { stop = true; } });
  assert.ok(stop, 'le clic ne doit pas parvenir à la fermeture globale après remplacement du bouton');
  assert.match(html, /Résumé suspendu/);
  assert.match(html, /<details[^>]*><summary>Installation<\/summary>.*installation très longue/s);
  assert.doesNotMatch(html, /Limite codex|Limite claude/);
  const avantFermeture = ouvertures;
  p.hidden = true;
  finir({ quotas: S.quotas });
  await tour;
  assert.equal(ouvertures, avantFermeture);
});

test('En Auto, le fournisseur du dernier tour du fil prime sur le premier du rôle', () => {
  const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  const code = app.match(/^function fournisseurRond\(.*?^}/ms)[0];
  const S = { sel: 'auto', thread: { provider: 'claude' }, regles: { roles: { chat: ['codex:sol'] } } };
  assert.equal(runInNewContext(code + '\nfournisseurRond()', { S }), 'claude');
});

test('Le dernier appel déclenche le résumé au seuil, sauf si une passation le traite déjà', () => {
  const runner = readFileSync(new URL('../server/runner.mjs', import.meta.url), 'utf8');
  const code = runner.match(/const seuilCompaction = [^\n]+;[\s\S]*?filCtx\.compacter\(thread.id, [^\n]+;/)[0] + '}';
  const appels = [];
  for (const [entreeDernier, arret] of [[119999], [120000], [141000], [141000, 'contexte']]) {
    runInNewContext(code, { entreeDernier, arret, thread: { id: 'pilote' }, socles: new Map(), soclesAttente: new Set(),
      provider: 'claude', model: 'opus', filCtx: { ciblesFil: () => ({ seuil: 120000 }),
        compacter: async (_, o) => appels.push([o.declencheur, o.tokens_avant]) } });
  }
  assert.deepEqual(appels, [['auto', 120000], ['auto', 141000]]);
});
