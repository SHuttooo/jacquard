// Bot Jacquard (server/bot.mjs, server/bot-messagerie.mjs) : fil par personne, phrases simples, regroupement, délai,
// reformulation bornée, « fais-moi le point », consigne avec l'état des fils, messagerie selon les réglages d'accès IA.
// Base SQLite temporaire, aucun modèle réel, aucun réseau.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDb } from '../server/db.mjs';
import { createCycleFil } from '../server/cycle-fil.mjs';
import { createBot, phraseSimple, estTechnique, reformulationPropre, demandeDePoint, regrouper, aSignaler, reglagesBot } from '../server/bot.mjs';
import { contenuPermis, apercuMessagerie, texteApercu } from '../server/bot-messagerie.mjs';

function banc({ appeler = null, maintenant = () => Date.now() } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'jq-bot-'));
  const db = openDb(join(dir, 'jacquard.db'));
  const evts = [];
  const runner = { emit: e => evts.push(e), running: new Set(), logActivity() {} };
  let bot = null;
  const cycleFil = createCycleFil({ db, runner, attenteMs: 1, exclure: id => bot?.estBot(id) });
  bot = createBot({ db, runner, cycleFil, appeler, maintenant, attenteMs: 1, regles: () => ({ roles: { simple: ['codex:gpt-6-luna'] } }), consigne: () => 'CONSIGNE DU BOT' });
  return { dir, db, runner, evts, bot, cycleFil, fin: () => { try { db.raw.close?.(); } catch {} rmSync(dir, { recursive: true, force: true }); } };
}
const repondre = (db, t, content, meta = null) => db.addMessage({ thread_id: t.id, role: 'assistant', author: 'agent', content, meta });

