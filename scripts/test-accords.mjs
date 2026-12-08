// Accords différés (non bloquants) : l'agent dépose sa demande et reprend la main tout de suite ; l’utilisateur valide plus
// tard dans « En attente de toi » ; le serveur exécute l'action figée (garde compris), écrit le résultat dans le fil.
// Instance isolée, sans appel de modèle (JACQUARD_ACCORDS_RELANCER=0 : le résultat est écrit dans le fil sans relancer l'agent).
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-accords-'));
const PORT = '7797', B = `http://127.0.0.1:${PORT}`, TOKEN = 'jeton-test-accords';
let srv = null;
const demarrer = async () => {
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_ACCORDS_RELANCER: '0' }, stdio: 'ignore' });
  await attendreServeur(B + '/api/login/etat'); return;
  throw new Error('le serveur de test ne démarre pas');
};
const arreter = async () => {
  if (!srv) return;
  const p = srv; srv = null;
  if (p.exitCode === null && p.signalCode === null) {
    const fini = new Promise(r => p.once('exit', r));
    p.kill();
    await Promise.race([fini, new Promise(r => setTimeout(r, 5000))]);
    if (p.exitCode === null && p.signalCode === null) {
      try { p.kill('SIGKILL'); } catch {}
      await Promise.race([fini, new Promise(r => setTimeout(r, 1000))]);
    }
  }
};
let cookie = '', ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); j._code = r.status; return j; };
const agent = async (action, body, th) => { const t0 = Date.now(); const r = await fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify({ ...body, _project: 'jacquard', _thread: th }) }); const j = await r.json().catch(() => ({})); j._ms = Date.now() - t0; j._code = r.status; return j; };
// Échec partiel d'une commande validée (remontée Q44) : le message le dit et désigne la partie fautive.
{
  const { resumeEchec } = await import('../server/accords.mjs');
  const m = resumeEchec('cat /proc/cpuinfo | grep -m1 "model name"; free -h; lsblk', 1, 'model name : Intel\nMem: 8G\nlsblk: failed to access sysfs directory: /sys/dev/block: No such file or directory');
  check('Échec partiel : dit « échec partiel » et « ne relance pas »', /échec partiel \(code 1\)/.test(m) && /Ne relance pas/.test(m), m);
  check('Échec partiel : nomme la dernière partie et l’erreur', /« lsblk »/.test(m) && /No such file/.test(m), m);
  check('Échec total : sans sortie, dit simplement l’échec', /sans aucune sortie/.test(resumeEchec('lsblk', 2, '')));
}
const demandeN = async n => (await f('/api/demandes')).find(d => d.id === n);
const attendreStatut = async (n, statuts, s = 20) => { for (let i = 0; i < s * 4; i++) { const d = await demandeN(n); if (d && statuts.includes(d.statut)) return d; await new Promise(r => setTimeout(r, 250)); } return demandeN(n); };
const numero = r => Number(String(r.demande || (r.message || '').match(/Q(\d+)/)?.[0] || '').replace('Q', ''));

