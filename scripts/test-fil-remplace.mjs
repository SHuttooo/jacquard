// Test ciblé (03/12/2026, noté par Évolution, fiche 2f572e1ff147) : session Antigravity corrompue (400) jamais oubliée,
// et ancien fil repris au redémarrage alors qu'un fil de remplacement existait déjà pour la même fiche (doublon
// ebf4993a / c0dbd852, double dépense Gemini). Sans réseau ni modèle.
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { fichesDe, memeDemande, remplacantDe } from '../server/remplacement-fil.mjs';
import { classerErreur, decider } from '../server/fiabilite.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let ok = 0, ko = 0;
const t = (nom, v, info = '') => { if (v) { ok++; console.log('  ok  ', nom); } else { ko++; console.log('  ÉCHEC', nom, String(info).slice(0, 400)); } };
const lire = f => readFileSync(join(ROOT, f), 'utf8');

console.log('1. Session Antigravity corrompue (400)');
const ERR = '/usr/local/bin/agy a quitté avec le code 3 : warning: --mode auto is not available for this account; continuing in the default mode.\nerror: INVALID_ARGUMENT (code 400): Request contains an invalid argument.\nAGY_ERROR: {"short_error":"INVALID_ARGUMENT (code 400): Request contains an invalid argument.","status":"INVALID_ARGUMENT","error_code":400,"code_kind":"http","retryable":false}';
t('l’erreur réelle du 03/12 (19 h 31) est une session inutilisable, plus « arguments du CLI »', classerErreur(ERR) === 'session_introuvable', classerErreur(ERR));
t('… nouvel essai décidé (le runner oublie la session avant de réessayer)', decider({ erreur: ERR, essai: 1, max: 3, sortie: '', tools: [] }).reessayer === true);
t('une vraie option inconnue reste « arguments du CLI »', classerErreur('error: unknown option --foo') === 'cli_args');
const r = lire('server/runner.mjs');
t('runner : session oubliée même SANS nouvel essai (sinon elle resservait au tour suivant)',
  /if \(!d\.reessayer && classerErreur\(e\.message\) === 'session_introuvable' && db\.getProviderSession\(thread\.id, cleS\)\) \{\s*db\.clearProviderSession\(thread\.id, cleS\);/.test(r));

console.log('2. Même demande');
const brief = (role, fiches) => `# Ton rôle : ${role}\nTu es le ${role.toUpperCase()}.\n\n## But\nCorriger les fiches ${fiches.join(' et ')} : la relance en boucle d'un fil dont le plan est encore en cours.`;
t('fiches lues (12 caractères hexadécimaux)', JSON.stringify(fichesDe(brief('Débogueur', ['37ddcdc1ae42', '2ec55b7e1f29']))) === JSON.stringify(['2ec55b7e1f29', '37ddcdc1ae42']));
t('un mot de 12 lettres a-f sans chiffre n’est pas une fiche', fichesDe('effaceeffacé deadbeefcafe').length === 0);
t('même rôle, même fiche → même demande', memeDemande(brief('Débogueur', ['37ddcdc1ae42']), brief('Débogueur', ['37ddcdc1ae42', '2ec55b7e1f29'])));
t('rôles différents (codeur / relecteur) sur la même fiche → demandes distinctes', !memeDemande(brief('Codeur', ['37ddcdc1ae42']), brief('Relecteur', ['37ddcdc1ae42'])));
t('fiches différentes → demandes distinctes', !memeDemande(brief('Codeur', ['37ddcdc1ae42']), brief('Codeur', ['888770a4beef'])));
t('sans fiche : même long brief → même demande ; brief court → jamais', memeDemande('x'.repeat(100), 'x'.repeat(100)) && !memeDemande('continue', 'continue'));

console.log('3. Fil remplaçant dans la base');
const tmp = mkdtempSync(join(tmpdir(), 'fil-remplace-'));
let db;
try {
  db = openDb(join(tmp, 'j.db'));
  const PJ = db.raw.prepare('SELECT id FROM projects ORDER BY id LIMIT 1').get()?.id || 'jacquard';
  const fil = (titre, parent, quand, texte, author = 'projet:jacquard-next') => {
    const th = db.createThread({ project_id: PJ, title: titre });
    db.raw.prepare(`UPDATE threads SET parent_thread_id = ?, created_at = ? WHERE id = ?`).run(parent, quand, th.id);
    db.addMessage({ thread_id: th.id, role: 'user', author, content: texte });
    return db.getThread(th.id);
  };
  const coord = db.createThread({ project_id: PJ, title: 'Pilote · Jacquard — version suivante' });
  const ancien = fil('Débogueur boucle plan', coord.id, '2026-12-03T19:14:08.000Z', brief('Débogueur', ['37ddcdc1ae42', '2ec55b7e1f29']));
  const relecteur = fil('Relecteur boucle plan', coord.id, '2026-12-03T19:20:00.000Z', brief('Relecteur', ['37ddcdc1ae42']));
  t('un frère d’un autre rôle ne remplace pas', remplacantDe(db.raw, ancien) === null);
  const nouveau = fil('Débogueur boucle plan (relance)', coord.id, '2026-12-03T19:33:22.000Z', brief('Débogueur', ['37ddcdc1ae42', '2ec55b7e1f29']));
  const rp = remplacantDe(db.raw, ancien);
  t('l’ancien fil (ebf4993a) est remplacé par le nouveau (c0dbd852)', rp?.id === nouveau.id, JSON.stringify(rp));
  t('le remplaçant lui-même n’est pas remplacé', remplacantDe(db.raw, nouveau) === null);
  t('le relecteur n’est pas remplacé', remplacantDe(db.raw, relecteur) === null);
  db.raw.prepare(`UPDATE threads SET archive = 1 WHERE id = ?`).run(nouveau.id);
  t('remplaçant archivé → l’ancien peut reprendre', remplacantDe(db.raw, ancien) === null);
  db.raw.prepare(`UPDATE threads SET archive = 0 WHERE id = ?`).run(nouveau.id);
  const autreParent = db.createThread({ project_id: PJ, title: 'Autre coordinateur' });
  const ailleurs = fil('Même brief ailleurs', autreParent.id, '2026-12-03T20:00:00.000Z', brief('Débogueur', ['37ddcdc1ae42']));
  t('même demande sous un autre parent : pas un remplaçant', remplacantDe(db.raw, ancien)?.id === nouveau.id && remplacantDe(db.raw, ailleurs) === null);
  const deUtilisateur = db.createThread({ project_id: PJ, title: 'Fil de l’utilisateur' });
  db.addMessage({ thread_id: deUtilisateur.id, role: 'user', author: 'proprio', content: brief('Débogueur', ['37ddcdc1ae42']) });
  t('un fil sans parent (fil de l’utilisateur) n’est jamais « remplacé »', remplacantDe(db.raw, db.getThread(deUtilisateur.id)) === null);
} finally { try { db?.close?.(); } catch {} try { rmSync(tmp, { recursive: true, force: true }); } catch {} }

console.log('4. Branchements');
t('reprise au redémarrage : un fil remplacé n’est pas repris (noté au journal)', /rp = remplacantDe\(db\.raw, thread\)/.test(r) && /non repris : ce fil est remplacé par/.test(r)
  && r.indexOf('remplacantDe(db.raw, thread)') < r.indexOf('reprise_de: t.id, repriseCause: cause')
  && r.includes("if (repriseCause) fia.tours.marquer(reprise_de, 'repris', repriseCause)"));
t('chien de garde : un fil remplacé n’est jamais relancé', /rp = remplacantDe\(db\.raw, t\); \} catch \{\} if \(rp\) return \{ raison: `remplacé par/.test(lire('server/chien-de-garde.mjs')));

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
