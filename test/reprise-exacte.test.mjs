// Reprise exacte après un gel (lot G, server/etapes-tour.mjs) : tour simulé coupé au milieu, « redémarrage » (nouvelles
// instances sur le même dossier et la même base), puis relance : résumé exact pour le moteur, outil à effet déjà réussi
// non refait, lecture refaisable, ligne coupée par le gel ignorée, journal borné, plafond de 2 reprises inchangé.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, appendFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createEtapes, cleAppel, texteReprise, effetFlux, ACTIONS_A_EFFET } from '../server/etapes-tour.mjs';
import { createFiabilite } from '../server/fiabilite.mjs';
import { createReprisesRedemarrage } from '../server/reprise-redemarrage.mjs';

const dossier = () => mkdtempSync(join(tmpdir(), 'jacquard-etapes-'));

/** Tour 1 coupé au milieu : une lecture, une écriture, un déplacement PC (flux + route), puis un git push sans résultat. */
function tourCoupe(dir, raw) {
  const fia = createFiabilite({ db: { raw }, instance: 'avant-gel' });
  const E = createEtapes({ dir });
  const tour = fia.tours.debut({ thread_id: 'fil-1', project_id: 'p', message_id: 7, kind: 'chat' });
  E.avant({ tour, fil: 'fil-1', id: 'u1', outil: 'Read', entree: { file_path: '/x/notes.md' }, phrase: 'Lit notes.md' });
  E.apres({ tour, id: 'u1', ok: true, resultat: 'contenu…' });
  E.avant({ tour, fil: 'fil-1', id: 'u2', outil: 'Write', entree: { file_path: '/x/rapport.md', content: 'a' }, phrase: 'Écrit rapport.md' });
  E.apres({ tour, id: 'u2', ok: true, resultat: 'File created' });
  // Outil Jacquard : le flux le voit (avant), la route l'exécute (avant + après) ; le résultat du flux n'arrive jamais (gel).
  E.avant({ tour, fil: 'fil-1', id: 'u3', outil: 'mcp__jacquard__pc_deplacer', entree: { de: 'C:/a.pdf', vers: 'C:/Docs/a.pdf' }, phrase: 'Déplace a.pdf' });
  const r = E.avant({ tour, fil: 'fil-1', source: 'route', outil: 'pc_deplacer', entree: { vers: 'C:/Docs/a.pdf', de: 'C:/a.pdf', _thread: 'fil-1' } });
  E.apres({ tour, id: r, ok: true, resultat: '{"ok":true,"deplace":"C:/Docs/a.pdf"}' });
  E.avant({ tour, fil: 'fil-1', id: 'u4', outil: 'Bash', entree: { command: 'git push origin lot' }, phrase: 'Lance une commande : git push' });
  // Ici, le NAS gèle : pas de résultat pour u3 (flux) ni u4.
  E.fermer();
  return { tour };
}