try {
  await demarrer();
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const coord = (await f('/api/projects/jacquard')).coordinateur;
  const p1 = (await f('/api/projects', { method: 'POST', body: { name: 'Jetable un', rediger: false } })).project;
  const p2 = (await f('/api/projects', { method: 'POST', body: { name: 'Jetable deux', rediger: false } })).project;

  // 1. Dépôt : rend la main tout de suite, avec le numéro et la consigne de ne pas refaire.
  const r1 = await agent('gerer_projet', { projet: p1.id, action: 'supprimer' }, coord.id);
  const q1 = numero(r1);
  check('Supprimer un projet : réponse immédiate (< 2 s), sans attendre l’utilisateur', r1._code === 200 && r1.en_attente && r1._ms < 2000, JSON.stringify(r1));
  check('La réponse donne le numéro et dit de ne pas refaire', q1 > 0 && /NE REFAIS PAS/.test(r1.info || ''), r1.info);
  check('Rien n’est fait avant la validation', (await f(`/api/projects/${p1.id}`)).project?.archive !== 1);
  const d1 = await demandeN(q1);
  check('La demande est dans « En attente de toi » (action figée, différée)', d1?.statut === 'ouverte' && d1.differee === 1 && d1.type === 'suppression' && d1.detail?.outil === 'projet', JSON.stringify(d1));
  check('Plus de carte bloquante (aucun accord en mémoire)', (await f('/api/permissions')).length === 0);
  const fil1 = await f(`/api/threads/${coord.id}`);
  const ligne = fil1.messages.find(m => m.role === 'evenement' && /Accord demandé/.test(m.content));
  check('Ligne compacte « Accord demandé … → En attente de toi » dans le fil', !!ligne && (typeof ligne.meta === 'string' ? JSON.parse(ligne.meta) : ligne.meta)?.accord?.id === q1, JSON.stringify(ligne));

  // 2. La même action redemandée : pas de doublon.
  const r1b = await agent('gerer_projet', { projet: p1.id, action: 'supprimer' }, coord.id);
  check('Même action redemandée : même numéro, pas de doublon', numero(r1b) === q1 && /DÉJÀ en attente/.test(r1b.info || ''), r1b.info);

  // 3. Validation : exécution par le serveur, une seule fois.
  const v1 = await f(`/api/demandes/${q1}`, { method: 'POST', body: { decision: 'oui' } });
  const v1b = await f(`/api/demandes/${q1}`, { method: 'POST', body: { decision: 'oui' } });
  check('Valider : accepté, exécution lancée', v1._code === 200 && ['en_cours', 'executee'].includes(v1.statut), JSON.stringify(v1));
  check('Deuxième clic : refusé (déjà traitée), pas de double exécution', v1b._code === 409, JSON.stringify(v1b));
  const d1f = await attendreStatut(q1, ['executee', 'echec']);
  check('Demande passée à « exécutée »', d1f?.statut === 'executee', JSON.stringify(d1f));
  const apres = (await f(`/api/projects/${p1.id}`)).project;
  check('Projet supprimé = corbeille (archivé, marqué)', apres?.archive === 1 && apres.name.startsWith('🗑'), JSON.stringify(apres));
  const fil1b = await f(`/api/threads/${coord.id}`);
  check('Résultat écrit dans le fil d’origine pour l’agent', fil1b.messages.some(m => m.role === 'user' && m.author === 'jacquard' && new RegExp(`Q${q1} validée par l’utilisateur et EXÉCUTÉE`).test(m.content)));

  // 4. Refus : l'agent est prévenu, rien n'est fait.
  const r2 = await agent('gerer_projet', { projet: p2.id, action: 'supprimer' }, coord.id);
  const q2 = numero(r2);
  const n2 = await f(`/api/demandes/${q2}`, { method: 'POST', body: { decision: 'non' } });
  check('Refuser : accepté', n2._code === 200 && n2.statut === 'refusee', JSON.stringify(n2));
  check('Projet refusé : intact', (await f(`/api/projects/${p2.id}`)).project?.archive !== 1);
  check('L’agent est prévenu du refus', (await f(`/api/threads/${coord.id}`)).messages.some(m => m.role === 'user' && new RegExp(`Q${q2} REFUSÉE`).test(m.content)));

  // 5. Outil natif de Claude Code (permission demandée par le garde) : figé, puis rejoué par le serveur via le garde.
  const dossier = (await f('/api/projects/jacquard')).project?.dossier || null;
  const rb = await agent('permission', { tool_name: 'Bash', input: { command: 'echo bonjour-accord > preuve-accord.txt' }, tool_use_id: 'toolu_test_1' }, coord.id);
  const qb = numero(rb);
  check('Permission native : refus immédiat avec le numéro (l’agent continue)', rb._code === 200 && rb.behavior === 'deny' && qb > 0 && rb._ms < 2000, JSON.stringify(rb));
  await f(`/api/demandes/${qb}`, { method: 'POST', body: { decision: 'oui' } });
  const dbf = await attendreStatut(qb, ['executee', 'echec'], 30);
  check('Commande validée : exécutée par le serveur', dbf?.statut === 'executee', JSON.stringify(dbf?.reponse));
  console.log('      →', dbf?.reponse);
  const dbCheck = new DatabaseSync(join(dir, 'jacquard.db'));
  dbCheck.exec('PRAGMA busy_timeout = 5000');
  const rows = dbCheck.prepare(`SELECT content FROM messages WHERE thread_id = ? AND role = 'user' AND content LIKE ?`).all(coord.id, `%Q${qb}%EXÉCUTÉE%`);
  dbCheck.close();
  check('La sortie de la commande revient dans le fil', rows.length === 1, JSON.stringify(rows));
  void dossier;

  // 6. Une action que le garde interdit de toute façon (même validée) : refusée tout de suite, AUCUNE demande déposée
  // (29/11 : Q22 demandait à l’utilisateur un curl que le garde refusait à l'exécution).
  const avant6 = (await f('/api/demandes')).filter(d => d.statut === 'ouverte').length;
  const ri = await agent('permission', { tool_name: 'Write', input: { file_path: join(homedir(), '.ssh', 'jacquard-test-accords'), content: 'x' }, tool_use_id: 'toolu_test_2' }, coord.id);
  check('Interdite de toute façon : refus immédiat, sans numéro ni demande déposée, rien d’écrit', ri.behavior === 'deny' && /Refusé par le garde/.test(ri.message || '') && /aucune demande/.test(ri.message || '') && !/Q\d+/.test(ri.message || '') && (await f('/api/demandes')).filter(d => d.statut === 'ouverte').length === avant6 && !existsSync(join(homedir(), '.ssh', 'jacquard-test-accords')), JSON.stringify(ri));
  console.log('      →', ri.message);

  // 7. Accord ponctuel (outil que le serveur ne rejoue pas) : l'agent refait l'action, elle passe une seule fois.
  const rw = await agent('permission', { tool_name: 'WebFetch', input: { url: 'https://example.org/', prompt: 'résume' }, tool_use_id: 'toolu_test_3' }, coord.id);
  const qw = numero(rw);
  const vw = await f(`/api/demandes/${qw}`, { method: 'POST', body: { decision: 'oui' } });
  check('Accord ponctuel : validé, l’agent refera l’action', vw.statut === 'validee', JSON.stringify(vw));
  const rw2 = await agent('permission', { tool_name: 'WebFetch', input: { url: 'https://example.org/', prompt: 'résume' }, tool_use_id: 'toolu_test_4' }, coord.id);
  check('L’action refaite passe sans redemande', rw2.behavior === 'allow', JSON.stringify(rw2));
  const rw3 = await agent('permission', { tool_name: 'WebFetch', input: { url: 'https://example.org/', prompt: 'résume' }, tool_use_id: 'toolu_test_5' }, coord.id);
  check('… une seule fois (la suivante redemande)', rw3.behavior === 'deny' && numero(rw3) !== qw, JSON.stringify(rw3));

  // 8. Question qui bloque vraiment l'agent (irrémédiable, lot E) : dans le panneau, l'agent finit son tour.
  // Réversible (« Quelle base ? ») : même avec attendre, l'agent continue sur l'option recommandée (lot E, règle des projets Claude Code).
  const rcr = await agent('choix', { question: 'Quelle base ?', options: [{ titre: 'SQLite' }, { titre: 'Postgres' }], recommande: 1, attendre: true }, coord.id);
  check('Question réversible avec « attendre » : l’agent continue sur l’option recommandée', rcr.continue_sur === 1 && !/termine ton tour/.test(rcr.info || ''), JSON.stringify(rcr));
  const rc = await agent('choix', { question: 'Quelle base pour la mise en service ?', options: [{ titre: 'SQLite' }, { titre: 'Postgres' }], recommande: 1, attendre: true, irremediable: true }, coord.id);
  check('Question « attendre » : dans En attente de toi, l’agent finit son tour', rc.en_attente && /termine ton tour/.test(rc.info || '') && (await f('/api/demandes')).some(d => d.type === 'choix' && d.statut === 'ouverte'), JSON.stringify(rc));

  // 9. Persistance au redémarrage, exécution interrompue jamais rejouée, expiration.
  const r3 = await agent('gerer_projet', { projet: p2.id, action: 'supprimer' }, coord.id);
  const q3 = numero(r3);
  // Classement de master (26/11) : archiver est réversible → sans demande en mode classique ; en mode Demander, il en
  // faut une (c'est elle qui sert à vérifier l'expiration).
  const t4 = await agent('gerer_projet', { projet: p2.id, action: 'desarchiver' }, coord.id);
  check('Mode classique : une action réversible (désarchiver) passe sans demande', t4._code === 200 && !t4.en_attente, JSON.stringify(t4));
  // Garde v2 (30/11) : le mode Demander devient Auto ; c'est en Lecture seule (plan) qu'archiver dépose une demande.
  await f(`/api/threads/${coord.id}`, { method: 'PATCH', body: { permissions: 'plan' } });
  const r4 = await agent('gerer_projet', { projet: p2.id, action: 'archiver' }, coord.id);
  await f(`/api/threads/${coord.id}`, { method: 'PATCH', body: { permissions: 'classique' } });
  const q4 = numero(r4);
  check('Lecture seule : archiver dépose une demande', r4.en_attente && q4 > 0, JSON.stringify(r4));
  await arreter();
  {
    const b = new DatabaseSync(join(dir, 'jacquard.db'));
    b.exec('PRAGMA busy_timeout = 5000');
    const det = JSON.parse(b.prepare(`SELECT detail FROM demandes WHERE id = ?`).get(q4).detail); det.expire_le = new Date(Date.now() - 1000).toISOString();
    b.prepare(`UPDATE demandes SET detail = ? WHERE id = ?`).run(JSON.stringify(det), q4);
    b.prepare(`UPDATE demandes SET statut = 'en_cours' WHERE id = ?`).run(qb); // une exécution « interrompue » par l'arrêt
    b.close();
  }
  await demarrer();
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', phrase: 'phrase de test longue' } });
  check('Après redémarrage : la demande en attente est toujours là', (await demandeN(q3))?.statut === 'ouverte');
  check('Après redémarrage : exécution interrompue → échec, non rejouée', (await demandeN(qb))?.statut === 'echec');
  check('Expiration : la demande trop vieille est close « expirée »', (await demandeN(q4))?.statut === 'expiree');
  const v3 = await f(`/api/demandes/${q3}`, { method: 'POST', body: { decision: 'oui' } });
  check('Validation après redémarrage : exécutée', v3._code === 200 && (await attendreStatut(q3, ['executee', 'echec']))?.statut === 'executee', JSON.stringify(v3));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { await arreter(); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
