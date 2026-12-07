// Mémoire (lot E) : « oublie X » (server/memoire-oubli.mjs) et contradictions au rangement d'un souvenir
// (server/memoire-routage.mjs). Pur : dossiers temporaires, aucun serveur.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createOubli, correspond, lireCommandeOubli, sansLignes } from '../server/memoire-oubli.mjs';
import { ajouterAuProfil, ajouterAuProjet, contredit, contradictions, demandeContradiction } from '../server/memoire-routage.mjs';

function banc() {
  const dir = mkdtempSync(join(tmpdir(), 'oubli-'));
  const profil = join(dir, 'Suivi', 'profil.md'), prive = join(dir, 'Suivi', '_prive', 'journal', '2026-12.md'), mem = join(dir, 'projets', 'jacquard', 'memoire.md'), sujet = join(dir, 'projets', 'jacquard', 'memoire', 'nas.md');
  for (const f of [profil, prive, mem, sujet]) mkdirSync(join(f, '..'), { recursive: true });
  writeFileSync(profil, '# Profil\n\n## Retenu par Jacquard\n- 2026-12-02 [matériel] PC fixe de l’utilisateur : RX 6800 XT\n- 2026-12-03 [préférence] l’utilisateur aime les réponses courtes\n');
  writeFileSync(prive, '## 2026-12-04\nRendez-vous chez Dupont pour le genou\n');
  writeFileSync(mem, '# Mémoire du projet\n\n- 2026-12-01 : le NAS gèle si trop de connexions SSH\n- 2026-12-02 : le PC fixe sert au LLM local (RX 6800 XT)\n');
  writeFileSync(sujet, '# NAS\n- Tailscale pour pousser vers Forgejo\n');
  const journal = [];
  const fichiers = () => [{ chemin: profil, etiquette: 'Suivi/profil.md' }, { chemin: prive, etiquette: 'Suivi/_prive/journal/2026-12.md', prive: true }, { chemin: mem, etiquette: 'Jacquard/memoire.md' }, { chemin: sujet, etiquette: 'Jacquard/memoire/nas.md' }, { chemin: profil, etiquette: 'doublon' }, { chemin: join(dir, 'absent.md') }];
  const O = createOubli({ fichiers, journal: t => journal.push(t), registre: join(dir, 'data', 'oublis.jsonl'), maintenant: () => new Date('2026-12-06T20:00:00Z') });
  return { dir, O, journal, profil, prive, mem, sujet, fin: () => rmSync(dir, { recursive: true, force: true }) };
}

test('commande /oublie : lue, sinon null', () => {
  assert.equal(lireCommandeOubli('/oublie ma carte graphique'), 'ma carte graphique');
  assert.equal(lireCommandeOubli('/oublier  RX 6800 '), 'RX 6800');
  assert.equal(lireCommandeOubli('/oublie'), '');
  assert.equal(lireCommandeOubli('/objectif reprendre le sport'), null);
  assert.equal(lireCommandeOubli('oublie ça'), null);
});

test('correspondance : phrase contenue, ou tous les mots porteurs ; jamais un titre', () => {
  assert.ok(correspond('- 2026-12-02 [matériel] PC fixe de l’utilisateur : RX 6800 XT', 'rx 6800'));
  assert.ok(correspond('- PC fixe de l’utilisateur : RX 6800 XT', '6800 fixe'), 'mots dans un autre ordre');
  assert.ok(correspond('- Rendez-vous chez Dupont', 'Dupont'));
  assert.ok(!correspond('# RX 6800', 'RX 6800'), 'les titres restent');
  assert.ok(!correspond('- carte RTX 4090', 'RX 6800'));
});

test('aperçu : toutes les mémoires (privé compris), rien de touché, doublons et absents ignorés', () => {
  const { O, profil, mem, fin } = banc();
  try {
    const avantP = readFileSync(profil, 'utf8'), avantM = readFileSync(mem, 'utf8');
    const a = O.apercu('RX 6800 XT');
    assert.equal(a.total, 2); assert.equal(a.fichiers, 2);
    assert.deepEqual(a.lignes.map(l => l.fichier), ['Suivi/profil.md', 'Jacquard/memoire.md']);
    assert.equal(readFileSync(profil, 'utf8'), avantP); assert.equal(readFileSync(mem, 'utf8'), avantM);
    const p = O.apercu('chez Dupont'); assert.equal(p.total, 1); assert.equal(p.lignes[0].prive, true);
    assert.throws(() => O.apercu('pc'), /4 caractères/);
  } finally { fin(); }
});

