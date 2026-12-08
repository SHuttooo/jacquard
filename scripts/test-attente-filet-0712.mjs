// Points 24 et 25 d'Astrolab (07/12).
// 24) Q258 : pause du filet sur le fil db2660f3 (« Relire les patchs du lot 75 », 22:36:58) ; 13 s plus tard le Pilote
//     lançait « Finir la relecture des patchs lot 75 » (brief qui cite db2660f3). La carte attendait l’utilisateur quand même.
//     → une carte se ferme seule si son fil a été remplacé ou sa tâche reprise ailleurs ; une pause déjà relancée ne fait
//       pas de carte ; jamais pour une carte de phrase (noyau) ou d'accord pour une action extérieure.
// 25) Le filet garde la liste complète des erreurs qui l'ont déclenché (outil, message court, heure) : sur 10 erreurs du
//     fil db2660f3, une seule était retrouvable. plan_du_fil raccourcit un titre de plus de 60 caractères (« … »).
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createAttente } from '../server/attente.mjs';
import { carteProtegee, filRemplacant, tacheReprise, raisonSansObjet } from '../server/attente-remplacee.mjs';
import { creerFilet, lignesErreurs, ERREURS_MAX } from '../server/filet.mjs';
import { raccourcirTitre, titrerFil, titreValide } from '../server/cycle-fil.mjs';

