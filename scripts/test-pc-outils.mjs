// Contrôle du PC (lot 3, 30/11) : l'appli du PC ouvre, récupère, dépose SEULEMENT dans les dossiers permis par l’utilisateur,
// jamais dans une zone protégée, jamais d'écrasement, jamais Administratif (NAS simulé par un fetch de test).
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { creerExecuteur } = require('../electron/executeur-pc.cjs');

let ok = 0, ko = 0;
const vrai = (c, m, i = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, i); } };
const base = mkdtempSync(join(tmpdir(), 'jacquard-pcoutils-'));
const projets = join(base, 'Projets'), dehors = join(base, 'Ailleurs'), admin = join(projets, 'Administratif');
for (const d of [projets, dehors, admin, join(projets, 'docs')]) mkdirSync(d, { recursive: true });
writeFileSync(join(projets, 'docs', 'rapport.pdf'), 'PDF-ESSAI'); writeFileSync(join(dehors, 'secret.txt'), 'non');
writeFileSync(join(projets, 'docs', 'note.md'), 'ancien'); writeFileSync(join(base, 'jeton'), 'j');

async function lancer(job) {
  const res = { fichiers: [], fin: null };
  let donne = false;
  const reponse = (obj, ok2 = true) => ({ ok: ok2, status: ok2 ? 200 : 404, json: async () => obj, arrayBuffer: async () => Buffer.from('DEPOT-ESSAI') });
  const fetchTest = async (url, opt = {}) => {
    const u = new URL(url);
    if (u.pathname === '/api/pc/travail' && (opt.method || 'GET') === 'GET') { if (donne) { await new Promise(r => setTimeout(r, 50)); return reponse({}); } donne = true; return reponse({ id: 7, mode: 'executer', origine: 'pc_outil', action: 'pcoutil', acces: { preset: 'projets', dossiers: [] }, ...job }); }
    if (u.pathname === '/api/pc/travail/7/fichier') { res.fichiers.push({ nom: u.searchParams.get('nom'), octets: String(opt.body) }); return reponse({ ok: true }); }
    if (u.pathname === '/api/pc/travail/7/depot') return reponse({});
    if (u.pathname === '/api/pc/travail/7') { res.fin = JSON.parse(opt.body); return reponse({}); }
    return reponse({}, false);
  };
  const ex = creerExecuteur({ origin: 'http://nas.test', jetonFichier: join(base, 'jeton'), racine: projets, root: base, node: process.execPath, journal: join(base, 'j.jsonl'), plateforme: 'linux', fetch: fetchTest });
  ex.demarrer();
  for (let i = 0; i < 100 && !res.fin; i++) await new Promise(r => setTimeout(r, 50));
  ex.arreter();
  let s = {}; try { s = JSON.parse(res.fin?.sortie || '{}'); } catch {}
  return { ...res, s, code: res.fin?.code };
}

try {
  let r = await lancer({ outil: 'recuperer', params: { chemin: join(projets, 'docs', 'rapport.pdf') } });
  vrai(r.code === 0 && r.fichiers[0]?.nom === 'rapport.pdf' && r.fichiers[0].octets === 'PDF-ESSAI', 'récupérer un fichier de Projets : envoyé au NAS', JSON.stringify(r.s));
  r = await lancer({ outil: 'recuperer', params: { chemin: join(dehors, 'secret.txt') } });
  vrai(r.code === 1 && !r.fichiers.length && /non permis/.test(r.s.erreur), 'récupérer hors des dossiers permis : refusé sur le PC', JSON.stringify(r.s));
  r = await lancer({ outil: 'recuperer', params: { chemin: join(projets, 'docs') } });
  vrai(r.code === 1 && /dossier/.test(r.s.erreur), 'récupérer un dossier : refusé');
  r = await lancer({ outil: 'deposer', params: { vers: join(projets, 'docs'), nom: 'note.md' } });
  vrai(r.code === 0 && /note-2\.md$/.test(r.s.depose) && readFileSync(join(projets, 'docs', 'note.md'), 'utf8') === 'ancien' && readFileSync(join(projets, 'docs', 'note-2.md'), 'utf8') === 'DEPOT-ESSAI', 'déposer : jamais d’écrasement (note-2.md)', JSON.stringify(r.s));
  r = await lancer({ outil: 'deposer', params: { vers: admin, nom: 'x.pdf' } });
  vrai(r.code === 1 && /Administratif/.test(r.s.erreur) && !existsSync(join(admin, 'x.pdf')), 'déposer dans Administratif : refusé', JSON.stringify(r.s));
  r = await lancer({ outil: 'deposer', params: { vers: dehors, nom: 'x.txt' } });
  vrai(r.code === 1 && !existsSync(join(dehors, 'x.txt')), 'déposer hors des dossiers permis : refusé');
  r = await lancer({ outil: 'ouvrir', params: { appli: 'cmd' } });
  vrai(r.code === 1 && /hors de la liste/.test(r.s.erreur), 'ouvrir une appli hors de la liste : refusé');
  r = await lancer({ outil: 'ouvrir', params: { chemin: join(dehors, 'secret.txt') } });
  vrai(r.code === 1 && /non permis/.test(r.s.erreur), 'ouvrir hors des dossiers permis : refusé');
  r = await lancer({ outil: 'recuperer', params: { chemin: join(projets, 'docs', 'rapport.pdf') }, acces: { preset: 'aucun' } });
  vrai(r.code === 1 && /coupé/.test(r.s.erreur), 'accès au PC « Aucun » : tout refusé', JSON.stringify(r.s));
} finally { rmSync(base, { recursive: true, force: true }); }
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
