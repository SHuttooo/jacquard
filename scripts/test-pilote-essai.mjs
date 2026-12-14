// Pilote Évolution, réglages du 01/12/2026 (audit Évolution E1, E3, E4, E6). Base et dossiers jetables, aucun modèle.
//   E1 : tests et essai de démarrage du Pilote passent par scripts/lourd.sh (verrou commun) ; abandon du verrou = NAS
//        occupé, pas un échec ; repli direct sous Windows.
//   E3 : refus net d'un lot qui supprime un test, retire des assertions sans en ajouter autant, ou ajoute un échec toléré.
//   E4 : /api/sante/profonde : contrôles, serveur MCP qui liste ses outils, mini-tour au plus toutes les 10 min (cache).
//   E6 : mode essai (revu le 03/12) : 1 chantier par nuit (0 h-7 h), 2 par journée (7 h-24 h), comptés à part, 1 à la
//        fois ; anciennes clés encore lues ; seulement les fiches « gênant » hors
//        garde, regles.yaml et PC / Electron.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createPiloteEvolution, ficheEssai, reglagesEffectifs, affaiblitTests, REGLAGES_PILOTE, heureParis, fenetreEssai } from '../server/pilote-evolution.mjs';
import { createSanteProfonde, verifierMcp, causeEchecTour } from '../server/sante-profonde.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 600)}` : ''); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-pilote-essai-'));
const ROOT = join(import.meta.dirname, '..');
const parisA = h => { const d = new Date('2026-12-02T00:00:00Z'); for (let i = 0; i < 48; i++) { const t = d.getTime() + i * 3600e3; if (heureParis(t) === h) return t; } return d.getTime(); };
try {
  // ------------------------------------------------------------------ E6
  console.log('E6 — mode essai');
  vrai(REGLAGES_PILOTE.essai.actif === false && reglagesEffectifs({ ...REGLAGES_PILOTE }).plafond_jour === REGLAGES_PILOTE.plafond_jour, 'mode essai coupé par défaut dans le code : réglages normaux');
  const eff = reglagesEffectifs({ ...REGLAGES_PILOTE, essai: { actif: true } });
  vrai(eff.fenetres && eff.par_nuit === 1 && eff.par_jour === 2 && eff.simultanes === 1, 'mode essai : 1 par nuit, 2 par journée, 1 à la fois', JSON.stringify(eff));
  const anc = reglagesEffectifs({ ...REGLAGES_PILOTE, essai: { actif: true, plafond_jour: 1, par_passage: 0, par_passage_nuit: 1, simultanes: 1 } });
  vrai(!anc.fenetres && anc.plafond_jour === 1 && anc.par_passage === 0 && anc.par_passage_nuit === 1 && anc.essai.ancien, 'anciennes clés seules : ancien calcul (compatibilité)', JSON.stringify(anc));
  { const n = fenetreEssai(parisA(3)), j = fenetreEssai(parisA(14)), m = fenetreEssai(parisA(23));
    vrai(n.nuit && heureParis(n.debut) === 0 && parisA(3) - n.debut === 3 * 3600e3 && !j.nuit && heureParis(j.debut) === 7 && parisA(14) - j.debut === 7 * 3600e3 && heureParis(m.debut) === 7, 'fenetreEssai : nuit depuis 0 h, journée depuis 7 h (heure de Paris)'); }
  vrai(ficheEssai({ gravite: 'genant', titre: 'La page des tâches clignote' }) && !ficheEssai({ gravite: 'bloquant', titre: 'La page des tâches clignote' }) && !ficheEssai({ gravite: 'idee', titre: 'x' }), 'seulement les fiches « gênant »');
  vrai(!ficheEssai({ gravite: 'genant', titre: 'Refus du garde sur git status' }) && !ficheEssai({ gravite: 'genant', titre: 'x', constat: 'à corriger dans config/regles.yaml' })
    && !ficheEssai({ gravite: 'genant', titre: 'x', cause: 'server/garde.mjs' }), 'cause noyau (refus du garde, regles.yaml, garde.mjs) : écartée');
  // 08/12 (fiche 9f4ef1d4410f) : exclusion par chemin du noyau, plus par mots ; le code du PC hors noyau passe.
  vrai(ficheEssai({ gravite: 'genant', titre: 'L’appli Electron du PC ne se lance pas' }) && ficheEssai({ gravite: 'genant', titre: 'x', cause: 'PC' }) && ficheEssai({ gravite: 'genant', titre: 'executer_sur_pc coupe la sortie' }), 'PC, Electron, executer_sur_pc hors noyau : plus écartés');
  vrai(ficheEssai({ gravite: 'genant', titre: 'Il regarde mal les dates' }), '« regarde » ne compte pas comme « garde »');
  vrai(heureParis(Date.parse('2026-12-02T02:00:00Z')) === 3 && heureParis(Date.parse('2026-07-01T12:00:00Z')) === 14, 'heure de Paris lue même quand l’ICU écrit « 03 h » (avant : la nuit n’était jamais reconnue)');
  vrai(/essai:\s*\n\s*actif: true\s*\n\s*par_nuit: 8\b[^\n]*\n\s*par_jour: 2\s*\n\s*simultanes: 1/.test(readFileSync(join(ROOT, 'config', 'jacquard.yaml'), 'utf8')), 'jacquard.yaml › evolution.essai : actif, 8 par nuit (enchaînés, 06/12), 2 par journée, 1 à la fois');

  const db = openDb(join(dir, 'j.db'));
  if (!db.getProject('jacquard-next')) db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution' });
  const fiches = [
    { id: 'aaaaaaaaaaa1', gravite: 'bloquant', titre: 'Tout plante', statut: 'nouveau', occurrences: 9 },
    { id: 'aaaaaaaaaaa2', gravite: 'genant', titre: 'Le garde refuse git log', statut: 'nouveau', occurrences: 5 },
    { id: 'aaaaaaaaaaa3', gravite: 'genant', titre: 'La liste des tâches se trie mal', statut: 'nouveau', occurrences: 2 },
    { id: 'aaaaaaaaaaa4', gravite: 'genant', titre: 'Le panneau Fils déborde', statut: 'nouveau', occurrences: 1 },
    { id: 'aaaaaaaaaaa5', gravite: 'genant', titre: 'La date du résumé est fausse', statut: 'nouveau', occurrences: 1 },
  ];
  const suivis = [];
  const autoAm = { fiches: () => fiches, suivreFiche: (id, o) => { suivis.push([id, o.statut]); const f = fiches.find(x => x.id === id); if (f) f.statut = o.statut; return { ok: true }; } };
  const runner = { emit: () => {}, runTask: () => Promise.resolve(), running: new Map() };
  let maintenant = parisA(14);
  const P = createPiloteEvolution({ db, runner, autoAm, root: dir, chantiers: { assurer: () => null }, reglages: () => ({ essai: { actif: true } }), maintenant: () => maintenant, executer: () => ({ code: 0, sortie: '' }) });
  const finir = () => db.raw.prepare(`UPDATE evolution_lots SET etat = 'echec' WHERE etat = 'travail'`).run();
  maintenant = parisA(3);
  const nuit = P.passage({ origine: 'test' });
  vrai(nuit.lances?.length === 1 && nuit.lances[0].fiche === 'aaaaaaaaaaa3', 'la nuit : un chantier, la fiche « gênant » hors garde la plus fréquente', JSON.stringify(nuit));
  finir(); maintenant += 1800e3;
  const nuit3 = P.passage({ origine: 'test' });
  vrai(nuit3.rien && /plafond de 1 chantier\(s\) cette nuit/.test(nuit3.info), 'puis plafond de la nuit (1) atteint', JSON.stringify(nuit3));
  maintenant = parisA(9);
  const jour = P.passage({ origine: 'test' });
  vrai(jour.lances?.length === 1 && jour.lances[0].fiche === 'aaaaaaaaaaa4', 'la journée a son propre plafond : un chantier à 9 h malgré celui de la nuit', JSON.stringify(jour));
  maintenant += 1800e3;
  const jourB = P.passage({ origine: 'test' });
  vrai(jourB.rien && /1 chantier\(s\) déjà en cours/.test(jourB.info), 'un à la fois (9 h 30 : celui de 9 h tourne encore)', JSON.stringify(jourB));
  finir(); maintenant = parisA(15);
  const jour2 = P.passage({ origine: 'test' });
  vrai(jour2.lances?.length === 1, 'deuxième chantier de la journée (15 h)', JSON.stringify(jour2));
  finir(); maintenant = parisA(20);
  const jour3 = P.passage({ origine: 'test' });
  vrai(jour3.rien && /plafond de 2 chantier\(s\) cette journée/.test(jour3.info), 'troisième de la journée : plafond de 2 atteint', JSON.stringify(jour3));

  // ------------------------------------------------------------------ E3
  console.log('E3 — tests affaiblis');
  const diffMod = (f, moins, plus) => `diff --git a/${f} b/${f}\nindex 1..2 100644\n--- a/${f}\n+++ b/${f}\n@@ -1,3 +1,3 @@\n${moins.map(l => `-${l}`).join('\n')}\n${plus.map(l => `+${l}`).join('\n')}\n`;
  vrai(!affaiblitTests({ supprimes: ['scripts/test-carnet.mjs', 'server/x.mjs'] }).ok && /supprime un test existant \(scripts\/test-carnet\.mjs\)/.test(affaiblitTests({ supprimes: ['scripts/test-carnet.mjs'] }).raison), 'test existant supprimé : refus, raison claire');
  const r1 = affaiblitTests({ diff: diffMod('scripts/test-a.mjs', ["vrai(x === 1, 'un');", "vrai(y === 2, 'deux');"], ["vrai(x === 1, 'un');"]) });
  vrai(!r1.ok && /retire des assertions.*test-a\.mjs : −2 \+1/.test(r1.raison), 'assertions retirées sans en ajouter autant : refus', JSON.stringify(r1));
  vrai(affaiblitTests({ diff: diffMod('scripts/test-a.mjs', ["vrai(x === 1, 'un');"], ["vrai(x === 1 && z, 'un (renforcé)');", "check('nouveau', true);"]) }).ok, 'assertion réécrite ou ajoutée : accepté');
  const r3 = affaiblitTests({ diff: diffMod('config/tests-connus.yaml', [], ['  - scripts/test-carnet.mjs   # rouge']) });
  vrai(!r3.ok && /tests-connus\.yaml/.test(r3.raison), 'ligne ajoutée dans config/tests-connus.yaml : refus', JSON.stringify(r3));
  vrai(affaiblitTests({ diff: diffMod('config/tests-connus.yaml', ['  - scripts/test-vieux.mjs'], []) }).ok, 'ligne retirée de tests-connus.yaml (test réparé) : accepté');
  vrai(affaiblitTests({ diff: `diff --git a/scripts/test-neuf.mjs b/scripts/test-neuf.mjs\nnew file mode 100644\n--- /dev/null\n+++ b/scripts/test-neuf.mjs\n+vrai(1, 'a');\n` }).ok && affaiblitTests({ diff: diffMod('server/x.mjs', ['ok(1)'], []) }).ok, 'nouveau test, ou code hors tests : non concerné');
  const src = readFileSync(join(ROOT, 'server', 'pilote-evolution.mjs'), 'utf8');
  vrai(/affaiblitTests\(\{ diff: tryGit/.test(src) && /tests affaiblis : \$\{a\.raison\}/.test(src), 'branché dans la vérification du lot (raison dans la fiche)');

  // ------------------------------------------------------------------ E1
  console.log('E1 — vérification sous lourd.sh');
  const faux = join(dir, 'faux'); mkdirSync(join(faux, 'scripts'), { recursive: true });
  const trace = join(dir, 'trace.txt');
  writeFileSync(join(faux, 'scripts', 'lourd.sh'), `#!/bin/sh\necho "$@" >> '${trace.replace(/\\/g, '/')}'\nwhile [ "$1" != "--" ]; do shift; done; shift\necho "lourd.sh : lancement de « test »" >&2\nexec "$@"\n`);
  const occupe = join(dir, 'occupe'); mkdirSync(join(occupe, 'scripts'), { recursive: true });
  writeFileSync(join(occupe, 'scripts', 'lourd.sh'), `#!/bin/sh\necho "lourd.sh : ABANDON de « x » : le NAS est encore occupé" >&2\nexit 75\n`);
  if (process.platform === 'win32') { console.log('     (Windows : essais lourd.sh sautés, repli direct seulement)'); }
  else {
    const PL = createPiloteEvolution({ db, runner, autoAm, root: faux, reglages: () => ({ attente_lourd_s: 30 }) });
    const r = await PL.lancerProc(process.execPath, ['-e', 'console.log(6*7)'], { cwd: dir, delai_s: 20, nom: 'Pilote Évolution lot 1 : scripts/test-x.mjs' });
    const t = existsSync(trace) ? readFileSync(trace, 'utf8') : '';
    vrai(r.code === 0 && /42/.test(r.sortie) && r.lourd && /--nom Pilote Évolution lot 1 : scripts\/test-x\.mjs -- .*node/.test(t), 'test du Pilote lancé par lourd.sh (verrou commun), sortie rendue', `${JSON.stringify(r)} | ${t}`);
    const PO = createPiloteEvolution({ db, runner, autoAm, root: occupe, reglages: () => ({ attente_lourd_s: 30 }) });
    const ro = await PO.lancerProc(process.execPath, ['-e', 'console.log(1)'], { cwd: dir, delai_s: 20 });
    vrai(ro.occupe === true && ro.code === 75, 'verrou pas obtenu (abandon) : « NAS occupé », pas un test rouge', JSON.stringify(ro));
    const PW = createPiloteEvolution({ db, runner, autoAm, root: faux, plateforme: 'win32' });
    const avant = readFileSync(trace, 'utf8');
    const rw = await PW.lancerProc(process.execPath, ['-e', 'console.log(5)'], { cwd: dir, delai_s: 20 });
    vrai(rw.code === 0 && !rw.lourd && readFileSync(trace, 'utf8') === avant, 'Windows : lancement direct (repli)');
    // Essai de démarrage sous lourd.sh : un faux serveur qui répond à /api/sante.
    const app = join(dir, 'app'); mkdirSync(join(app, 'server'), { recursive: true });
    writeFileSync(join(app, 'server', 'index.mjs'), `import http from 'node:http'; http.createServer((q, r) => { r.end(JSON.stringify({ ok: true })); }).listen(Number(process.env.JACQUARD_PORT), '127.0.0.1');\n`);
    const base = join(dir, 'base.db'); openDb(base);
    const PE = createPiloteEvolution({ db, runner, autoAm, root: faux, dbPath: base, reglages: () => ({ port_essai: 7000 + Math.floor(Math.random() * 800), attente_lourd_s: 30 }) });
    const e = await PE.essaiCopie(app);
    vrai(e.ok && e.lourd && /essai de démarrage -- .*index\.mjs/.test(readFileSync(trace, 'utf8')), 'essai de démarrage sous lourd.sh (copie de la base), santé ok', JSON.stringify(e));
    const PEo = createPiloteEvolution({ db, runner, autoAm, root: occupe, dbPath: base, reglages: () => ({ port_essai: 7000 + Math.floor(Math.random() * 800), attente_lourd_s: 30 }) });
    const eo = await PEo.essaiCopie(app);
    vrai(!eo.ok && eo.occupe, 'essai : NAS occupé → reporté, pas un échec', JSON.stringify(eo));
  }
  vrai(/reporter\(l, `NAS occupé/.test(src) && /if \(e\.occupe\) return reporter\(l, e\.erreur\)/.test(src), 'NAS occupé pendant la vérification : lot reporté (repasse « travail », rien compté contre la fiche)');

  // ------------------------------------------------------------------ E4
  console.log('E4 — santé profonde');
  let t0 = 1_000_000, tours = 0, mcpAppels = 0;
  const S = createSanteProfonde({ controles: { base: () => true, config: () => ({ ok: true, detail: 'lus' }), file: () => ({ ok: true, detail: '0 tour' }), pilote: () => ({ ok: true }), chien: () => true },
    mcp: async () => { mcpAppels++; return { ok: true, detail: '12 outil(s) listé(s)' }; }, miniTour: async () => { tours++; return 'ok'; }, maintenant: () => t0, cacheMs: 0 });
  const s1 = await S.verifier();
  vrai(s1.ok && ['base', 'config', 'file', 'pilote', 'chien', 'mcp', 'mini_tour'].every(k => s1.controles[k]?.ok), 'tout va bien : ok, chaque contrôle détaillé', JSON.stringify(s1));
  t0 += 5 * 60e3; const s2 = await S.verifier();
  vrai(tours === 1 && s2.controles.mini_tour.en_cache && mcpAppels === 2, 'mini-tour au plus une fois par 10 min (résultat en cache), le reste revérifié', `${tours} ${JSON.stringify(s2.controles.mini_tour)}`);
  t0 += 6 * 60e3; await S.verifier();
  vrai(tours === 2, 'après 10 min : nouveau mini-tour');
  { let t1 = 5_000_000, n = 0; const F = createSanteProfonde({ controles: {}, mcp: async () => ({ ok: true }), miniTour: async () => { if (++n === 1) throw new Error('spawn claude ENOENT'); return 'ok'; }, maintenant: () => t1, cacheMs: 0 });
    const a = await F.verifier(); t1 += 30e3; const b = await F.verifier(); t1 += 40e3; const c = await F.verifier();
    vrai(!a.ok && !b.ok && b.controles.mini_tour.en_cache && c.ok && n === 2, 'mini-tour raté (machinerie) : gardé une minute seulement, puis refait (pas 10 min de « ko » après un redémarrage)', `${n} ${JSON.stringify(c.controles.mini_tour)}`); }
  const K = createSanteProfonde({ controles: { base: () => { throw new Error('base verrouillée'); }, file: () => ({ ok: false, detail: '2 tour(s) bloqué(s)' }) }, mcp: async () => ({ ok: true, detail: 'x' }), miniTour: async () => 'je ne sais pas', cacheMs: 0 });
  const k = await K.verifier();
  vrai(!k.ok && k.etat === 'ko' && !k.controles.base.ok && /verrouillée/.test(k.controles.base.detail) && !k.controles.file.ok, 'contrôle en échec ou exception (base, file) : ko avec le détail', JSON.stringify(k));
  // Mini-tour : fournisseur indisponible (quota, limite, panne, lenteur, réponse inattendue) = dégradé, pas ko ; machinerie = ko.
  for (const [cas, err] of [['quota épuisé', 'aucun petit modèle disponible (claude : quota épuisé, reprise à 18:00)'], ['limite passagère', 'Claude AI usage limit reached|1764633600'], ['surcharge 529', 'API Error: 529 overloaded_error'], ['panne réseau', 'fetch failed ECONNRESET'], ['réponse inattendue', null]]) {
    const D = createSanteProfonde({ controles: { base: () => true }, mcp: async () => ({ ok: true }), miniTour: async () => { if (err) throw new Error(err); return 'je ne sais pas'; }, cacheMs: 0 });
    const d = await D.verifier();
    vrai(d.ok && d.etat === 'degrade' && d.controles.mini_tour.etat === 'degrade' && d.controles.mini_tour.raison.length > 10, `mini-tour, ${cas} : ok, état « dégradé » avec la raison (maj.sh ne revient pas en arrière)`, JSON.stringify(d));
  }
  for (const [cas, err] of [['CLI introuvable', 'spawn claude ENOENT'], ['CLI qui plante au lancement', 'Error [ERR_MODULE_NOT_FOUND]: Cannot find module /app/server/providers/claude.mjs'], ['fournisseur absent de la config', 'aucun petit modèle disponible (claude : fournisseur introuvable)']]) {
    const D = createSanteProfonde({ controles: {}, mcp: async () => ({ ok: true }), miniTour: async () => { throw new Error(err); }, cacheMs: 0 });
    const d = await D.verifier();
    vrai(!d.ok && d.etat === 'ko' && !d.controles.mini_tour.ok, `mini-tour, ${cas} : ko (machinerie de Jacquard)`, JSON.stringify(d.controles.mini_tour));
  }
  vrai(causeEchecTour("bwrap: Can't mount proc on /newroot/proc: Operation not permitted") === 'isolement', 'Refus de montage proc classé à part (isolement), jugé par la sonde native de maj.sh');
  { const s = createSanteProfonde({ controles: {}, mcp: async () => ({ ok: true, detail: 'ok' }), miniTour: async () => { throw new Error("aucun petit modèle disponible (codex : bwrap: Can't mount proc on /newroot/proc: Operation not permitted)"); } });
    const d = await s.verifier();
    vrai(d.ok && d.etat === 'degrade' && /commandes natives Codex/.test(d.controles.mini_tour.raison), 'mini-tour, isolement Codex : dégradé, pas de retour arrière par la santé', JSON.stringify(d.controles.mini_tour)); }
  vrai(causeEchecTour('spawn claude ENOENT') === 'machinerie' && causeEchecTour('rate limit exceeded') === 'fournisseur' && causeEchecTour('erreur inconnue xyz') === 'fournisseur', 'causeEchecTour : machinerie seulement si Jacquard est en cause ; inconnu = fournisseur');
  { const M = createSanteProfonde({ controles: {}, mcp: async () => ({ ok: false, detail: 'pas de réponse à tools/list en 20 s' }), miniTour: async () => { throw new Error('quota'); }, cacheMs: 0 });
    const d = await M.verifier(); vrai(!d.ok && d.etat === 'ko', 'serveur MCP muet : ko même si le mini-tour n’est que dégradé', JSON.stringify(d)); }
  { const T = createSanteProfonde({ controles: {}, mcp: async () => ({ ok: true }), miniTour: async () => 'ok' }); const d = await T.verifier(); vrai(d.ok && d.etat === 'ok', 'tout va bien : état « ok »'); }
  const L = createSanteProfonde({ controles: {}, mcp: async () => ({ ok: true }), miniTour: () => new Promise(() => {}), delaiTourMs: 200, cacheMs: 0 });
  const l = await L.verifier();
  vrai(l.ok && l.etat === 'degrade' && /pas de réponse/.test(l.controles.mini_tour.detail), 'mini-tour qui ne répond pas (fournisseur lent) : dégradé après le délai, pas ko', JSON.stringify(l.controles.mini_tour));
  let simul = 0; const C = createSanteProfonde({ controles: {}, mcp: async () => ({ ok: true }), miniTour: async () => { simul++; await new Promise(r => setTimeout(r, 50)); return 'ok'; } });
  await Promise.all([C.verifier(), C.verifier(), C.verifier()]);
  vrai(simul === 1, 'appels simultanés : un seul mini-tour');
  const m = await verifierMcp({ mcp: join(ROOT, 'server', 'mcp.mjs'), env: { JACQUARD_URL: 'http://127.0.0.1:9', JACQUARD_TOKEN: 'x', JACQUARD_PROJECT: 'jacquard', JACQUARD_THREAD: '' } });
  vrai(m.ok && m.outils > 0, 'vrai serveur MCP de Jacquard : démarre et liste ses outils', JSON.stringify(m));
  const mko = await verifierMcp({ mcp: join(dir, 'absent.mjs'), delaiMs: 5000 });
  vrai(!mko.ok, 'serveur MCP absent : ko', JSON.stringify(mko));
  const idx = readFileSync(join(ROOT, 'server', 'index.mjs'), 'utf8');
  vrai(/p === '\/api\/sante\/profonde'/.test(idx) && idx.indexOf("p === '/api/sante/profonde'") < idx.indexOf('securite.garde(req, res, url)') && /if \(p === '\/api\/sante' && req\.method === 'GET'\) return json\(res, sante\(\)\.ok \? 200 : 503, sante\(\)\);/.test(idx), 'route /api/sante/profonde sans connexion (comme /api/sante, inchangée)');
} catch (e) { ko++; console.log('ÉCHEC (exception)', e.stack); }
finally { setTimeout(() => { try { rmSync(dir, { recursive: true, force: true }); } catch {} }, 100); }
console.log(`\n${ok} ok, ${ko} échec(s)`);
setTimeout(() => process.exit(ko ? 1 : 0), 300);
