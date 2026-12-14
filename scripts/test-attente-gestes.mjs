// « En attente de toi » : sur chaque élément (demande ou tâche bloquée), Plus tard (liste « À plus tard »), Effacer et
// Répondre en texte (fiche 9db84380d7ad).
// Instance isolée, sans appel de modèle (JACQUARD_ACCORDS_RELANCER=0). On vérifie l'effet côté AGENT : message reçu dans le
// bon fil, carte fermée ou non selon le type ; un élément daté revient seul ; « sans date » reste ; reprise ; une réponse
// en texte à un accord du noyau ne vaut PAS accord.
import { attendreServeur } from './lib-test-serveur.mjs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };

// 0. Échéances (module pur), en heure de Paris.
let E = null;
try { E = await import(new URL('../server/attente-plus-tard.mjs', import.meta.url)); } catch (e) { check('module des échéances « Plus tard »', false, e.message); }
if (E) {
  const dix = Date.parse('2026-12-08T09:00:00Z'); // 10:00 à Paris (hiver)
  check('« Dans 1 h »', E.echeancePlusTard('1h', { maintenant: dix }).jusqua === '2026-12-08T10:00:00.000Z');
  check('« Ce soir » = 20:00 à Paris', E.echeancePlusTard('soir', { maintenant: dix }).jusqua === '2026-12-08T19:00:00.000Z');
  check('« Ce soir » déjà passé : refusé', !!E.echeancePlusTard('soir', { maintenant: Date.parse('2026-12-08T20:30:00Z') }).error);
  check('« Demain » = 09:00 à Paris', E.echeancePlusTard('demain', { maintenant: dix }).jusqua === '2026-12-09T08:00:00.000Z');
  check('« Demain » au passage à l’heure d’été (09:00 Paris = 07:00 UTC)', E.echeancePlusTard('demain', { maintenant: Date.parse('2027-03-27T12:00:00Z') }).jusqua === '2027-03-28T07:00:00.000Z');
  check('Date « AAAA-MM-JJTHH:MM » lue en heure de Paris', E.echeancePlusTard('date', { date: '2026-12-10T14:30', maintenant: dix }).jusqua === '2026-12-10T13:30:00.000Z');
  check('« Sans date » : pas d’échéance', E.echeancePlusTard('sans', { maintenant: dix }).jusqua === null);
  const fev = E.echeancePlusTard('date', { date: '2027-02-31T10:00', maintenant: dix });
  check('31 février : refusé avec un message (jamais décalé au 3 mars)', !fev.jusqua && /31\/02\/2027 n’existe pas/.test(fev.error || ''), JSON.stringify(fev));
  const fevIso = E.echeancePlusTard('date', { date: '2027-02-31T10:00:00Z', maintenant: dix });
  check('31 février en ISO complet : refusé aussi', !fevIso.jusqua && !!fevIso.error, JSON.stringify(fevIso));
  check('Mois 13 et 25:00 : refusés', !!E.echeancePlusTard('date', { date: '2027-13-01T10:00', maintenant: dix }).error && !!E.echeancePlusTard('date', { date: '2027-01-10T25:00', maintenant: dix }).error);
  const ete = E.echeancePlusTard('date', { date: '2027-03-28T02:30', maintenant: dix });
  check('02:30 le jour du passage à l’heure d’été (n’existe pas) : décalé à 03:30 (01:30 UTC), et dit', ete.jusqua === '2027-03-28T01:30:00.000Z' && /décalé à 03:30/.test(ete.decale || '') && /décalé/.test(ete.libelle), JSON.stringify(ete));
  check('03:30 ce jour-là (existe) : gardé tel quel, sans décalage', E.echeancePlusTard('date', { date: '2027-03-28T03:30', maintenant: dix }).jusqua === '2027-03-28T01:30:00.000Z' && !E.echeancePlusTard('date', { date: '2027-03-28T03:30', maintenant: dix }).decale);
  check('Date passée ou choix inconnu : refusés', !!E.echeancePlusTard('date', { date: '2026-12-01T10:00', maintenant: dix }).error && !!E.echeancePlusTard('jamais').error);
}