test('tour coupé au milieu → après redémarrage, le moteur reçoit « déjà fait / coupé pendant / reste à faire »', () => {
  const dir = dossier(), raw = new DatabaseSync(':memory:');
  try {
    const { tour } = tourCoupe(dir, raw);
    // Redémarrage : nouvelle instance, nouveau journal relu depuis le disque.
    const fia = createFiabilite({ db: { raw }, instance: 'apres-gel' });
    const orph = fia.tours.orphelins(new Set());
    assert.deepEqual(orph.map(t => t.id), [tour]);
    const E = createEtapes({ dir });
    const plan = [{ texte: 'Ranger les PDF', etat: 'fait' }, { texte: 'Pousser la branche', etat: 'en_cours' }, { texte: 'Écrire le bilan', etat: 'a_faire' }];
    const txt = E.resumeReprise([tour], { plan });
    assert.match(txt, /Déjà fait, NE LE REFAIS PAS \(2\) :\n- Write : Écrit rapport\.md → File created\n- pc_deplacer : Déplace a\.pdf → \{"ok":true/);
    assert.match(txt, /Coupé pendant ces actions \(résultat inconnu\) : vérifie d’abord par une lecture[^\n]*\n- Bash : Lance une commande : git push/);
    assert.match(txt, /Lectures déjà faites : 1 /);
    assert.match(txt, /Reste à faire \(plan du fil\) :\n- Pousser la branche \(en cours\)\n- Écrire le bilan\)$/);
    assert.ok(!/Ranger les PDF/.test(txt), 'une étape faite du plan n’est pas « à faire »');
    // Sans plan : la demande au-dessus.
    assert.match(E.resumeReprise([tour]), /Reste à faire : la demande juste au-dessus, moins ce qui est déjà fait\.\)$/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('reprise : un outil Jacquard à effet déjà réussi n’est pas refait ; lecture et autres arguments passent ; résultat inconnu signalé', () => {
  const dir = dossier(), raw = new DatabaseSync(':memory:');
  try {
    const { tour } = tourCoupe(dir, raw);
    const fia = createFiabilite({ db: { raw }, instance: 'apres-gel' });
    fia.tours.marquer(tour, 'repris', 'redemarrage');
    const t2 = fia.tours.debut({ thread_id: 'fil-1', project_id: 'p', message_id: 7, kind: 'chat', reprise_de: tour });
    assert.equal(fia.tours.enCoursDe('fil-1'), t2);
    assert.deepEqual(fia.tours.ancetres(t2), [tour]);
    const E = createEtapes({ dir });
    const tours = fia.tours.ancetres(t2);
    // Mêmes arguments, autre ordre des clés, autres champs techniques : c'est le même appel.
    const d = E.dejaFait({ tours, outil: 'pc_deplacer', entree: { de: 'C:/a.pdf', vers: 'C:/Docs/a.pdf', _thread: 'fil-1', _project: 'p' } });
    assert.equal(d.etat, 'ok'); assert.equal(d.tour, tour); assert.match(d.resultat, /deplace/);
    assert.equal(E.dejaFait({ tours, outil: 'pc_deplacer', entree: { de: 'C:/b.pdf', vers: 'C:/Docs/b.pdf' } }), null, 'autre fichier : on exécute');
    assert.equal(E.dejaFait({ tours, outil: 'pc_lire', entree: { chemin: 'C:/a.pdf' } }), null, 'lecture : refaisable');
    assert.equal(E.dejaFait({ tours: [], outil: 'pc_deplacer', entree: { de: 'C:/a.pdf', vers: 'C:/Docs/a.pdf' } }), null, 'tour sans reprise : rien à comparer');
    // Dépôt d'envoi commencé côté route juste avant le gel, sans réponse : état inconnu.
    const r = E.avant({ tour: t2, fil: 'fil-1', source: 'route', outil: 'proposer_envoi', entree: { a: 'banque@x.fr', objet: 'RIB' } });
    assert.ok(r);
    const t3 = fia.tours.debut({ thread_id: 'fil-1', project_id: 'p', message_id: 7, kind: 'chat', reprise_de: t2 });
    assert.deepEqual(fia.tours.ancetres(t3), [tour, t2]);
    assert.deepEqual(E.dejaFait({ tours: fia.tours.ancetres(t3), outil: 'proposer_envoi', entree: { objet: 'RIB', a: 'banque@x.fr' } }), { etat: 'inconnu', tour: t2 });
    // Le plafond de 2 reprises reste celui de recupererTours (tours.reprises) : 0, 1, 2.
    assert.deepEqual([tour, t2, t3].map(id => fia.tours.get(id).reprises), [0, 1, 2]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('journal : ligne coupée par le gel ignorée, rotation bornée, classement des effets', () => {
  const dir = dossier();
  try {
    const E = createEtapes({ dir, maxOctets: 2000 });
    E.avant({ tour: 1, id: 'a', outil: 'Edit', entree: { file_path: '/x' } });
    E.fermer();
    appendFileSync(join(dir, 'etapes.jsonl'), '{"t":"apres","tour":1,"id":"a","ok":tr'); // écriture interrompue
    const E2 = createEtapes({ dir, maxOctets: 2000 });
    assert.deepEqual(E2.etapesDe([1]).map(e => [e.outil, e.etat]), [['Edit', 'inconnu']]);
    E2.avant({ tour: 3, id: 'c', outil: 'Write', entree: { file_path: '/y' } }); E2.fermer();
    assert.deepEqual(createEtapes({ dir, maxOctets: 2000 }).etapesDe([3]).map(e => e.outil), ['Write'], 'la ligne suivant la ligne coupée reste lisible');
    for (let i = 0; i < 60; i++) E2.avant({ tour: 2, id: `b${i}`, outil: 'Read', entree: { file_path: `/f${i}` } });
    E2.fermer();
    assert.ok(existsSync(join(dir, 'etapes.1.jsonl')), 'rotation faite');
    assert.ok(statSync(join(dir, 'etapes.jsonl')).size <= 2400 && statSync(join(dir, 'etapes.1.jsonl')).size <= 2400, 'deux fichiers bornés');
    assert.ok(!readFileSync(join(dir, 'etapes.1.jsonl'), 'utf8').includes('"tour":1,'), 'le plus ancien est oublié');
    // Effets : lectures connues non ; écritures, commandes, outils Jacquard de la liste oui ; utiliser_outil jugé sur l'outil réel.
    assert.equal(effetFlux('Read', {}), false); assert.equal(effetFlux('Grep', {}), false);
    assert.equal(effetFlux('Write', {}), true); assert.equal(effetFlux('Bash', { command: 'ls' }), true);
    assert.equal(effetFlux('mcp__jacquard__lister_fils', {}), false); assert.equal(effetFlux('mcp__jacquard__pc_deposer_fichier', {}), true);
    assert.ok(ACTIONS_A_EFFET.has('proposer_envoi') && ACTIONS_A_EFFET.has('pc') && !ACTIONS_A_EFFET.has('permission') && !ACTIONS_A_EFFET.has('executer'));
    const E3 = createEtapes({ dir, fsync: false });
    E3.avant({ tour: 9, id: 'x', outil: 'mcp__jacquard__utiliser_outil', entree: { nom: 'pc_deplacer', arguments: '{"de":"a","vers":"b"}' } });
    const e = E3.etapesDe([9])[0];
    assert.equal(e.outil, 'mcp__jacquard__pc_deplacer'); assert.equal(e.effet, true); assert.equal(e.cle, cleAppel('mcp__jacquard__pc_deplacer', { vers: 'b', de: 'a' }));
    E3.fermer();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('texte borné : 25 actions faites au plus, et compteur de reprises après redémarrage inchangé (2)', () => {
  const etapes = Array.from({ length: 40 }, (_, i) => ({ outil: 'Write', resume: `f${i}`, effet: true, etat: 'ok', resultat: '' }));
  const t = texteReprise(etapes);
  assert.ok(t.includes('- Write : f39') && !t.includes('- Write : f14\n') && t.includes('… et 15 plus anciens'));
  const dir = dossier();
  try {
    const R = createReprisesRedemarrage({ dir });
    assert.deepEqual([R.autoriser('f', 1).ok, R.autoriser('f', 1).ok, R.autoriser('f', 1).ok], [true, true, false]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
