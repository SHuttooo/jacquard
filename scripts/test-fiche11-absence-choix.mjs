// Fiche 11 (07/12) :
//  1. Choix réversible avec option recommandée → pris directement sans carte question ni notification, trace dans le fil.
//  2. Mode absent (réglage API + phrase dans la conversation) :
//     - aucune carte question/choix réversible envoyée ni notifiée ;
//     - seules les actions exigeant un accord écrit (envoi, suppression, argent, noyau, mise en service) sont mises de côté sans notif ;
//     - au retour (manuel, phrase de retour ou échéance atteinte), les actions mises de côté sont présentées.
// Usage : node --no-warnings scripts/test-fiche11-absence-choix.mjs
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { openDb } from '../server/db.mjs';
import { choixReversibleDirect } from '../server/decision.mjs';
import { creerAbsence, detecterAbsencePhrase, detecterRetourPhrase, actionExigeAccordEcrit } from '../server/absence.mjs';
import { createAttente } from '../server/attente.mjs';
import { createAccords } from '../server/accords.mjs';
import { routesAgents } from '../server/routes-agents.mjs';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (nom, cond, info = '') => {
  if (cond) { ok++; console.log('OK  ', nom); }
  else { ko++; console.log('ÉCHEC', nom, info ? `— ${String(info).slice(0, 400)}` : ''); }
};

const tmp = mkdtempSync(join(tmpdir(), 'jacquard-f11-'));
let srv = null, dbInt = null;