const dir = mkdtempSync(join(tmpdir(), 'jacquard-attente-gestes-'));
const portLibre = () => new Promise((ok, ko) => { const s = createServer(); s.once('error', ko); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const PORT = String(await portLibre()), B = `http://127.0.0.1:${PORT}`, TOKEN = 'jeton-test-attente-gestes';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATTENTE_PLUS_TARD_MS: '300', JACQUARD_ATTENTE_AUTO_MS: '3600000', JACQUARD_GMAIL_DIR: join(dir, 'gmail') }, stdio: 'ignore' });
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); if (j && typeof j === 'object' && !Array.isArray(j)) j._code = r.status; return j; };
const agent = async (action, body, th) => { const r = await fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify({ ...body, _project: 'jacquard', _thread: th }) }); const j = await r.json().catch(() => ({})); j._code = r.status; return j; };
const qn = r => Number(String(r.demande || '').replace('Q', ''));
const lireQ = async n => (await f('/api/demandes')).find(d => d.id === n);
const messages = async th => (await f(`/api/threads/${th}`)).messages || [];
const recu = async (th, re) => (await messages(th)).some(m => m.role === 'user' && m.author === 'jacquard' && re.test(m.content));
const aPlusTard = async () => (await f('/api/demandes')).filter(d => d.statut === 'ouverte' && d.plus_tard);

