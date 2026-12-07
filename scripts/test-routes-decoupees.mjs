// Découpage de server/index.mjs (30/11) : les routes sorties dans des modules répondent EXACTEMENT comme avant
// (codes, corps, routes voisines intactes). Instance isolée, sans modèle. Sert de garde-fou à chaque étape du découpage.
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-routes-'));
const PORT = '7784', B = `http://127.0.0.1:${PORT}`;
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: PORT }, stdio: 'ignore' });
let ok = 0, ko = 0, cookie = '';
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const f = async (p, { method = 'GET', body } = {}) => {
  const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
  return { status: r.status, j, t, type: r.headers.get('content-type') || '' };
};
try {
  await attendreServeur(B + '/api/login/etat');
  const sans = await f('/api/images');
  check('Sans connexion : refusé avant les routes découpées', sans.status === 401 || sans.status === 403, sans.status);
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });

  // ----- Étape 1 : images -----
  const l = await f('/api/images');
  check('GET /api/images : 200 et liste vide', l.status === 200 && Array.isArray(l.j?.images) && l.j.images.length === 0, l.t.slice(0, 200));
  const lf = await f('/api/images?favoris=1&limite=5');
  check('GET /api/images (filtres) : 200', lf.status === 200 && Array.isArray(lf.j?.images));
  const fo = await f('/api/images/fournisseurs');
  check('GET /api/images/fournisseurs : 200, fournisseurs et dossier', fo.status === 200 && Array.isArray(fo.j?.fournisseurs) && 'dossier' in (fo.j || {}), fo.t.slice(0, 200));
  const fi = await f('/api/images/inconnue/fichier');
  check('GET /api/images/<id>/fichier inconnu : 404 « image introuvable »', fi.status === 404 && fi.j?.error === 'image introuvable', fi.t);
  const pa = await f('/api/images/inconnue', { method: 'PATCH', body: { favori: true } });
  check('PATCH /api/images/<id> inconnu : 404', pa.status === 404 && pa.j?.error === 'image introuvable', pa.t);
  const po = await f('/api/images', { method: 'POST', body: {} });
  check('POST /api/images sans description : 400 avec un message', po.status === 400 && !!po.j?.error, po.t.slice(0, 200));
  const autre = await f('/api/images/inconnue', { method: 'DELETE' });
  check('Méthode non prévue sur /api/images/<id> : pas traitée par le module (suite des routes)', autre.status !== 200 || !autre.j?.images, `${autre.status} ${autre.t.slice(0, 120)}`);

  // ----- Étape 2 : conversations archivées -----
  const ac = await f('/api/archives-conv');
  check('GET /api/archives-conv sans Brut configuré : 503 et message clair', ac.status === 503 && /Brut/.test(ac.j?.error || ''), ac.t.slice(0, 200));
  const acp = await f('/api/archives-conv', { method: 'POST', body: {} });
  check('POST /api/archives-conv : 405 lecture seule', acp.status === 405 && acp.j?.error === 'lecture seule', acp.t);
  const acf = await f('/api/archives-conv/fil?cle=x');
  check('GET /api/archives-conv/fil sans Brut : 503', acf.status === 503, acf.t.slice(0, 120));

  // ----- Étape 3 : versions et mises à jour (mêmes codes et mêmes clés que le code d'avant, sondés le 30/11) -----
  const ve = await f('/api/versions');
  check('GET /api/versions : 200 (version, suivante, tags…)', ve.status === 200 && ['branche_principale', 'suivante', 'tags', 'version'].every(k => k in (ve.j || {})), ve.t.slice(0, 200));
  const ds = await f('/api/versions/diff-securite');
  check('GET /api/versions/diff-securite : 200, diff et empreinte de 16 caractères', ds.status === 200 && 'diff' in (ds.j || {}) && /^[0-9a-f]{16}$/.test(ds.j?.empreinte || ''), ds.t.slice(0, 200));
  const vt = await f('/api/versions/tache');
  check('GET /api/versions/tache : 200', vt.status === 200 && vt.j && typeof vt.j === 'object');
  const mj = await f('/api/mises-a-jour');
  check('GET /api/mises-a-jour : 200 avec auto et occupee', mj.status === 200 && 'auto' in (mj.j || {}) && 'occupee' in (mj.j || {}), mj.t.slice(0, 200));
  const pm = await f('/api/mises-a-jour/promotion');
  check('GET /api/mises-a-jour/promotion : 200', pm.status === 200);
  const sansConf = await f('/api/mises-a-jour/deployer', { method: 'POST', body: {} });
  check('POST /api/mises-a-jour/deployer sans confirmation : 400 « confirmation manquante »', sansConf.status === 400 && sansConf.j?.error === 'confirmation manquante', sansConf.t.slice(0, 200));
  const inc = await f('/api/mises-a-jour/inconnue');
  check('Route inconnue sous /api/mises-a-jour : pas traitée par le module (suite des routes)', inc.status === 404 || inc.status === 200 ? !('auto' in (inc.j || {})) : true, `${inc.status} ${inc.t.slice(0, 120)}`);
  const le = await f('/api/lecons');
  check('Route voisine /api/lecons (juste après le module) : intacte', le.status === 200 && Array.isArray(le.j), le.t.slice(0, 120));

  // ----- Étape 4 : notifications du téléphone et préférences -----
  const pu = await f('/api/push');
  check('GET /api/push : 200, clé publique, abonnements, appareils', pu.status === 200 && 'cle' in (pu.j || {}) && Array.isArray(pu.j?.appareils) && 'fin_apres_s' in (pu.j || {}), pu.t.slice(0, 200));
  const pj = await f('/api/push/journal');
  check('GET /api/push/journal : 200', pj.status === 200);
  const pmal = await f('/api/push', { method: 'POST', body: { abonnement: {} } });
  check('POST /api/push avec un abonnement invalide : 400', pmal.status === 400 && !!pmal.j?.error, pmal.t.slice(0, 200));
  const de = await f('/api/moi/dernier', { method: 'PUT', body: { thread_id: 'inconnu' } });
  check('PUT /api/moi/dernier sur un fil inconnu : 404', de.status === 404 && de.j?.error === 'fil introuvable', de.t);
  const pr0 = (await f('/api/projects')).j || [];
  const fil = pr0.length ? (await f('/api/threads', { method: 'POST', body: { project_id: 'jacquard' } })).j : null;
  if (fil?.id) {
    const de2 = await f('/api/moi/dernier', { method: 'PUT', body: { thread_id: fil.id } });
    const de3 = await f('/api/moi/dernier');
    check('Dernier fil : enregistré puis relu', de2.status === 200 && de3.status === 200 && de3.j?.thread_id === fil.id, de3.t.slice(0, 200));
  }
  const or = await f('/api/moi/ordre');
  check('GET /api/moi/ordre : 200', or.status === 200, or.t.slice(0, 120));
  const moiAutre = await f('/api/moi/autre');
  check('Route inconnue sous /api/moi/ : pas traitée par le module', moiAutre.status !== 200 || !('thread_id' in (moiAutre.j || {})), `${moiAutre.status}`);

  // ----- Étape 5 : exécuteur PC -----
  const pc0 = await f('/api/pc');
  check('GET /api/pc : 200, pas associé', pc0.status === 200 && pc0.j?.associe === false && 'capacites' in (pc0.j || {}), pc0.t.slice(0, 200));
  const sansJeton = await f('/api/pc/travail');
  check('GET /api/pc/travail sans jeton : 403', sansJeton.status === 403 && /jeton du PC/.test(sansJeton.j?.error || ''), sansJeton.t);
  const as = await f('/api/pc/associer', { method: 'POST' });
  check('POST /api/pc/associer (phrase récente) : jeton rendu une fois', as.status === 200 && (as.j?.jeton || '').length > 30, as.t.slice(0, 80));
  const pcf = (pth, method = 'GET', body) => fetch(B + pth, { method, headers: { 'content-type': 'application/json', 'x-pc-jeton': as.j?.jeton || '', 'x-pc-os': 'ubuntu', 'x-pc-capacites': 'bash,powershell', cookie }, body: body && JSON.stringify(body) }).then(async r => ({ status: r.status, j: await r.json().catch(() => null) }));
  const tr = await pcf('/api/pc/travail');
  check('GET /api/pc/travail avec le jeton : 200 (rien à faire)', tr.status === 200, JSON.stringify(tr).slice(0, 200));
  const pc1 = await f('/api/pc');
  check('… le PC est vu associé, en ligne, sous Ubuntu, avec ses capacités', pc1.j?.associe === true && pc1.j?.en_ligne === true && pc1.j?.os === 'ubuntu' && pc1.j?.capacites?.join() === 'bash,powershell', pc1.t.slice(0, 200));
  const tri = await pcf('/api/pc/travail/inconnu');
  check('Route inconnue sous /api/pc/travail : 404', tri.status === 404 && tri.j?.error === 'route inconnue', JSON.stringify(tri));
  const cmds = await f('/api/pc/commandes?thread_id=inconnu');
  check('GET /api/pc/commandes sur un fil inconnu : 404', cmds.status === 404, cmds.t);
  const dis = await f('/api/pc', { method: 'DELETE' });
  const pc2 = await f('/api/pc');
  check('DELETE /api/pc : dissocié', dis.status === 200 && pc2.j?.associe === false, pc2.t.slice(0, 120));
  const tr2 = await pcf('/api/pc/travail');
  check('… l’ancien jeton est refusé', tr2.status === 403, JSON.stringify(tr2));

  // Routes voisines (avant et après les modules) toujours servies par index.mjs.
  const moi = await f('/api/moi');
  check('Route voisine /api/moi : intacte', moi.status === 200 && moi.j?.id === 'proprio', moi.t.slice(0, 120));
  const sante = await f('/api/sante');
  check('Route voisine /api/sante : intacte', sante.status === 200 && sante.j?.ok === true, sante.t.slice(0, 120));
  const pr = await f('/api/projects');
  check('Route voisine /api/projects : intacte', pr.status === 200 && Array.isArray(pr.j), pr.t.slice(0, 120));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { srv.kill(); await new Promise(r => setTimeout(r, 800)); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