test('phrases simples (pur)', () => {
  assert.equal(phraseSimple({ titre: 'Corriger la page Réglages', etat: 'fini', phrase: 'La page s’ouvre de nouveau.' }), '« Corriger la page Réglages » a fini : La page s’ouvre de nouveau.');
  assert.match(phraseSimple({ titre: 'X', etat: 'bloque', demande: { id: 12, titre: 'Puis-je supprimer le dossier ?' } }), /attend ta réponse \(Q12 : Puis-je supprimer/);
  assert.match(phraseSimple({ etat: 'echec', principale: true, phrase: 'aucun modèle' }), /^La conversation principale n'a pas abouti : aucun modèle\.$/);
  assert.ok(estTechnique('tests verts dans server/bot.mjs, commit 83684c86'));
  assert.ok(!estTechnique('Le rapport est prêt et envoyé en brouillon.'));
  assert.equal(reformulationPropre('« Voici : le travail est fini. »'.replace('« ', '')), 'Le travail est fini.');
  assert.equal(reformulationPropre('ok'), null);
});

test('« fais-moi le point » reconnu, pas au milieu d’une phrase', () => {
  for (const s of ['Fais-moi le point', 'fais moi le point stp', 'Jacquard, fais-moi le point.', 'le point du jour', 'tu me fais le point ?']) assert.ok(demandeDePoint(s), s);
  for (const s of ['fais le point sur le chantier du terminal et corrige', 'le point de croix', '']) assert.ok(!demandeDePoint(s), s);
});

test('regroupement et délai par fil (pur)', () => {
  assert.deepEqual(Object.keys(regrouper({ a: '1', b: '2' }, 'a', '3')), ['b', 'a']);
  const t0 = 1_000_000;
  assert.ok(aSignaler({ etat: 'fini', dernier: undefined, maintenant: t0 }));
  assert.ok(!aSignaler({ etat: 'fini', dernier: { etat: 'fini', le: t0 }, maintenant: t0 + 60e3, min: 10 }));
  assert.ok(aSignaler({ etat: 'bloque', dernier: { etat: 'fini', le: t0 }, maintenant: t0 + 60e3, min: 10 }), 'un blocage passe toujours');
  assert.ok(aSignaler({ etat: 'fini', dernier: { etat: 'fini', le: t0 }, maintenant: t0 + 11 * 60e3, min: 10 }));
  assert.equal(reglagesBot({ silence_s: 99, voix_haute: true }).silence_s, 6);
  assert.equal(reglagesBot({ voix_haute: true }).voix_haute, false, 'lecture à voix haute : plus tard');
});

test('un fil par personne, modèle léger, retiré de la ligne au coordinateur', async () => {
  const B = banc();
  try {
    const t = B.bot.filDe('proprio', 'jacquard');
    assert.equal(t.title, 'Jacquard'); assert.equal(t.kind, 'fil'); assert.equal(t.choix_modele, 'codex:gpt-6-luna');
    assert.equal(B.bot.filDe('proprio', 'jacquard').id, t.id, 'même fil au second appel');
    assert.ok(B.bot.estBot(t.id));
    const r = B.bot.regler('proprio', { regroupement_min: 3, voix_haute: true, inconnu: 1 });
    assert.equal(r.regroupement_min, 3); assert.equal(r.voix_haute, false);
    // Le bot répond : aucune ligne « Fil « Jacquard » : … » dans la conversation principale.
    const pr = B.db.coordinatorThread('jacquard');
    repondre(B.db, t, 'Bonjour l’utilisateur.');
    B.cycleFil.finDeTour(t.id);
    assert.equal(B.db.listMessages(pr.id).length, 0);
    const f = B.db.createThread({ project_id: 'jacquard', title: 'Un vrai fil' });
    repondre(B.db, f, 'Fini.'); B.cycleFil.finDeTour(f.id);
    assert.equal(B.db.listMessages(pr.id).length, 1, 'un fil ordinaire garde sa ligne');
  } finally { B.fin(); }
});

test('traducteur : fin de fil → une phrase dans le bot, regroupée, sans doublon rapproché', async () => {
  let now = Date.parse('2026-12-13T19:00:00Z');
  const B = banc({ maintenant: () => now });
  try {
    const bt = B.bot.filDe('proprio', 'jacquard');
    const f1 = B.db.createThread({ project_id: 'jacquard', title: 'Corriger la page Réglages' });
    const f2 = B.db.createThread({ project_id: 'jacquard', title: 'Lire les mails' });
    repondre(B.db, f1, 'La page Réglages s’ouvre de nouveau, rien d’autre à faire.');
    await B.bot.signalerFin(f1.id);
    repondre(B.db, f2, 'Trois mails importants, résumés plus haut.');
    await B.bot.signalerFin(f2.id);
    const msgs = B.db.listMessages(bt.id).filter(m => m.role === 'assistant' && m.author === 'jacquard');
    assert.equal(msgs.length, 1, 'les deux lignes dans un seul message');
    assert.match(msgs[0].content, /« Corriger la page Réglages » a fini/);
    assert.match(msgs[0].content, /« Lire les mails » a fini/);
    // Même état 1 min plus tard : rien de neuf.
    now += 60e3; await B.bot.signalerFin(f1.id);
    assert.equal(B.db.listMessages(bt.id).filter(m => m.role === 'assistant' && m.author === 'jacquard')[0].content.split('\n').length, 2);
    // Le fil du bot lui-même ne s'annonce jamais.
    repondre(B.db, bt, 'Bonjour !');
    assert.equal(await B.bot.signalerFin(bt.id), null);
  } finally { B.fin(); }
});

test('traducteur : phrase technique reformulée par un petit modèle, plafond respecté', async () => {
  const appels = [];
  const B = banc({ appeler: async ({ prompt }) => { appels.push(prompt); return { text: 'Le correctif est prêt et vérifié.' }; } });
  try {
    B.bot.filDe('proprio', 'jacquard');
    B.bot.regler('proprio', { reformulations_heure: 1 });
    const f = B.db.createThread({ project_id: 'jacquard', title: 'Réparer le terminal' });
    repondre(B.db, f, 'Correctif appliqué dans server/terminal.mjs, tests verts (commit 1a2b3c4d).');
    const [l] = await B.bot.signalerFin(f.id);
    assert.match(l, /Le correctif est prêt et vérifié/);
    const g = B.db.createThread({ project_id: 'jacquard', title: 'Autre' });
    repondre(B.db, g, 'Patch dans web/app.js appliqué.');
    const [l2] = await B.bot.signalerFin(g.id);
    assert.match(l2, /web\/app\.js/, 'plafond atteint : phrase du code telle quelle');
    assert.equal(appels.length, 1);
  } finally { B.fin(); }
});

test('consigne du tour : prompt, id de la principale, état des fils', () => {
  const B = banc();
  try {
    const bt = B.bot.filDe('proprio', 'jacquard');
    const pr = B.db.coordinatorThread('jacquard');
    const f = B.db.createThread({ project_id: 'jacquard', title: 'Préparer le rapport' });
    repondre(B.db, f, 'Le rapport est prêt.');
    const c = B.bot.consigneTour(bt);
    assert.match(c, /CONSIGNE DU BOT/);
    assert.ok(c.includes(`fil = "${pr.id}"`));
    assert.match(c, /« Préparer le rapport » \(fil [\w-]+\) : a fini : Le rapport est prêt/);
    assert.ok(!c.includes(`(fil ${bt.id})`), 'le bot ne se liste pas lui-même');
  } finally { B.fin(); }
});

test('messagerie : contenu seulement si le réglage d’accès IA le permet, lectures notées', () => {
  const niveaux = { 'gmail:perso': 'auto', whatsapp: 'demande', discord: 'aucun' };
  const toujours = new Set(['c2']);
  const notes = [];
  const acces = { niveau: k => niveaux[k] || 'demande', lire: conv => toujours.has(conv) ? { portee: 'toujours' } : null, noterLecture: x => notes.push(x) };
  const convs = [
    { conv: 'c1', reseau: 'gmail', compte: 'perso', reseau_nom: 'Gmail', titre: 'Prof', extrait: 'Rapport vendredi', a_repondre: true, niveau: 'N2' },
    { conv: 'c2', reseau: 'whatsapp', compte: 'moi', reseau_nom: 'WhatsApp', titre: 'Paul', extrait: 'On se voit ?', a_repondre: true, niveau: 'N2' },
    { conv: 'c3', reseau: 'whatsapp', compte: 'moi', reseau_nom: 'WhatsApp', titre: 'Léa', extrait: 'secret', a_repondre: true, niveau: 'N2' },
    { conv: 'c4', reseau: 'discord', compte: 'x', reseau_nom: 'Discord', titre: 'Serveur', extrait: 'non', a_repondre: true, niveau: 'N2' },
    { conv: 'c5', reseau: 'gmail', compte: 'perso', reseau_nom: 'Gmail', titre: '[conversation privée]', extrait: 'N3', a_repondre: true, niveau: 'N3', prive_masque: true },
  ];
  assert.deepEqual(convs.map(c => contenuPermis(c, acces)), [true, true, false, false, false]);
  const boite = { totaux: () => ({ a_repondre: 5, non_lus: 7, comptes: [{ reseau: 'gmail', reseau_nom: 'Gmail', compte: 'perso', a_repondre: 2, non_lus: 3 }] }), lister: () => convs };
  const a = apercuMessagerie({ boite, acces, declencheur: 'veille' });
  assert.deepEqual(a.lisibles.map(x => x.conv), ['c1', 'c2']);
  assert.equal(a.sans_acces, 3);
  assert.deepEqual(notes.map(n => n.conv), ['c1', 'c2']);
  assert.ok(notes.every(n => n.declencheur === 'veille'));
  const txt = texteApercu(a);
  assert.match(txt, /5 conversation\(s\) à répondre/);
  assert.ok(!txt.includes('secret') && !txt.includes('N3'));
  assert.match(txt, /contenu_externe|Rapport vendredi/);
  // Deuxième passage dans l'heure : pas de nouvelle ligne de journal (même déclencheur, même Map).
  const deja = new Map(); apercuMessagerie({ boite, acces, dejaNotes: deja }); const n = notes.length; apercuMessagerie({ boite, acces, dejaNotes: deja });
  assert.equal(notes.length, n);
});