try {
  // ---------------- 1. Fonctions pures ----------------
  {
    const q232 = {
      question: 'Laquelle garder entre la v3 (50 diapos) et la v4 (33 diapos) ?',
      options: [{ titre: 'Comparer puis garder la meilleure' }, { titre: 'Garder les deux' }],
      recommande: 1,
    };
    const d1 = choixReversibleDirect(q232);
    check('Choix réversible recommandé (cas Q232) → pris directement sans carte', d1.direct === true && d1.option === 1 && d1.titre === 'Comparer puis garder la meilleure', JSON.stringify(d1));

    const d2 = choixReversibleDirect({ ...q232, attendre: true });
    check('Choix réversible avec attendre: true → pris directement quand même', d2.direct === true && d2.bloc?.refuse_attente === true, JSON.stringify(d2));

    const dIrr = choixReversibleDirect({
      question: 'Envoyer le mail de candidature à l’entreprise ?',
      options: [{ titre: 'Envoyer maintenant' }, { titre: 'Attendre' }],
      recommande: 1,
      attendre: true,
    });
    check('Choix irrémédiable (envoi) → PAS pris sans carte', dIrr.direct === false && dIrr.raison === 'irremediable', JSON.stringify(dIrr));

    const dSansReco = choixReversibleDirect({ question: 'A ou B ?', options: [{ titre: 'A' }, { titre: 'B' }] });
    check('Choix sans option recommandée → PAS pris sans carte', dSansReco.direct === false && dSansReco.raison === 'sans_recommandation', JSON.stringify(dSansReco));

    // Détection de phrases d'absence et de retour
    const ref = new Date('2026-12-07T14:00:00.000Z'); // 15h00 Paris (CET)
    const a1 = detecterAbsencePhrase("Je suis absent jusqu'à 18h", ref);
    check('Phrase « je suis absent jusqu’à 18h » détectée avec heure Paris', !!a1 && a1.jusqu === '2026-12-07T17:00:00.000Z', JSON.stringify(a1));
    const a2 = detecterAbsencePhrase('Bonne nuit, je dors', ref);
    check('Phrase « je dors » détectée (jusqu’à demain 8h Paris)', !!a2 && a2.jusqu === '2026-12-08T07:00:00.000Z', JSON.stringify(a2));
    const a3 = detecterAbsencePhrase('Je ne suis pas dispo pendant 2 heures', ref);
    check('Phrase « je ne suis pas dispo pendant 2 heures » → +2h', !!a3 && a3.jusqu === '2026-12-07T16:00:00.000Z', JSON.stringify(a3));
    const a4 = detecterAbsencePhrase('Je suis absent', ref);
    check('Phrase « je suis absent » sans heure → jusqu’au retour (null)', !!a4 && a4.jusqu === null, JSON.stringify(a4));

    // Faux positifs ignorés
    for (const faux of [
      'Si je suis absent, que fais-tu ?',
      'Ajoute le mode « je suis absent » dans les réglages',
      'Je suis absent ?',
      'Quand je dors, coupe les notifications',
    ]) {
      check(`Faux positif ignoré : « ${faux} »`, detecterAbsencePhrase(faux, ref) === null, JSON.stringify(detecterAbsencePhrase(faux, ref)));
    }

    check('Phrase de retour détectée (« Je suis de retour »)', !!detecterRetourPhrase('Je suis de retour'));
    check('Phrase de retour détectée (« ok je suis dispo »)', !!detecterRetourPhrase('ok je suis dispo'));
    check('« je suis pas dispo » n’est pas un retour', detecterRetourPhrase('je suis pas dispo') === null);

    // Classification accord écrit
    check('Accord écrit : envoi, suppression, argent, noyau, mise en service',
      actionExigeAccordEcrit({ type: 'envoi', titre: 'Mail' })
      && actionExigeAccordEcrit({ type: 'suppression', titre: 'rm' })
      && actionExigeAccordEcrit({ type: 'question', titre: 'Payer 25 € pour la licence ?' })
      && actionExigeAccordEcrit({ type: 'question', titre: 'Modifier le noyau du garde ?' })
      && actionExigeAccordEcrit({ type: 'question', titre: 'Mettre en service la v2 ?' })
      && !actionExigeAccordEcrit({ type: 'question', titre: 'Garder la v3 ou la v4 des diapos ?' })
    );
  }

  // ---------------- 2. Intégration serveur (SQLite + routesAgents + attente + accords + absence) ----------------
  {
    let horloge = Date.parse('2026-12-07T14:00:00.000Z');
    const db = openDb(join(tmp, 'f11.db'));
    dbInt = db;
    db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT, priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT, vivante INTEGER NOT NULL DEFAULT 1, par_appareil TEXT)`);
    const th = db.createThread({ project_id: 'jacquard', title: 'Exposé IA' });
    const notifs = [], retours = [], events = [];
    const runner = {
      running: new Set(),
      logActivity() {},
      emit(ev) {
        events.push(ev);
        // Simuler l'ouverture automatique d'une demande sur meta.choix (comme server/index.mjs ligne 483)
        if (ev.type === 'message' && ev.message?.meta) {
          const meta = typeof ev.message.meta === 'string' ? JSON.parse(ev.message.meta) : ev.message.meta;
          if (meta?.choix && !meta.choix.reponse) {
            db.raw.prepare(`INSERT OR IGNORE INTO demandes(cle, type, owner, project_id, thread_id, priorite, titre, detail, cree_le) VALUES (?, 'choix', 'proprio', ?, ?, 'normale', ?, ?, ?)`)
              .run(`choix:${ev.message.id}`, ev.project_id, ev.thread_id, meta.choix.question, JSON.stringify({ message: ev.message.id }), new Date(horloge).toISOString());
          }
        }
      },
    };
    const absence = creerAbsence(db.raw, { maintenant: () => new Date(horloge), surRetour: r => retours.push(r) });
    const notifier = (owner, n) => { if (!n?.retour && absence.estAbsent(owner)) return; notifs.push({ owner, ...n }); };
    const notifierDemande = (cle, owner) => {
      const d = db.raw.prepare(`SELECT * FROM demandes WHERE cle = ?`).get(cle);
      if (!d || d.statut !== 'ouverte') return;
      if (absence.estAbsent(owner || 'proprio')) return;
      notifs.push({ owner: owner || 'proprio', cle, titre: d.titre });
    };
    const attente = createAttente({ db, runner, notifier, absence });
    const accords = createAccords({ db, runner, root: ROOT, notifier, absence });
    const appelerAgent = async (action, body) => {
      const res = { end() {} };
      return routesAgents({
        TOKEN: 'tok',
        readBody: async () => ({ _project: 'jacquard', _thread: th.id, ...body }),
        ownerOf: () => 'proprio',
        runner,
        db,
        absence,
        attente,
        accords,
        notifierDemande,
        rolesPermanents: { roleDuFil: () => null },
        json: (_res, code, corps) => ({ code, ...corps }),
      }, { headers: { 'x-jacquard-token': 'tok' } }, res, { p: `/api/agent/${action}` });
    };

    const nbDemandes = () => db.raw.prepare(`SELECT COUNT(*) n FROM demandes WHERE statut = 'ouverte'`).get().n;

    // 2a. Choix réversible recommandé → pas de carte, pas de notif, trace dans le fil
    const rRev = await appelerAgent('choix', {
      question: 'Garder v3 (50 diapos) ou v4 (33 diapos) ?',
      options: [{ titre: 'Comparer puis garder la meilleure' }, { titre: 'Garder les deux' }],
      recommande: 1,
      pourquoi: 'tranchable en comparant le contenu',
    });
    const msgsFil = db.listMessages(th.id);
    check('proposer_choix réversible recommandé : sans_carte=true, 0 demande, 0 notif',
      rRev.code === 200 && rRev.sans_carte === true && rRev.continue_sur === 1 && nbDemandes() === 0 && notifs.length === 0,
      JSON.stringify({ rRev, nDem: nbDemandes(), notifs }));
    check('proposer_choix réversible : trace « J’ai pris …, réversible » dans le fil',
      msgsFil.some(m => m.role === 'evenement' && /J'ai pris « Comparer puis garder la meilleure », réversible/.test(m.content)),
      JSON.stringify(msgsFil.map(m => m.content)));

    // 2b. Activer le mode absent (2 h)
    absence.activer('proprio', { mode: '2h', source: 'reglage' });
    check('Mode absent activé', absence.estAbsent('proprio') === true);

    // 2c. Pendant l'absence : demander_a_utilisateur (type question) → AUCUNE carte, AUCUNE notif
    const rQ = await appelerAgent('demander_a_utilisateur', { type: 'question', titre: 'Tu préfères un fond sombre ou clair pour le graphique ?' });
    check('Mode absent : demander_a_utilisateur question → sans_carte=true, 0 demande, 0 notif',
      rQ.code === 200 && rQ.sans_carte === true && rQ.absent === true && nbDemandes() === 0 && notifs.length === 0,
      JSON.stringify({ rQ, nDem: nbDemandes(), notifs }));

    // 2d. Pendant l'absence : proposer_choix sans recommandation mais réversible → pas de carte, pas de notif
    const rChAbs = await appelerAgent('choix', {
      question: 'Quel format d’export de travail ?',
      options: [{ titre: 'Markdown' }, { titre: 'HTML' }],
    });
    check('Mode absent : proposer_choix réversible sans reco → sans_carte=true, 0 demande, 0 notif',
      rChAbs.code === 200 && rChAbs.sans_carte === true && rChAbs.absent === true && nbDemandes() === 0 && notifs.length === 0,
      JSON.stringify({ rChAbs, nDem: nbDemandes(), notifs }));

    // 2e. Pendant l'absence : actions sensibles exigeant accord écrit → mises de côté, 0 notif push
    const rSuppr = accords.deposer({
      proprio: 'proprio', from: 'jacquard', th: th.id,
      outil: 'natif:Bash', input: { command: 'rm -rf old-v3' },
      phrase: 'Supprimer définitivement old-v3', raison: 'suppression de fichiers', suppression: true,
    });
    const rEnvoi = await appelerAgent('choix', {
      question: 'Envoyer le mail final au professeur ?',
      options: [{ titre: 'Envoyer le mail' }, { titre: 'Annuler' }],
      recommande: 1,
      attendre: true,
    });
    check('Mode absent : accord suppression mis de côté sans notification',
      !!rSuppr.id && rSuppr.mis_de_cote === true && notifs.length === 0,
      JSON.stringify({ rSuppr, notifs }));
    check('Mode absent : choix irrémédiable (envoi) mis de côté sans notification',
      rEnvoi.code === 200 && rEnvoi.mis_de_cote === true && notifs.length === 0,
      JSON.stringify({ rEnvoi, notifs }));
    check('2 actions sensibles enregistrées dans mises_de_cote',
      absence.listerMisesDeCote('proprio').length === 2,
      JSON.stringify(absence.listerMisesDeCote('proprio')));

    // 2f. Retour de l’utilisateur → les 2 actions sensibles sont présentées
    const ret = absence.terminer('proprio');
    check('Retour : actif=false et 2 actions sensibles présentées',
      ret.actif === false && ret.retour === true && ret.mises_de_cote.length === 2 && retours.length === 1 && retours[0].mises_de_cote.length === 2,
      JSON.stringify({ ret, retours }));
    check('Après présentation, la file de retour est vidée (pas de doublon)',
      absence.listerMisesDeCote('proprio').length === 0);

    // 2g. Retour automatique à l'échéance (horloge avancée)
    absence.activer('proprio', { mode: '1h' });
    accords.deposer({
      proprio: 'proprio', from: 'jacquard', th: th.id,
      outil: 'natif:Bash', input: { command: 'rm -rf tmp2' },
      phrase: 'Supprimer tmp2', raison: 'suppression', suppression: true,
    });
    horloge += 61 * 60e3;
    const echeances = absence.verifierEcheances();
    check('Échéance dépassée → retour automatique + accord mis de côté présenté',
      echeances.length === 1 && echeances[0].auto === true && echeances[0].mises_de_cote.length === 1 && absence.estAbsent('proprio') === false,
      JSON.stringify(echeances));

  }

  // ---------------- 3. Test HTTP réel sur le serveur (API /api/absence + détection de phrase) ----------------
  {
    const PORT = 7871, B = `http://127.0.0.1:${PORT}`, sdir = join(tmp, 'srv');
    mkdirSync(sdir, { recursive: true });
    srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], {
      env: { ...process.env, JACQUARD_TEST_DIR: sdir, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: 'tok-f11', JACQUARD_ATTENTE_AUTO: '0' },
      stdio: 'ignore',
    });
    await attendreServeur(B + '/api/login/etat');
    let cookie = '';
    const f = async (p, { method = 'GET', body, headers = {} } = {}) => {
      const r = await fetch(B + p, {
        method,
        headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}), ...headers },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
      return { status: r.status, j: await r.json().catch(() => ({})) };
    };
    await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
    const coord = (await f('/api/projects/jacquard')).j.coordinateur;

    const g0 = await f('/api/absence');
    check('API GET /api/absence : inactif au départ', g0.status === 200 && g0.j.actif === false, JSON.stringify(g0));

    const p1 = await f('/api/absence', { method: 'PUT', body: { actif: true, mode: '1h' } });
    check('API PUT /api/absence (1h) : actif avec échéance', p1.status === 200 && p1.j.actif === true && !!p1.j.jusqu, JSON.stringify(p1));

    const aQ = await f('/api/agent/demander_a_utilisateur', {
      method: 'POST',
      headers: { 'x-jacquard-token': 'tok-f11' },
      body: { _project: 'jacquard', _thread: coord.id, type: 'question', titre: 'Quel titre pour le graphe ?' },
    });
    check('API serveur (absent) : question agent → sans_carte=true', aQ.status === 200 && aQ.j.sans_carte === true, JSON.stringify(aQ));

    const aIrr = await f('/api/agent/choix', {
      method: 'POST',
      headers: { 'x-jacquard-token': 'tok-f11' },
      body: { _project: 'jacquard', _thread: coord.id, question: 'Mettre en service next maintenant ?', options: [{ titre: 'Oui, mettre en service' }, { titre: 'Non' }], recommande: 1, attendre: true },
    });
    check('API serveur (absent) : choix irrémédiable (mise en service) → mis_de_cote=true', aIrr.status === 200 && aIrr.j.mis_de_cote === true, JSON.stringify(aIrr));

    const pOff = await f('/api/absence', { method: 'PUT', body: { actif: false } });
    check('API PUT /api/absence (retour) : présente l’accord mis de côté', pOff.status === 200 && pOff.j.actif === false && pOff.j.mises_de_cote?.length === 1, JSON.stringify(pOff));

    // Détection par phrase dans POST /api/threads/:id/messages (sans vrai modèle : peut renvoyer 202 ou erreur fournisseur après avoir traité la phrase)
    await f(`/api/threads/${coord.id}/messages`, { method: 'POST', body: { text: 'Je dors', sel: 'claude:haiku' } });
    const gPhrase = await f('/api/absence');
    check('Conversation : « Je dors » active automatiquement le mode absent', gPhrase.status === 200 && gPhrase.j.actif === true && gPhrase.j.source === 'phrase', JSON.stringify(gPhrase));

    await f(`/api/threads/${coord.id}/messages`, { method: 'POST', body: { text: 'Je suis de retour', sel: 'claude:haiku' } });
    const gRet = await f('/api/absence');
    check('Conversation : « Je suis de retour » désactive automatiquement le mode absent', gRet.status === 200 && gRet.j.actif === false, JSON.stringify(gRet));
  }
} catch (e) {
  ko++;
  console.log('ERREUR', e.stack);
} finally {
  try { srv?.kill(); } catch {}
  await new Promise(r => setTimeout(r, 400));
  try { dbInt?.raw.close(); } catch {}
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`);
  process.exit(ko ? 1 : 0);
}