test('oublier : retire les lignes cochées seulement, journal et registre sans le contenu', () => {
  const { O, journal, profil, mem, dir, fin } = banc();
  try {
    const a = O.apercu('RX 6800 XT');
    const garder = a.lignes.find(l => l.fichier === 'Jacquard/memoire.md').id;
    const r = O.oublier('RX 6800 XT', { ids: a.lignes.filter(l => l.id !== garder).map(l => l.id), fil: 'fil1' });
    assert.equal(r.retirees, 1);
    assert.ok(!/6800/.test(readFileSync(profil, 'utf8')), 'retiré du profil');
    assert.match(readFileSync(profil, 'utf8'), /réponses courtes/, 'le reste du profil est intact');
    assert.match(readFileSync(mem, 'utf8'), /RX 6800 XT/, 'la ligne décochée reste');
    assert.equal(journal.length, 1); assert.match(journal[0], /1 ligne\(s\) retirée\(s\) de 1 fichier\(s\) \(Suivi\/profil\.md ×1\)/);
    assert.ok(!/6800/i.test(journal[0]), 'le journal ne recopie pas le souvenir');
    const reg = readFileSync(join(dir, 'data', 'oublis.jsonl'), 'utf8');
    assert.ok(!/6800/i.test(reg), 'le registre non plus'); assert.equal(JSON.parse(reg).ignorees, 1);
  } finally { fin(); }
});

test('oublier sans ids : tout ce que l’aperçu montrait ; une ligne changée entre-temps n’est pas retirée', () => {
  const { O, mem, profil, fin } = banc();
  try {
    const a = O.apercu('RX 6800 XT');
    writeFileSync(profil, readFileSync(profil, 'utf8').replace('- 2026-12-02 [matériel] PC fixe de l’utilisateur : RX 6800 XT', '- 2026-12-02 [matériel] PC fixe de l’utilisateur : RX 6800 XT (vérifié)'));
    const r = O.oublier('RX 6800 XT', { ids: a.lignes.map(l => l.id) });
    assert.equal(r.retirees, 1, 'seule la ligne inchangée part');
    assert.match(readFileSync(profil, 'utf8'), /vérifié/);
    assert.ok(!/6800/.test(readFileSync(mem, 'utf8')));
    assert.equal(sansLignes('a\nb\nc', [{ n: 2, ligne: 'x' }]).retirees, 0, 'contenu différent à ce numéro : rien');
  } finally { fin(); }
});

test('contradiction : valeurs différentes ou oui/non sur le même sujet ; sans rapport → rien', () => {
  assert.match(contredit('- 2026-12-02 [matériel] PC fixe de l’utilisateur : RX 6800 XT', 'PC fixe de l’utilisateur : RTX 4090'), /valeurs différentes/);
  assert.match(contredit('- 2026-12-03 [préférence] l’utilisateur aime le café le matin', "L’utilisateur n'aime pas le café le matin"), /oui, l’autre non/);
  assert.equal(contredit('- 2026-12-03 [préférence] l’utilisateur aime le café le matin', 'L’utilisateur joue au foot le dimanche'), null);
  assert.equal(contredit('- 2026-12-01 : tests en tmpfs sur le NAS', 'les tests du NAS passent par lourd.sh'), null);
  assert.equal(contradictions('- 2026-12-02 [matériel] PC fixe de l’utilisateur : RX 6800 XT\n', 'PC fixe de l’utilisateur : RX 6800 XT').length, 0, 'déjà connu : pas une contradiction');
});

test('rangement d’un souvenir : le fait est rangé, la contradiction rendue, l’entrée « En attente » prête', () => {
  const { profil, mem, fin } = banc();
  try {
    const r = ajouterAuProfil(profil, 'PC fixe de l’utilisateur : RTX 4090', { categorie: 'materiel', date: '2026-12-06' });
    assert.match(readFileSync(profil, 'utf8'), /RTX 4090/, 'rangé quand même');
    assert.equal(r.contredit.length, 1); assert.match(r.contredit[0].ligne, /RX 6800 XT/);
    const s = demandeContradiction({ fait: 'PC fixe de l’utilisateur : RTX 4090', contre: r.contredit, ou: 'mémoire globale' });
    assert.equal(s.type, 'question'); assert.ok(s.interne);
    assert.match(s.titre, /Deux souvenirs se contredisent : « PC fixe de l’utilisateur : RTX 4090 »/);
    assert.equal(decodeURIComponent(s.lien.replace('#/dire/', '')), '/oublie PC fixe de l’utilisateur : RX 6800 XT');
    assert.equal(demandeContradiction({ fait: 'PC fixe de l’utilisateur : RTX 4090', contre: r.contredit }).cle, s.cle, 'même contradiction → même clé');
    const p = ajouterAuProjet(mem, 'le NAS gèle si trop de connexions SSH', { date: '2026-12-06' });
    assert.ok(p.deja && !p.contredit, 'déjà connu : ni ajout ni contradiction');
    const q = ajouterAuProjet(mem, 'le PC fixe sert au LLM local (RTX 4090)', { date: '2026-12-06' });
    assert.equal(q.contredit?.length, 1);
  } finally { fin(); }
});