try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'camille', nom: 'Camille (fictif)', phrase: 'phrase de test longue' } });
  const th = (await f('/api/projects/jacquard')).coordinateur.id;
  const deposer = async (spec) => qn(await agent('demander_a_utilisateur', spec, th));

  const qSans = await deposer({ type: 'geste', titre: 'Écouter les 30 sons et noter les meilleurs' });
  const qDate = await deposer({ type: 'question', titre: 'Quel son garder pour la notification ?', detail: 'Réponds par le numéro.' });
  const qEff = await deposer({ type: 'geste', titre: 'Brancher le casque et tester le micro' });
  const qRel = await deposer({ type: 'relecture', titre: 'Relire le compte rendu', lien: 'https://example.org/cr.md' });
  const qNoyau = await deposer({ type: 'accord', titre: 'Valider la modification du noyau (garde.mjs)', phrase: 'ok noyau garde 08/12' });
  const qAcc = await deposer({ type: 'accord', titre: 'Valider le passage du projet en Écriture ?' });
  check('Six éléments déposés', [qSans, qDate, qEff, qRel, qNoyau, qAcc].every(n => n > 0));

  // Notifications réellement envoyées (journal de push.envoyer, écrit même sans appareil abonné) : on les compte.
  const { DatabaseSync } = await import('node:sqlite');
  const lireBase = () => new DatabaseSync(join(dir, 'jacquard.db'));
  // Une lecture impossible du journal FAIT ÉCHOUER le test (jamais « 0 notification » par défaut).
  // On ne compte QUE les notifications de la demande reportée (qDate) : le dépôt des six éléments notifie en
  // tâche de fond (notifier n'est pas attendu), et sur un serveur lent la notification de dépôt du dernier
  // élément pouvait s'écrire après le premier comptage et passer pour une notification de « Plus tard ».
  const nbNotifs = () => { const b = lireBase(); try { const n = b.prepare(`SELECT COUNT(*) n FROM push_journal WHERE url = ? OR corps LIKE ?`).get(`/#/attente/${qDate}`, `% Q${qDate} :%`)?.n; if (!Number.isInteger(n)) throw new Error('compte illisible'); return n; } finally { b.close(); } };
  // La notification de dépôt de qDate doit être écrite avant le premier comptage (sinon elle fausserait l'écart).
  for (let i = 0; i < 50; i++) { try { if (nbNotifs() >= 1) break; } catch { break; } await sleep(100); }
  let notifsAvant = null; try { notifsAvant = nbNotifs(); } catch (e) { notifsAvant = e; }
  check('Journal des notifications lisible (sinon le contrôle « aucune notification » ne prouverait rien)', Number.isInteger(notifsAvant), String(notifsAvant?.message || notifsAvant));

  // 1. Plus tard, sans date.
  const p1 = await f(`/api/demandes/${qSans}/plus-tard`, { method: 'POST', body: { choix: 'sans' } });
  const d1 = await lireQ(qSans);
  check('Plus tard (sans date) : accepté, élément toujours ouvert, marqué « à plus tard » sans échéance', p1._code === 200 && d1?.statut === 'ouverte' && !!d1.plus_tard && d1.plus_tard.jusqua === null, JSON.stringify({ p1, pt: d1?.plus_tard }));
  check('Plus tard : l’agent est prévenu dans SON fil (« remise à plus tard », continue autre chose)', await recu(th, new RegExp(`\\[Q${qSans} remise à plus tard\\][\\s\\S]*continue`)));

  // 13/12 : l'avis à l'agent porte un résumé court pour le fil (pas la consigne technique en clair).
  { const ms = await messages(th); const av = ms.filter(m => m.role === 'user' && m.author === 'jacquard' && new RegExp(`\\[Q${qSans} remise à plus tard\\]`).test(m.content)).at(-1);
    const mt = typeof av?.meta === 'string' ? JSON.parse(av.meta) : av?.meta;
    check('Avis « remise à plus tard » : résumé court pour l’affichage du fil', String(mt?.pour_agent?.resume || "").startsWith(`Q${qSans} remise à plus tard`), JSON.stringify(mt)); }
  // 2. Plus tard, daté : revient seul à l'heure dite.
  const dans3s = new Date(Date.now() + 3000).toISOString();
  const p2 = await f(`/api/demandes/${qDate}/plus-tard`, { method: 'POST', body: { choix: 'date', date: dans3s } });
  const d2 = await lireQ(qDate);
  check('Plus tard (daté) : échéance gardée', p2._code === 200 && d2?.plus_tard?.jusqua === new Date(dans3s).toISOString(), JSON.stringify({ p2, pt: d2?.plus_tard }));
  check('Liste « À plus tard » : compteur juste (2)', (await aPlusTard()).length === 2);
  check('L’agent sait jusqu’à quand', await recu(th, new RegExp(`\\[Q${qDate} remise à plus tard\\][^\\n]*jusqu’au`)));
  await sleep(4500);
  const d2b = await lireQ(qDate);
  check('Élément daté revenu seul dans la liste principale à l’heure dite (toujours ouvert)', d2b?.statut === 'ouverte' && !d2b.plus_tard, JSON.stringify(d2b?.plus_tard));
  let notifsApres; try { notifsApres = nbNotifs(); } catch (e) { notifsApres = e; }
  check('« Plus tard » puis retour à l’heure dite : aucune notification envoyée (la liste suffit)', Number.isInteger(notifsAvant) && notifsApres === notifsAvant, `${notifsAvant} → ${notifsApres?.message || notifsApres}`);
  check('Retour noté dans le fil d’origine', (await messages(th)).some(m => m.role === 'evenement' && /Revenue seule/.test(m.content) && m.content.includes(`Q${qDate}`)));
  const lpt = await aPlusTard();
  check('« Sans date » gardé dans « À plus tard » (compteur 1)', lpt.length === 1 && lpt[0].id === qSans, JSON.stringify(lpt.map(d => d.id)));

  // 3. Reprise : retour dans la liste principale.
  const rp = await f(`/api/demandes/${qSans}/reprendre`, { method: 'POST', body: {} });
  check('Reprendre : l’élément revient dans la liste principale (compteur 0)', rp._code === 200 && !(await lireQ(qSans))?.plus_tard && (await aPlusTard()).length === 0);

  // 4. Effacer : retiré, l'agent l'apprend (sans être relancé).
  const ef = await f('/api/attente/effacer', { method: 'POST', body: { ids: [qEff] } });
  check('Effacer : élément retiré (écarté)', ef.effacees === 1 && (await lireQ(qEff))?.statut === 'ecartee');
  check('Effacer : l’agent reçoit « l’utilisateur a écarté cette demande » dans son fil', await recu(th, new RegExp(`\\[Q${qEff} effacée\\] L’utilisateur a écarté cette demande`)));

  // 5. Répondre en texte à une relecture : compte comme sa réponse, la carte se ferme.
  const tx = await f(`/api/demandes/${qRel}/texte`, { method: 'POST', body: { texte: 'Lu : la partie 2 est trop longue.' } });
  check('Répondre en texte (relecture) : carte fermée', tx._code === 200 && tx.ferme === true && (await lireQ(qRel))?.statut === 'faite', JSON.stringify(tx));
  check('Répondre en texte : le texte arrive dans le fil qui a posé la demande', await recu(th, new RegExp(`\\[Réponse de \\S+ à Q${qRel}[\\s\\S]*partie 2 est trop longue`)));
  // La question revenue : répondue par le même geste.
  const tq = await f(`/api/demandes/${qDate}/texte`, { method: 'POST', body: { texte: 'Le son 12.' } });
  check('Répondre en texte (question) : carte fermée, réponse reçue', tq.ferme === true && (await lireQ(qDate))?.statut === 'faite' && await recu(th, /Le son 12\./));

  // 6. Accord du noyau : un texte ne vaut PAS accord.
  const tn = await f(`/api/demandes/${qNoyau}/texte`, { method: 'POST', body: { texte: 'oui vas-y' } });
  const dn = await lireQ(qNoyau);
  check('Texte sur un accord du noyau : carte TOUJOURS ouverte (pas un accord)', tn._code === 200 && tn.ferme === false && dn?.statut === 'ouverte' && !/valide|accord donné/i.test(dn?.reponse || ''), JSON.stringify({ tn, statut: dn?.statut, reponse: dn?.reponse }));
  check('Texte sur un accord du noyau : seulement transmis à l’agent, marqué « PAS un accord »', await recu(th, new RegExp(`\\[Message de l’utilisateur sur Q${qNoyau}[^\\]]*\\] Ce texte n’est PAS un accord[\\s\\S]*oui vas-y`)));
  // Ancienne route (champ de réponse de la carte) sur un accord : même règle.
  const ta = await f(`/api/attente/${qAcc}`, { method: 'POST', body: { action: 'repondre', texte: 'ok tu peux' } });
  const dAcc = await lireQ(qAcc);
  check('« Répondre » sur un accord (route de la carte) : réponse 200 sans fermer, carte ouverte, aucune réponse enregistrée', ta._code === 200 && ta.ferme === false && dAcc?.statut === 'ouverte' && !dAcc.reponse && !dAcc.repondu_le, JSON.stringify({ ta, statut: dAcc?.statut, reponse: dAcc?.reponse }));
  check('« Répondre » sur un accord : l’agent reçoit le texte marqué « PAS un accord »', await recu(th, new RegExp(`\\[Message de l’utilisateur sur Q${qAcc}[^\\]]*\\] Ce texte n’est PAS un accord[\\s\\S]*ok tu peux`)));
  // Plus tard marche aussi sur un accord (élément quelconque), sans rien accepter.
  const attendu = E.echeancePlusTard('demain').jusqua;
  const pa = await f(`/api/demandes/${qAcc}/plus-tard`, { method: 'POST', body: { choix: 'demain' } });
  const dpa = await lireQ(qAcc);
  check('Plus tard sur un accord : ouvert, rien d’accepté, échéance exacte demain 09:00 (Paris) enregistrée', pa._code === 200 && dpa?.statut === 'ouverte' && !dpa.reponse && pa.plus_tard?.jusqua === attendu && dpa.plus_tard?.jusqua === attendu, JSON.stringify({ pa, attendu, pt: dpa?.plus_tard }));
  check('Le retour de « Plus tard » remplit aussitôt la liste « À plus tard »', (await aPlusTard()).some(d => d.id === qAcc));
  const pf = await f(`/api/demandes/${qAcc}/plus-tard`, { method: 'POST', body: { choix: 'date', date: '2027-02-31T10:00' } });
  check('31 février par l’API : 400 avec le message, rien d’enregistré', pf._code === 400 && /n’existe pas/.test(pf.error || '') && (await lireQ(qAcc))?.plus_tard?.jusqua === attendu, JSON.stringify(pf));
  // Élément déjà traité : refusé proprement.
  const pd = await f(`/api/demandes/${qRel}/plus-tard`, { method: 'POST', body: { choix: '1h' } });
  check('Plus tard sur un élément déjà traité : 409', pd._code === 409);

  // 7. Tâche bloquée : Plus tard, Reprendre, Répondre en texte (posté dans son fil).
  const tk = await f('/api/tasks', { method: 'POST', body: { project_id: 'jacquard', titre: 'Tâche de test bloquée' } });
  const base = new DatabaseSync(join(dir, 'jacquard.db')); base.exec('PRAGMA busy_timeout = 10000');
  // Tâche pas bloquée (à faire, avec un fil) : ni report ni réponse (qui relancerait son fil).
  base.prepare(`UPDATE tasks SET thread_id = ? WHERE id = ?`).run(th, tk.id);
  const nfA = await f(`/api/attente/taches/${tk.id}/plus-tard`, { method: 'POST', body: { choix: 'sans' } });
  const nfB = await f(`/api/attente/taches/${tk.id}/texte`, { method: 'POST', body: { texte: 'ne doit pas partir' } });
  check('Tâche non bloquée : Plus tard et Répondre refusés (409 clair), rien posté', nfA._code === 409 && nfB._code === 409 && /plus bloquée/.test(nfB.error || '') && !(await recu(th, /ne doit pas partir/)), JSON.stringify({ nfA, nfB }));
  base.prepare(`UPDATE tasks SET etat = 'bloque', thread_id = ?, verdict = 'échec de test', updated_at = ? WHERE id = ?`).run(th, new Date().toISOString(), tk.id);
  const tachesAtt = async () => (await f('/api/attente')).taches || [];
  check('Tâche bloquée visible dans « En attente de toi »', (await tachesAtt()).some(t => t.id === tk.id && !t.plus_tard));
  const tp = await f(`/api/attente/taches/${tk.id}/plus-tard`, { method: 'POST', body: { choix: 'sans' } });
  check('Plus tard sur une tâche bloquée : accepté, marquée « à plus tard » sans date', tp._code === 200 && (await tachesAtt()).find(t => t.id === tk.id)?.plus_tard?.jusqua === null, JSON.stringify(tp));
  const tr = await f(`/api/attente/taches/${tk.id}/reprendre`, { method: 'POST', body: {} });
  const reprise = (await tachesAtt()).find(t => t.id === tk.id);
  check('Reprendre une tâche : trouvée, de retour dans la liste principale', tr._code === 200 && !!reprise && reprise.plus_tard === null, JSON.stringify(reprise || null));
  const tt = await f(`/api/attente/taches/${tk.id}/texte`, { method: 'POST', body: { texte: 'Essaie avec le port 8080.' } });
  const pourAgent = `[Réponse de l’utilisateur sur la tâche #${tk.id} « Tâche de test bloquée »]\nEssaie avec le port 8080.`;
  check('Répondre en texte sur une tâche : 200, message EXACT adressé à l’agent dans le fil de la tâche', tt._code === 200 && tt.fil === th && (await messages(th)).some(m => m.role === 'user' && m.author === 'jacquard' && m.content === pourAgent), JSON.stringify(tt));
  // Nouvel échec de la même tâche (autre occurrence) : le report ne le cache pas.
  await f(`/api/attente/taches/${tk.id}/plus-tard`, { method: 'POST', body: { choix: 'sans' } });
  check('Tâche remise à plus tard (sans date)', (await tachesAtt()).find(t => t.id === tk.id)?.plus_tard?.jusqua === null);
  base.prepare(`UPDATE tasks SET verdict = 'nouvel échec', essais = essais + 1, updated_at = ? WHERE id = ?`).run(new Date(Date.now() + 1000).toISOString(), tk.id);
  const apresEchec = (await tachesAtt()).find(t => t.id === tk.id);
  check('Nouvel échec de la tâche : elle revient aussitôt dans la liste principale', !!apresEchec && apresEchec.plus_tard === null, JSON.stringify(apresEchec));
  // Report sans date d'une vieille occurrence (plus de 48 h) : la tâche reste dans « À plus tard », elle ne disparaît pas.
  const ilya3j = new Date(Date.now() - 3 * 86400e3).toISOString();
  base.prepare(`UPDATE tasks SET updated_at = ? WHERE id = ?`).run(ilya3j, tk.id);
  await f(`/api/attente/taches/${tk.id}/plus-tard`, { method: 'POST', body: { choix: 'sans' } });
  check('Tâche remise sans date depuis plus de 48 h : toujours dans « À plus tard »', (await tachesAtt()).find(t => t.id === tk.id)?.plus_tard?.jusqua === null);
  // Le report ne partage pas la limite des blocages récents : 60 blocages plus récents ne l'évincent pas.
  const maintenantIso = new Date().toISOString();
  for (let i = 0; i < 60; i++) { const x = await f('/api/tasks', { method: 'POST', body: { project_id: 'jacquard', titre: `Blocage récent ${i}` } }); base.prepare(`UPDATE tasks SET etat = 'bloque', updated_at = ? WHERE id = ?`).run(maintenantIso, x.id); }
  const avec60 = await tachesAtt();
  check('60 blocages plus récents : la tâche reportée sans date reste dans « À plus tard »', avec60.find(t => t.id === tk.id)?.plus_tard?.jusqua === null, `${avec60.length} tâches`);
  base.prepare(`UPDATE tasks SET etat = 'fait' WHERE titre LIKE 'Blocage récent %'`).run();
  // 60 tâches reportées PLUS récentes qu'un blocage jamais reporté : celui-ci reste visible (les reportées ne prennent pas
  // la limite des blocages récents). Puis 520 reports sans date de plus : aucun ne disparaît de « À plus tard ».
  const insTache = base.prepare(`INSERT INTO tasks(project_id, titre, consigne, etat, created_at, updated_at) VALUES ('jacquard', ?1, 'test', 'bloque', ?2, ?2)`);
  const insReport = base.prepare(`INSERT INTO attente_taches_plus_tard(task_id, jusqua, le, updated_at) VALUES (?, NULL, ?, ?)`);
  const ilya1h = new Date(Date.now() - 3600e3).toISOString(), ilya3jbis = new Date(Date.now() - 3 * 86400e3).toISOString();
  const jamais = Number(insTache.run('Blocage jamais reporté', ilya1h).lastInsertRowid);
  const reportees = [];
  base.exec('BEGIN IMMEDIATE');
  for (let i = 0; i < 60; i++) { const id = Number(insTache.run(`Reportée récente ${i}`, maintenantIso).lastInsertRowid); insReport.run(id, maintenantIso, maintenantIso); reportees.push(id); }
  for (let i = 0; i < 520; i++) { const id = Number(insTache.run(`Reportée ancienne ${i}`, ilya3jbis).lastInsertRowid); insReport.run(id, maintenantIso, ilya3jbis); reportees.push(id); }
  base.exec('COMMIT');
  const l580 = await tachesAtt();
  const jamaisVue = l580.find(t => t.id === jamais);
  check('60 reportées plus récentes : le blocage jamais reporté reste dans la liste principale', !!jamaisVue && !jamaisVue.plus_tard, `${l580.length} tâches`);
  check('580 reports sans date : tous dans « À plus tard », la tâche ancienne aussi', reportees.every(id => l580.find(t => t.id === id)?.plus_tard?.jusqua === null) && l580.find(t => t.id === tk.id)?.plus_tard?.jusqua === null, `${l580.filter(t => t.plus_tard).length} reportées listées`);
  base.prepare(`UPDATE tasks SET etat = 'fait' WHERE titre LIKE 'Reportée %' OR id = ?`).run(jamais);
  // Reprendre une tâche bloquée depuis plus de 48 h : elle revient dans la liste principale (date de retour, pas updated_at).
  const trv = await f(`/api/attente/taches/${tk.id}/reprendre`, { method: 'POST', body: {} });
  const revenue = (await tachesAtt()).find(t => t.id === tk.id);
  check('Reprendre une tâche bloquée depuis plus de 48 h : visible dans la liste principale', trv._code === 200 && !!revenue && revenue.plus_tard === null, JSON.stringify(revenue || null));
  // Échéance d'une tâche (vieille occurrence) : traitée par la minuterie, sans attendre une lecture de la liste, et la
  // tâche revenue reste visible.
  const dans2s = new Date(Date.now() + 2000).toISOString();
  const tdat = await f(`/api/attente/taches/${tk.id}/plus-tard`, { method: 'POST', body: { choix: 'date', date: dans2s } });
  const ligneTache = () => base.prepare(`SELECT COUNT(*) n FROM attente_taches_plus_tard WHERE task_id = ?`).get(tk.id).n;
  check('Report daté d’une tâche enregistré', tdat._code === 200 && ligneTache() === 1, JSON.stringify(tdat));
  await sleep(3500);
  check('Échéance de la tâche traitée par la minuterie (sans lecture de la liste)', ligneTache() === 0);
  const echue = (await tachesAtt()).find(t => t.id === tk.id);
  check('Échéance passée d’une tâche bloquée depuis plus de 48 h : de retour dans la liste principale', !!echue && echue.plus_tard === null, JSON.stringify(echue || null));
  // Élément sans fil : « Répondre en texte » part au Pilote de son projet (sous-projet avec son propre Pilote).
  const P2 = (await f('/api/projects', { method: 'POST', body: { name: 'Projet sans fil de test', parent_id: 'jacquard', rediger: false } }));
  const pSansFil = P2.id || P2.project?.id;
  const pilote2 = (await f(`/api/projects/${pSansFil}`)).coordinateur?.id;
  base.prepare(`UPDATE tasks SET thread_id = NULL, project_id = ? WHERE id = ?`).run(pSansFil, tk.id);
  const tsf = await f(`/api/attente/taches/${tk.id}/texte`, { method: 'POST', body: { texte: 'Réessaie demain.' } });
  const attenduPilote = `[Réponse de l’utilisateur sur la tâche #${tk.id} « Tâche de test bloquée »]\nRéessaie demain.`;
  check('Tâche sans fil : la réponse va au Pilote de son projet (message exact)', tsf._code === 200 && tsf.pilote === true && tsf.fil === pilote2 && (await messages(pilote2)).some(m => m.role === 'user' && m.author === 'jacquard' && m.content === attenduPilote), JSON.stringify({ tsf, pilote2 }));
  check('Tâche sans fil : rien n’est parti dans un autre fil', !(await messages(th)).some(m => m.content.includes('Réessaie demain.')));
  const qOrph = await deposer({ type: 'accord', titre: 'Valider l’export du rapport annuel ?' });
  base.prepare(`UPDATE demandes SET thread_id = NULL, project_id = ? WHERE id = ?`).run(pSansFil, qOrph);
  const to = await f(`/api/demandes/${qOrph}/texte`, { method: 'POST', body: { texte: 'Attends lundi.' } });
  check('Demande sans fil : le texte va au Pilote du projet, la carte reste ouverte', to._code === 200 && to.fil === pilote2 && to.ferme === false && (await lireQ(qOrph))?.statut === 'ouverte'
    && (await messages(pilote2)).some(m => m.role === 'user' && m.author === 'jacquard' && m.content.startsWith(`[Message de l’utilisateur sur Q${qOrph} « Valider l’export du rapport annuel ? »] Ce texte n’est PAS un accord`) && m.content.endsWith('\nAttends lundi.')), JSON.stringify(to));
  const qOrphG = await deposer({ type: 'geste', titre: 'Brancher le second écran' });
  base.prepare(`UPDATE demandes SET thread_id = NULL, project_id = ? WHERE id = ?`).run(pSansFil, qOrphG);
  const tg = await f(`/api/demandes/${qOrphG}/texte`, { method: 'POST', body: { texte: 'Fait, il est branché.' } });
  check('Geste sans fil : fermé par la réponse, relayée au Pilote du projet', tg._code === 200 && tg.ferme === true && tg.fil === pilote2 && (await messages(pilote2)).some(m => m.role === 'user' && m.author === 'jacquard' && m.content === `[Réponse de l’utilisateur à Q${qOrphG} « Brancher le second écran » (élément sans fil d’origine)]\nFait, il est branché.`), JSON.stringify(tg));
  base.close();

  // 7 bis. Demandes : 110 reports ne prennent pas la place de la liste principale (100) et ne disparaissent pas.
  {
    const b2 = new DatabaseSync(join(dir, 'jacquard.db')); b2.exec('PRAGMA busy_timeout = 10000');
    const qVieux = await deposer({ type: 'geste', titre: 'Ranger le câble du chargeur' });
    await f(`/api/demandes/${qVieux}/plus-tard`, { method: 'POST', body: { choix: 'sans' } });
    const insD = b2.prepare(`INSERT INTO demandes(type, owner, project_id, thread_id, titre, detail, statut, cree_le) VALUES ('geste', 'proprio', 'jacquard', ?, ?, '{"attente":1}', 'ouverte', ?)`);
    const insP = b2.prepare(`INSERT INTO attente_plus_tard(demande_id, jusqua, le) VALUES (?, NULL, ?)`);
    const nouvelles = [];
    b2.exec('BEGIN IMMEDIATE');
    for (let i = 0; i < 110; i++) { const id = Number(insD.run(th, `Geste reporté ${i}`, new Date().toISOString()).lastInsertRowid); insP.run(id, new Date().toISOString()); nouvelles.push(id); }
    b2.exec('COMMIT');
    const qFrais = await deposer({ type: 'geste', titre: 'Brancher la lampe du bureau' });
    const toutes = await f('/api/demandes');
    const pts = toutes.filter(d => d.statut === 'ouverte' && d.plus_tard);
    check('111 reports : le report sans date le plus ancien reste dans « À plus tard », tous listés', pts.some(d => d.id === qVieux && d.plus_tard.jusqua === null) && nouvelles.every(id => pts.some(d => d.id === id)), `${pts.length} reportées`);
    check('111 reports : un nouvel élément reste dans la liste principale', toutes.some(d => d.id === qFrais && d.statut === 'ouverte' && d.plus_tard === null));
    b2.prepare(`UPDATE demandes SET statut = 'ecartee' WHERE titre LIKE 'Geste reporté %' OR id IN (?, ?)`).run(qVieux, qFrais);
    b2.close();
  }
  // 7 ter. Passage automatique de Jacquard : un élément remis à plus tard n'est JAMAIS exécuté pendant son report.
  {
    const qAuto = await deposer({ type: 'geste', titre: 'Dire bonjour depuis le serveur (plus tard)', commande: 'echo plus-tard-auto-ok', ou: 'nas' });
    await f(`/api/demandes/${qAuto}/plus-tard`, { method: 'POST', body: { choix: 'sans' } });
    const t1 = await f('/api/attente/traiter', { method: 'POST', body: {} });
    const d1a = await lireQ(qAuto);
    check('Passage automatique : l’élément reporté n’est pas exécuté (ni fait, ni essayé), toujours reporté', t1._code === 200 && !(t1.faits || []).some(x => x.id === qAuto) && !(t1.laisses || []).some(x => x.id === qAuto) && d1a?.statut === 'ouverte' && !d1a.detail?.auto_essai && d1a.plus_tard?.jusqua === null, JSON.stringify({ t1, d1a: d1a && { statut: d1a.statut, essai: d1a.detail?.auto_essai, pt: d1a.plus_tard } }));
    await f(`/api/demandes/${qAuto}/reprendre`, { method: 'POST', body: {} });
    const t2 = await f('/api/attente/traiter', { method: 'POST', body: {} });
    check('Passage automatique : revenu dans la liste, le même élément est alors exécuté (témoin)', (t2.faits || []).some(x => x.id === qAuto) && (await lireQ(qAuto))?.statut === 'faite', JSON.stringify(t2));
  }

  // 8. Aucun type de demande ne fait planter « Répondre en texte » ni « Plus tard ».
  const types = ['geste', 'question', 'relecture', 'accord'];
  const SPEC = { geste: { titre: 'Installer le pilote de la carte son' }, question: { titre: 'Faut-il garder le thème sombre ou le clair ?' },
    relecture: { titre: 'Relire le plan du chapitre 3', lien: 'https://example.org/plan.md' }, accord: { titre: 'Valider l’envoi du rapport ?' } };
  let codes = [];
  for (const type of types) {
    const rq = await agent('demander_a_utilisateur', { type, ...SPEC[type] }, th); const q = qn(rq);
    if (!q) { codes.push(`${type}:dépôt ${JSON.stringify(rq).slice(0, 160)}`); continue; }
    const a = await f(`/api/demandes/${q}/plus-tard`, { method: 'POST', body: { choix: '1h' } });
    const b = await f(`/api/demandes/${q}/texte`, { method: 'POST', body: { texte: 'réponse de test' } });
    codes.push(`${type}:${a._code}/${b._code}`);
  }
  check('Plus tard et Répondre en texte : 200 sur chaque type de demande', codes.every(c => /:200\/200$/.test(c)), codes.join(' '));
} catch (e) { check('déroulé du test', false, e.stack); }
finally { srv.kill(); await sleep(500); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