let ok = 0, ko = 0;
const vrai = (v, nom, detail = '') => { if (v) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom}${detail ? ' — ' + String(detail).slice(0, 400) : ''}`); } };
const J = x => JSON.stringify(x);
const dir = mkdtempSync(join(tmpdir(), 'attente-filet-0712-'));
const src = p => readFileSync(new URL(p, import.meta.url), 'utf8');

try {
  console.log('24. Cartes sans objet');
  const db = openDb(join(dir, 'j.db'));
  const R = db.raw;
  R.exec(`CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, thread_id TEXT, task_id INTEGER, agent TEXT, texte TEXT NOT NULL, detail TEXT, niveau TEXT NOT NULL DEFAULT 'info', at TEXT NOT NULL)`);
  R.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
    priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte',
    cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
  for (const c of ['vivante INTEGER NOT NULL DEFAULT 1', 'par_appareil TEXT']) { try { R.exec(`ALTER TABLE demandes ADD COLUMN ${c}`); } catch {} }
  db.createProject({ id: 'astrolab', name: 'Astrolab' });
  const iso = ms => new Date(ms).toISOString();
  const T0 = Date.now() - 10 * 60e3;
  const pilote = db.createThread({ project_id: 'astrolab', title: 'Pilote · Astrolab', kind: 'coordinateur' });
  const fil = db.createThread({ project_id: 'astrolab', title: 'Relire les patchs du lot 75', kind: 'fil', parent_thread_id: pilote.id });
  R.prepare(`UPDATE threads SET created_at = ? WHERE id = ?`).run(iso(T0), fil.id);
  db.addMessage({ thread_id: fil.id, role: 'user', author: 'jacquard', content: '# Ton rôle : Relecteur\nRelis les patchs A et B du lot 75.' });
  const autre = db.createThread({ project_id: 'astrolab', title: 'Veille GitHub UE5', kind: 'fil', parent_thread_id: pilote.id });
  db.addMessage({ thread_id: autre.id, role: 'user', author: 'jacquard', content: 'Fais la veille GitHub des skills UE5.' });
  const carte = (o = {}) => { const cree = o.cree_le || iso(T0 + 2 * 60e3); const id = Number(R.prepare(`INSERT INTO demandes(cle, type, owner, project_id, thread_id, priorite, titre, detail, cree_le, statut) VALUES (?, ?, 'proprio', 'astrolab', ?, 'haute', ?, ?, ?, 'ouverte')`)
    .run(o.cle || `c:${Math.random()}`, o.type || 'pause', o.thread_id ?? fil.id, o.titre || '⏸ Fil mis en pause par le filet de sécurité', JSON.stringify(o.detail || { thread_id: fil.id, raison: 'erreurs' }), cree).lastInsertRowid); return R.prepare('SELECT * FROM demandes WHERE id = ?').get(id); };
  const getT = id => db.getThread(id);
  const rattacher = (...ids) => { for (const id of ids) R.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(pilote.id, id); }; // createThread ne pose pas le parent
  rattacher(fil.id, autre.id);

  vrai(filRemplacant(R, getT(fil.id), iso(T0 + 2 * 60e3)) === null, 'aucun frère plus récent qui le cite : pas remplacé');
  vrai(raisonSansObjet(R, getT, carte()) === null, 'carte de pause seule : reste ouverte');
  // Le Pilote relance le travail dans un nouveau fil dont le brief cite db2660f3 (ici : les 8 premiers caractères).
  const nouv = db.createThread({ project_id: 'astrolab', title: 'Finir la relecture des patchs lot 75', kind: 'fil', parent_thread_id: pilote.id });
  R.prepare(`UPDATE threads SET created_at = ? WHERE id = ?`).run(iso(T0 + 2 * 60e3 + 13e3), nouv.id);
  rattacher(nouv.id);
  db.addMessage({ thread_id: nouv.id, role: 'user', author: 'jacquard', content: `# Ton rôle : Relecteur\nReprends la relecture du fil ${fil.id.slice(0, 8)} (mis en pause par le filet) : patchs A et B du lot 75.` });
  const rp = filRemplacant(R, getT(fil.id), iso(T0 + 2 * 60e3));
  vrai(rp?.id === nouv.id && rp.par === 'cite', 'frère plus récent dont le brief cite le fil : remplacé', J(rp));
  vrai(filRemplacant(R, getT(fil.id), iso(T0 + 30 * 60e3)) === null, 'frère lancé AVANT la carte (plus de 2 min) : ne la ferme pas');
  vrai(filRemplacant(R, getT(autre.id), iso(T0)) === null, 'un autre fil, non cité : pas remplacé');
  const s = raisonSansObjet(R, getT, carte());
  vrai(/remplacé par « Finir la relecture des patchs lot 75 »/.test(s?.raison || ''), 'carte de pause du fil remplacé : sans objet', J(s));
  // Jamais : phrase noyau, accord d'une action (permission, suppression, accord, envoi), accord différé.
  const protegees = [
    carte({ type: 'permission', cle: 'accord:abc', titre: 'Pousser sur GitHub', detail: { differee: 1, outil: 'natif:Bash' } }),
    carte({ type: 'suppression', cle: 'accord:def', titre: 'Supprimer le dossier', detail: { differee: 1 } }),
    carte({ type: 'envoi', cle: 'envoi:1', titre: 'Message à Paul' }),
    carte({ type: 'geste', cle: 'noyau:bac-liens', titre: 'Phrase à écrire : ok noyau bac liens', detail: { phrase: 'ok noyau bac liens' } }),
    carte({ type: 'question', cle: 'q:1', titre: 'Accord pour une action extérieure', detail: { exterieur: true } }),
  ];
  vrai(protegees.every(d => carteProtegee(d, JSON.parse(d.detail || '{}')) && raisonSansObjet(R, getT, d, JSON.parse(d.detail || '{}')) === null), 'carte de phrase noyau ou d’accord pour une action : jamais fermée seule', J(protegees.map(d => d.type)));
  // Tâche reprise ailleurs.
  const tk1 = db.createTask({ project_id: 'astrolab', thread_id: fil.id, titre: 'Relecture lot 75', consigne: 'x' });
  vrai(tacheReprise(R, tk1.id) === null, 'tâche seule, en cours : pas reprise');
  const tk2 = db.createTask({ project_id: 'astrolab', thread_id: nouv.id, titre: 'Relecture lot 75', consigne: 'x' });
  vrai(tacheReprise(R, tk1.id)?.id === tk2.id, 'même tâche relancée sur un autre fil : reprise ailleurs');
  const c2 = carte({ thread_id: autre.id, detail: { task_id: tk1.id } });
  vrai(/reprise ailleurs \(#\d+\)/.test(raisonSansObjet(R, getT, c2, { task_id: tk1.id })?.raison || ''), 'carte liée à cette tâche : sans objet');

  // perimer() réel : ferme la carte de pause (une ligne dans le fil), garde les cartes protégées.
  const emis = [], activites = [];
  const runner = { emit: e => emis.push(e), running: new Set(), enqueue() {}, logActivity: a => activites.push(a) };
  const A = createAttente({ db, runner, reglages: () => ({}) });
  const q = carte({ cle: `pause:${fil.id}:4704` });
  A.perimer();
  const qf = R.prepare('SELECT * FROM demandes WHERE id = ?').get(q.id);
  vrai(qf.statut === 'expiree' && /fermée seule : le fil a été remplacé par « Finir la relecture/.test(qf.reponse || ''), 'perimer : la carte de pause (Q258) est fermée seule, avec la raison', J(qf));
  const ligne = R.prepare(`SELECT content FROM messages WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(fil.id)?.content || '';
  vrai(/Demande fermée seule/.test(ligne) || activites.some(a => /fermée seule/.test(a.texte || '')) || emis.some(e => e.type === 'demande' && e.statut === 'expiree' && e.id === q.id), 'une ligne dans le fil (pas de carte), événement émis', ligne);
  vrai(protegees.every(d => R.prepare('SELECT statut FROM demandes WHERE id = ?').get(d.id).statut === 'ouverte'), 'perimer : les cartes protégées restent ouvertes');

  // Ouverture d'une carte de pause (index.mjs) : pas de carte si le travail est déjà relancé.
  const I = src('../server/index.mjs');
  vrai(/else if \(ev\.type === 'pause_filet'\) \{ const rp = /.test(I) && /filRemplacant\(db\.raw, t, new Date\(\)\.toISOString\(\)\)/.test(I) && /Pause du filet sans carte : le travail a déjà été relancé/.test(I), 'index : pause d’un fil déjà relancé → une ligne, pas de carte');
  vrai(/detail: \{ thread_id: ev\.thread_id, task_id: ev\.task_id \|\| null, raison: ev\.raison, \.\.\.\(ev\.erreurs \? \{ erreurs: ev\.erreurs \} : \{\}\) \}/.test(I), 'index : la carte de pause garde la liste des erreurs');

  console.log('25. Erreurs du filet et titre du plan');
  {
    let t = Date.parse('2026-12-07T22:35:00Z');
    const F = creerFilet({ maintenant: () => (t += 5000) });
    let pause = null, alerte = null, i = 0;
    const appel = (name, text, error) => { const id = `x${i++}`; F.outil({ id, name, input: { n: i } }); return F.resultat({ id, text, error }); };
    appel('lire_fichier', 'ok', false);
    for (let k = 0; k < 10; k++) {
      const r = appel(k % 2 ? 'lire_fichier' : 'commande', `Erreur ${k + 1} : fichier introuvable /mnt/nas/Projets/astrolab/donnees/lots/75/patchs/p${k}.md\n   at lire (x.mjs:1)`, true);
      if (r?.type === 'alerte' && r.raison === 'erreurs') alerte = r;
      if (r?.type === 'pause') pause = r;
    }
    vrai(alerte?.erreurs?.length === 6, 'alerte « erreurs » : les 6 erreurs y sont', J(alerte?.erreurs?.length));
    vrai(pause?.raison === 'erreurs' && pause.erreurs?.length === 10, 'pause : la liste COMPLÈTE des 10 erreurs', J(pause));
    const e0 = pause?.erreurs?.[0] || {};
    vrai(e0.outil === 'commande' && /^Erreur 1 : fichier introuvable/.test(e0.message) && !/\n/.test(e0.message) && /^2026-12-07T22:35:\d\d/.test(e0.heure), 'chaque erreur : outil, message court sur une ligne, heure', J(e0));
    const F2 = creerFilet();
    let j = 0; const ap2 = (text, error) => { const id = `y${j++}`; F2.outil({ id, name: 'commande', input: { j } }); return F2.resultat({ id, text, error }); };
    ap2('E1', true); ap2('E2', true); ap2('refus du garde : interdit', true); ap2('ok', false); ap2('E3', true);
    vrai(F2.erreurs().length === 1 && F2.erreurs()[0].message === 'E3', 'un appel réussi remet la liste à zéro ; un refus du garde n’y entre pas', J(F2.erreurs()));
    const F3 = creerFilet({ seuils: { erreurs_alerte: 1000, erreurs_pause: 1000 } });
    for (let k = 0; k < ERREURS_MAX + 20; k++) { F3.outil({ id: `z${k}`, name: 'c', input: { k } }); F3.resultat({ id: `z${k}`, text: `E${k}`, error: true }); }
    vrai(F3.erreurs().length === ERREURS_MAX && F3.erreurs().at(-1).message === `E${ERREURS_MAX + 19}`, `au plus ${ERREURS_MAX} gardées (les plus récentes)`);
    const L = lignesErreurs(pause?.erreurs || []);
    vrai(L.length === 10 && /^22:35:\d\d · commande — Erreur 1/.test(L[0]), 'lignes lisibles pour la carte : « hh:mm:ss · outil — message »', J(L.slice(0, 2)));
    const Rn = src('../server/runner.mjs');
    vrai(/erreursFilet = a\.erreurs \|\| null/.test(Rn) && /marquerPause\(thread, \{ task_id, raison: arret, detail: detailFilet, erreurs: erreursFilet \}\)/.test(Rn), 'runner : la liste suit jusqu’à la pause');
    vrai(/pause_filet: \{ raison, detail, task_id, \.\.\.\(liste \? \{ erreurs: liste \} : \{\}\) \}/.test(Rn) && /detail: \{ erreurs: liste \}/.test(Rn) && /Erreurs qui l'ont déclenchée/.test(Rn), 'runner : liste gardée dans l’événement du fil, le journal et le texte de la carte');

    const long = 'Relire et vérifier l’applicabilité conjointe des patchs A et B du lot 75 pour Astrolab';
    const r = raccourcirTitre(long);
    vrai(r.length <= 60 && r.endsWith('…') && titreValide(r), 'titre de plus de 60 caractères : raccourci avec « … », valide', `${r.length} ${r}`);
    vrai(raccourcirTitre('Corriger la page Réglages') === 'Corriger la page Réglages', 'titre court : inchangé');
    const m60 = 'Réécrire intégralement les sauvegardes automatiques du salon';
    vrai(m60.length <= 60 ? raccourcirTitre(m60) === m60 : true, 'titre de 60 caractères ou moins : inchangé');
    const th = db.createThread({ project_id: 'astrolab', title: 'Fil', kind: 'fil' });
    const res = titrerFil({ db, runner: { emit: () => {} } }, th.id, 'Préparer le patch du lot 75 pour les touches, le HUD et les textes du salon');
    vrai(res.ok && res.raccourci && db.getThread(th.id).title === res.titre && res.titre.endsWith('…') && /raccourci/.test(res.info), 'plan_du_fil (titre) : accepté et raccourci au lieu d’être refusé', J(res));
    vrai(titrerFil({ db, runner: { emit: () => {} } }, th.id, 'Hop').error, 'un titre d’un seul mot reste refusé');
    // 08/12 : le Pilote Astrolab voyait « plan_du_fil échoue » à chaque titre donné ; un Pilote garde son nom sans erreur.
    const pi = db.createThread({ project_id: 'astrolab', title: 'Pilote Astrolab', kind: 'coordinateur' });
    const rp = titrerFil({ db, runner: { emit: () => {} } }, pi.id, 'Appliquer le lot 75 du jeu');
    vrai(rp.ok && rp.inchange && db.getThread(pi.id).title === 'Pilote Astrolab' && /gardent leur nom/.test(rp.info), 'Pilote : titre donné = ok, nom inchangé, sans erreur', J(rp));
    const Ra = (await import('node:fs')).readFileSync(new URL('../server/routes-agents.mjs', import.meta.url), 'utf8');
    vrai(/case 'plan_du_fil'.*infoTitre = rt\.ok \?.*plan appliqué, titre refusé.*runner\.planFil\.agir\(th, b\)/.test(Ra), 'plan_du_fil : étapes appliquées même si le titre est refusé ou ignoré');
  }
} catch (e) { ko++; console.log('  ÉCHEC exception', e?.stack || e); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
