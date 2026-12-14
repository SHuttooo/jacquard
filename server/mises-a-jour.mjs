// Mises à jour de Jacquard (banc A21 « entretien ») : une file d'intégration, UN déploiement groupé, un retour arrière
// en un clic, des notes de version claires, et pas de redémarrage quand seuls l'interface ou la config ont changé.
//
//   File d'intégration : branches fusionnées une à une dans « integration » (copie séparée data/integration, partie de
//     next), tests après chaque fusion ; une branche en conflit ou rouge est écartée avec sa raison.
//   Déploiement : la version en service (branche principale, dossier racine) avance d'un coup ; l'ancienne est gardée
//     (réf. git refs/jacquard/deploiements/<id>/avant + copie cohérente de jacquard.db) ; notes de version écrites
//     (docs/versions/, CHANGELOG.md) ; décision : rien / à chaud / un redémarrage.
//   Retour arrière : revient au commit d'avant le dernier déploiement (et, sur demande, à la base d'avant).
//
// Tout l'état vit dans data/deploiements/ (hors git) : historique.json, file.json, sauvegardes/.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, renameSync, accessSync, symlinkSync, constants as FS } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import YAML from 'yaml';

// ---------- Règles pures (testées seules) ----------

// Fichiers qui définissent la sécurité : toute modification exige une relecture explicite avant le déploiement.
export const SECU = /^(server\/(garde|securite|index|runner|mcp|versions|mises-a-jour)\.mjs|server\/providers\/|config\/(regles|protege)\.yaml|electron\/|plugin\/)/;
// Montés en lecture seule dans le conteneur (deploy/nas/docker-compose.yml) : git ne peut pas les remplacer de
// l'intérieur. Un déploiement qui les touche se fait depuis l'hôte (deploy/nas/maj.sh).
export const MONTES_LECTURE_SEULE = ['server/garde.mjs', 'config/protege.yaml', 'server/journal-service.mjs', 'server/journal-externe.mjs'];
// Clés de config/jacquard.yaml lues à chaque usage (rechargeables à chaud). Toutes les autres sont prises au démarrage.
export const CLES_A_CHAUD = ['langue', 'moteur_principal', 
  'notifications', 'hotes_autorises', 'mises_a_jour',
  'preuve', 'compaction', 'fin', 'relances_auto', 'modele_fond', 'quota_seuils',
];

// Classe les fichiers changés entre deux versions : ce qu'il faut faire pour que le changement prenne effet.
//   rien        : docs, tests, notes (aucun effet sur le service)
//   chaud       : interface (web/), config relue à chaque usage → rechargées sans redémarrer
//   redemarrage : code serveur, dépendances, clés de jacquard.yaml prises au démarrage
//   hote        : image ou compose du NAS → reconstruire le conteneur depuis l'hôte (signalé, jamais fait d'ici)
export function classerChangements(fichiers, { jacquardAvant = null, jacquardApres = null } = {}) {
  const r = { rien: [], chaud: [], redemarrage: [], hote: [], raisons: [] };
  for (const f of fichiers) {
    if (/^deploy\/nas\/(Dockerfile|docker-compose\.yml)$/.test(f)) { r.hote.push(f); continue; }
    if (/^(docs\/|test\/|README\.md$|CHANGELOG\.md$|scripts\/(test-|mesure-|demo)|prompts\/.*\.md$|deploy\/)/.test(f) || /\.md$/.test(f) && !f.startsWith('web/')) { r.rien.push(f); continue; }
    if (f.startsWith('web/')) { r.chaud.push(f); continue; }
    if (/^config\/(regles|fournisseurs|routines|protege)\.yaml$/.test(f) || f.startsWith('config/gabarits/')) { r.chaud.push(f); continue; }
    if (f === 'config/jacquard.yaml') {
      const cles = clesChangees(jacquardAvant, jacquardApres);
      const lentes = cles.filter(k => !CLES_A_CHAUD.includes(k));
      if (lentes.length) { r.redemarrage.push(f); r.raisons.push(`jacquard.yaml : ${lentes.join(', ')} (lu au démarrage)`); } else r.chaud.push(f);
      continue;
    }
    r.redemarrage.push(f);
  }
  if (r.redemarrage.length && !r.raisons.length) r.raisons.push(`code du serveur : ${r.redemarrage.slice(0, 4).join(', ')}${r.redemarrage.length > 4 ? '…' : ''}`);
  r.decision = r.redemarrage.length ? 'redemarrage' : r.chaud.length ? 'chaud' : 'aucun';
  return r;
}

export function clesChangees(a, b) {
  let A = {}, B = {};
  try { A = (typeof a === 'string' ? YAML.parse(a) : a) || {}; } catch {}
  try { B = (typeof b === 'string' ? YAML.parse(b) : b) || {}; } catch {}
  return [...new Set([...Object.keys(A), ...Object.keys(B)])].filter(k => JSON.stringify(A[k]) !== JSON.stringify(B[k]));
}

// Thèmes des notes de version : d'abord le préfixe « Thème : » des commits, sinon des mots-clés.
const THEMES = [
  [/mobil|pwa|push|téléphone|notification/i, 'Mobilité et notifications'],
  [/orchestr|coordinat|délégation|sous-fil|workflow/i, 'Orchestration des agents'],
  [/archive|conversation|export/i, 'Archives des conversations'],
  [/sécurité|garde|accord|permission|confirmation|phrase|secret/i, 'Sécurité et accords'],
  [/dictée|whisper|vocal|voix/i, 'Dictée'],
  [/mise à jour|mises à jour|déploi|retour arrière|version|changelog/i, 'Mises à jour'],
  [/rangement|données|nas\b|dossier|racine|portabilit/i, 'Données et rangement'],
  [/contexte|coût|token|quota|usage|abonnement/i, 'Coûts et contexte'],
  [/apprentissage|leçon|mémoire|compétence/i, 'Apprentissage'],
  [/interface|écran|ctrl|bouton|réglages|affich|carte|style|thème/i, 'Interface'],
  [/test|banc/i, 'Tests'],
];
export function themeDe(sujet) {
  const s = String(sujet || '');
  const pre = s.match(/^([^:]{2,40}?)\s*:\s/);
  for (const [re, nom] of THEMES) if (re.test(pre ? pre[1] : '')) return nom;
  for (const [re, nom] of THEMES) if (re.test(s)) return nom;
  return 'Divers';
}
const IGNORES = /^(Merge |Sauvegarde avant|Notes de version|next : ignorer|Partie hors noyau|Noyau N\d|Fusion de |Intégration de |Déploiement \d)/;
const propre = s => { const t = String(s).replace(/^[^:]{2,40}?\s*:\s+/, '').trim(); return (t.charAt(0).toUpperCase() + t.slice(1)).slice(0, 240); };

// Notes de version en français simple, regroupées par thème. commits : [{ h, s }] (plus récent d'abord).
export function notesDeVersion(commits, { titre = 'Mise à jour', de = '', vers = '', note = '', branches = [], ecartees = [], decision = '' } = {}) {
  const utiles = commits.filter(c => c.s && !IGNORES.test(c.s));
  const groupes = new Map();
  for (const c of utiles.slice().reverse()) { const t = themeDe(c.s); if (!groupes.has(t)) groupes.set(t, []); groupes.get(t).push(c); }
  const ordre = [...groupes.keys()].sort((a, b) => (a === 'Divers') - (b === 'Divers') || (a === 'Tests') - (b === 'Tests') || groupes.get(b).length - groupes.get(a).length);
  const L = [`## ${titre}`, ''];
  if (de || vers) L.push(`Version ${String(de).slice(0, 8)} → ${String(vers).slice(0, 8)} · ${utiles.length} changement(s)${decision ? ` · ${decision === 'redemarrage' ? 'un redémarrage' : decision === 'chaud' ? 'sans redémarrage' : 'aucun effet sur le service'}` : ''}`, '');
  if (note) L.push(`> ${note}`, '');
  if (branches.length) L.push(`Branches intégrées : ${branches.map(b => `\`${b}\``).join(', ')}`, '');
  if (ecartees.length) L.push(`Branches écartées : ${ecartees.map(e => `\`${e.branche}\` (${e.raison})`).join(', ')}`, '');
  for (const t of ordre) { L.push(`### ${t}`, ''); for (const c of groupes.get(t)) L.push(`- ${propre(c.s)} (\`${c.h.slice(0, 7)}\`)`); L.push(''); }
  if (!utiles.length) L.push('Aucun changement visible (fusion seulement).', '');
  return L.join('\n');
}

// Empreinte du schéma de la base (tables, index, colonnes) : sait si un déploiement l'a changé.
export function empreinteSchema(dbPath) {
  if (!dbPath || !existsSync(dbPath)) return null;
  const d = new DatabaseSync(dbPath, { readOnly: true });
  try { return createHash('sha256').update(d.prepare(`SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name`).all().map(r => `${r.type}|${r.name}|${r.sql}`).join('\n')).digest('hex').slice(0, 16); }
  finally { d.close(); }
}
// Copie cohérente (même si le serveur écrit en même temps) : VACUUM INTO.
export function sauvegarderBase(dbPath, dest) {
  const d = new DatabaseSync(dbPath);
  try { d.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`); } finally { d.close(); }
  return dest;
}
// Restauration demandée par un retour arrière : faite au démarrage, AVANT que le serveur n'ouvre la base.
// La base actuelle est gardée à côté (jamais effacée).
export function restaurationEnAttente(dataDir, dbPath) {
  const f = join(dataDir, 'deploiements', 'restaurer.json');
  if (!existsSync(f)) return null;
  const { fichier, id } = JSON.parse(readFileSync(f, 'utf8'));
  const sv = join(dataDir, 'deploiements', 'sauvegardes'); mkdirSync(sv, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (const ext of ['', '-wal', '-shm']) if (existsSync(dbPath + ext)) renameSync(dbPath + ext, join(sv, `jacquard-avant-restauration-${stamp}.db${ext}`));
  copyFileSync(fichier, dbPath);
  renameSync(f, join(dataDir, 'deploiements', `restaure-${stamp}.json`));
  console.log(`Base restaurée depuis ${fichier} (retour arrière ${id}) ; l'ancienne est gardée dans ${sv}`);
  return { fichier, id };
}

// Noyau (liste « noyau » de config/protege.yaml, celle de la VERSION EN SERVICE) : jamais fusionné ni défait
// depuis le conteneur. Il passe par l'application séparée (phrase de l’utilisateur) et par l'hôte (deploy/nas/maj.sh).
// Valeur de secours si la version en service n'a pas encore de liste « noyau » (premier déploiement de cette porte).
const NOYAU_SECOURS = ['^server/garde\\.mjs$', '^config/(protege|regles)\\.yaml$'];
export function motifsNoyau(protegeYaml) {
  let liste = null;
  try { liste = (YAML.parse(String(protegeYaml || '')) || {}).noyau; } catch {}
  const src = Array.isArray(liste) && liste.length ? liste : NOYAU_SECOURS;
  // Le fichier qui déclare le noyau en fait toujours partie (il ne peut pas se libérer lui-même).
  return [...src, '^config/protege\\.yaml$'].map(m => { try { return new RegExp(m); } catch { return null; } }).filter(Boolean);
}
export function separerNoyau(fichiers, motifs) {
  const noyau = [], hors = [];
  for (const f of fichiers) (motifs.some(m => m.test(f)) ? noyau : hors).push(f);
  return { noyau, hors };
}

// ---------- Moteur ----------

export function createMisesAJour({ root, dataDir = join(root, 'data'), dbPath = null, getConfig = () => ({}), emit = () => {}, journal = () => {}, recharger = () => ({}) }) {
  const dir = join(dataDir, 'deploiements');
  const integDir = join(dataDir, 'integration');
  const SV = join(dir, 'sauvegardes');
  mkdirSync(SV, { recursive: true });
  const ID = ['-c', 'user.name=Jacquard', '-c', 'user.email=jacquard@localhost'];
  const git = (args, cwd = root) => execFileSync('git', [...ID, ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 }).trim();
  const tryGit = (args, cwd) => { try { return git(args, cwd); } catch { return ''; } };
  const lire = (f, d) => { try { return JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { return d; } };
  const ecrire = (f, v) => writeFileSync(join(dir, f), JSON.stringify(v, null, 1));
  const conf = () => ({ base: 'next', tests: ['npm test'], delai_tests_s: 900, notes: true, ...(getConfig().mises_a_jour || {}) });
  const principale = () => tryGit(['rev-parse', '--abbrev-ref', 'HEAD']) || 'master';
  const commitDe = r => tryGit(['rev-parse', '--verify', '--quiet', `${r}^{commit}`]);
  const sujet = h => tryGit(['log', '-1', '--format=%s', h]);
  const historique = () => lire('historique.json', []);
  const nouvelId = () => new Date().toISOString().replace(/\D/g, '').slice(0, 17);
  let enCours = null; // integration en cours (une seule à la fois)

  // Le changement s'applique-t-il sans redémarrer ? (lit jacquard.yaml des deux côtés)
  function classer(de, vers) {
    const fichiers = tryGit(['diff', '--name-only', de, vers]).split('\n').filter(Boolean);
    const show = (h) => tryGit(['show', `${h}:config/jacquard.yaml`]);
    return { fichiers, ...classerChangements(fichiers, { jacquardAvant: show(de), jacquardApres: show(vers) }) };
  }
  function diffSecurite(de, vers) {
    const files = tryGit(['diff', '--name-only', de, vers]).split('\n').filter(f => SECU.test(f));
    const diff = files.length ? tryGit(['diff', de, vers, '--', ...files]).slice(0, 200000) : '';
    return { fichiers: files, diff, empreinte: createHash('sha256').update(diff).digest('hex').slice(0, 16) };
  }
  // Fichiers montés en lecture seule touchés par ce changement : git ne pourra pas les écrire d'ici.
  function bloquesEnLecture(fichiers) {
    return fichiers.filter(f => MONTES_LECTURE_SEULE.includes(f)).filter(f => { const p = join(root, f); if (!existsSync(p)) return false; try { accessSync(p, FS.W_OK); return false; } catch { return true; } });
  }
  const noyauTouche = fichiers => separerNoyau(fichiers, motifsNoyau(tryGit(['show', 'HEAD:config/protege.yaml']))).noyau;
  function verifierPropre() {
    const sales = tryGit(['status', '--porcelain', '--untracked-files=no']).split('\n').filter(Boolean);
    if (sales.length) throw Object.assign(new Error(`la version en service a des fichiers modifiés à la main (${sales.slice(0, 5).map(l => l.slice(3)).join(', ')}) : enregistre-les ou annule-les d'abord`), { code: 409 });
  }

  // Branches candidates : locales et distantes (dont celles arrivées par un bundle) qui ont des commits absents de next.
  // perimee (29/11, retour de l’utilisateur) : déjà contenue dans la version en service (HEAD), ou plus vieille qu'elle (dernier
  // commit antérieur à celui en service) : l'écran ne l'annonce plus comme « prête », il la signale à part.
  function branches() {
    const base = conf().base;
    const headDate = tryGit(['log', '-1', '--format=%cI', 'HEAD']);
    const refs = tryGit(['for-each-ref', '--format=%(refname:short)|%(committerdate:iso8601)|%(subject)', 'refs/heads', 'refs/remotes']).split('\n').filter(Boolean);
    return refs.map(l => { const [nom, date, s] = l.split('|'); return { nom, date, sujet: s }; })
      .filter(b => !/(^|\/)HEAD$/.test(b.nom) && b.nom !== base && b.nom !== 'integration' && b.nom !== principale())
      .map(b => ({ ...b, en_avance: Number(tryGit(['rev-list', '--count', `${base}..${b.nom}`]) || 0) }))
      .filter(b => b.en_avance > 0)
      .map(b => {
        const contenue = isAncestor(b.nom, 'HEAD');
        const plus_vieille = !!headDate && !!b.date && new Date(b.date) < new Date(headDate);
        return { ...b, contenue, plus_vieille, perimee: contenue || plus_vieille };
      })
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }
  // Bundles déposés (le NAS n'a pas d'identifiants pour la forge) : leurs branches arrivent sous refs/remotes/bundle/.
  function importerBundle(fichier) {
    git(['bundle', 'verify', fichier]);
    git(['fetch', '--no-tags', fichier, '+refs/heads/*:refs/remotes/bundle/*']);
    return tryGit(['bundle', 'list-heads', fichier]).split('\n').filter(Boolean).map(l => 'bundle/' + l.split(' ')[1].replace(/^refs\/heads\//, ''));
  }

  // Lance une commande de test dans la copie d'intégration, sans bloquer le serveur.
  function lancerTests(cwd) {
    const { tests, delai_tests_s } = conf();
    return (async () => {
      for (const cmd of [].concat(tests || []).filter(Boolean)) {
        const r = await new Promise(ok => {
          const p = spawn(cmd, { cwd, shell: true, windowsHide: true, env: { ...process.env, JACQUARD_INTEGRATION: '1' } });
          let out = ''; const garde = s => { out = (out + s).slice(-20000); };
          p.stdout.on('data', garde); p.stderr.on('data', garde);
          const t = setTimeout(() => { p.kill('SIGKILL'); garde(`\n(délai de ${delai_tests_s} s dépassé)`); }, delai_tests_s * 1000);
          p.on('close', code => { clearTimeout(t); ok({ code, out }); });
          p.on('error', e => { clearTimeout(t); ok({ code: -1, out: e.message }); });
        });
        if (r.code !== 0) {
          const echecs = (r.out.match(/^.*(ÉCHEC|ERREUR|✗|Error).*$/gm) || []).slice(0, 4).map(s => s.trim().slice(0, 160));
          return { ok: false, commande: cmd, extrait: echecs.length ? echecs.join(' ; ') : r.out.trim().split('\n').slice(-3).join(' ').slice(0, 400) };
        }
      }
      return { ok: true };
    })();
  }

  function preparerCopie(base) {
    const baseC = commitDe(base);
    if (!baseC) throw Object.assign(new Error(`branche de départ introuvable : ${base}`), { code: 400 });
    if (!existsSync(join(integDir, '.git'))) {
      tryGit(['worktree', 'prune']);
      git(['worktree', 'add', '--force', '-B', 'integration', integDir, baseC]);
    } else {
      git(['checkout', '--force', '-B', 'integration', baseC], integDir);
      git(['clean', '-fdq', '-e', 'node_modules'], integDir);
    }
    // Les tests ont besoin des dépendances : lien vers celles de la version en service.
    const nm = join(integDir, 'node_modules');
    if (!existsSync(nm) && existsSync(join(root, 'node_modules'))) try { symlinkSync(join(root, 'node_modules'), nm, process.platform === 'win32' ? 'junction' : 'dir'); } catch {}
    return baseC;
  }

  // File d'intégration : renvoie tout de suite ; l'état avance dans file.json (et par l'événement « version »).
  function integrer({ branches: liste = [], base = conf().base, bundle = null, tests = true } = {}) {
    if (enCours) throw Object.assign(new Error('une intégration est déjà en cours'), { code: 409 });
    let noms = [...new Set([].concat(liste).map(String).map(s => s.trim()).filter(Boolean))];
    if (bundle) noms = [...new Set([...noms, ...importerBundle(bundle)])];
    if (!noms.length) throw Object.assign(new Error('aucune branche à intégrer'), { code: 400 });
    const baseC = preparerCopie(base);
    const etat = { id: nouvelId(), statut: 'en_cours', base, base_commit: baseC, debut: new Date().toISOString(), fin: null,
      branches: noms.map(nom => ({ nom, statut: 'en_attente', commit: commitDe(nom) || null, raison: null })), resultat: null };
    ecrire('file.json', etat);
    const maj = () => { ecrire('file.json', etat); emit({ type: 'version', partie: 'file', file: etat }); };
    enCours = (async () => {
      // Sans branche lisible : écartée tout de suite.
      for (const b of etat.branches) if (!b.commit) Object.assign(b, { statut: 'ecartee', raison: 'branche introuvable' });
      // Tests de départ : si next est déjà rouge, aucune branche ne peut être jugée.
      if (tests) {
        const t0 = await lancerTests(integDir);
        if (!t0.ok) { etat.statut = 'echec'; etat.erreur = `la base ${base} ne passe pas ses tests : ${t0.extrait}`; etat.fin = new Date().toISOString(); maj(); return; }
      }
      for (const b of etat.branches) {
        if (b.statut !== 'en_attente') continue;
        b.statut = 'en_cours'; b.debut = new Date().toISOString(); maj();
        const avant = git(['rev-parse', 'HEAD'], integDir);
        if (isAncestor(b.commit, avant)) { Object.assign(b, { statut: 'deja', raison: 'déjà contenue' }); maj(); continue; }
        try { git(['merge', '--no-ff', '--no-edit', '-m', `Intégration de ${b.nom}`, b.commit], integDir); }
        catch {
          const conflits = tryGit(['diff', '--name-only', '--diff-filter=U'], integDir).split('\n').filter(Boolean);
          tryGit(['merge', '--abort'], integDir); tryGit(['reset', '--hard', avant], integDir);
          Object.assign(b, { statut: 'ecartee', raison: `conflit${conflits.length ? ' : ' + conflits.slice(0, 5).join(', ') : ''}` }); maj(); continue;
        }
        if (tests) {
          const t = await lancerTests(integDir);
          if (!t.ok) { git(['reset', '--hard', avant], integDir); Object.assign(b, { statut: 'ecartee', raison: `tests rouges (${t.commande}) : ${t.extrait}` }); maj(); continue; }
        }
        Object.assign(b, { statut: 'integree', apres: git(['rev-parse', 'HEAD'], integDir), fin: new Date().toISOString() }); maj();
      }
      const fin = git(['rev-parse', 'HEAD'], integDir);
      const enService = git(['rev-parse', 'HEAD']);
      const c = classer(enService, fin);
      etat.resultat = { commit: fin, integrees: etat.branches.filter(b => b.statut === 'integree').map(b => b.nom), ecartees: etat.branches.filter(b => b.statut === 'ecartee').map(b => ({ branche: b.nom, raison: b.raison })),
        decision: c.decision, raisons: c.raisons, hote: c.hote, fichiers: c.fichiers.length, securite: diffSecurite(enService, fin).fichiers };
      etat.statut = etat.resultat.integrees.length ? 'pret' : 'vide'; etat.fin = new Date().toISOString(); maj();
    })().catch(e => { etat.statut = 'echec'; etat.erreur = e.message; etat.fin = new Date().toISOString(); maj(); }).finally(() => { enCours = null; });
    return etat;
  }
  const isAncestor = (a, b) => { try { git(['merge-base', '--is-ancestor', a, b]); return true; } catch { return false; } };
  const attendre = () => enCours || Promise.resolve();

  function ecrireNotes(rec, commits, extra) {
    const quand = new Date(rec.le);
    const titre = `Mise à jour du ${quand.toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'long', timeStyle: 'short' })}`;
    const md = notesDeVersion(commits, { titre, de: rec.avant, vers: rec.apres_code, note: rec.note, decision: rec.decision, ...extra });
    const nom = `docs/versions/${rec.id}.md`;
    mkdirSync(join(root, 'docs', 'versions'), { recursive: true });
    writeFileSync(join(root, nom), `# ${titre}\n\n${md.split('\n').slice(2).join('\n')}`, 'utf8');
    const cl = join(root, 'CHANGELOG.md');
    const ENTETE = '# Journal des changements de Jacquard\n\nLe plus récent en haut. Une page par déploiement dans docs/versions/.\n\n';
    const ancien = existsSync(cl) ? readFileSync(cl, 'utf8') : '';
    writeFileSync(cl, ENTETE + md + '\n' + (ancien.startsWith(ENTETE) ? ancien.slice(ENTETE.length) : ancien), 'utf8');
    git(['add', nom, 'CHANGELOG.md']);
    git(['commit', '-m', `Notes de version ${rec.id}`, '--', nom, 'CHANGELOG.md']);
    return { md, fichier: nom };
  }

  // Déploiement groupé : la version en service passe à « cible » (par défaut la branche d'intégration prête).
  function deployer({ cible = 'integration', note = '', par = 'proprio', relu = null, notesDe = null, notesSauf = [], notesSeul = [], lie_a = null, noyauPermis = false } = {}) {
    if (enCours) throw Object.assign(new Error('une intégration est en cours : attends qu\'elle soit finie'), { code: 409 });
    verifierPropre();
    const vers = commitDe(cible);
    if (!vers) throw Object.assign(new Error(`rien à déployer : ${cible} introuvable`), { code: 400 });
    const avant = git(['rev-parse', 'HEAD']);
    if (isAncestor(vers, avant)) throw Object.assign(new Error('déjà en service : rien de nouveau à déployer'), { code: 409 });
    const c = classer(avant, vers);
    const secu = diffSecurite(avant, vers);
    if (secu.fichiers.length && relu !== secu.empreinte) throw Object.assign(new Error('ce déploiement touche des fichiers de sécurité : relis leur diff puis coche « J\'ai relu »'), { code: 409, fichiers: secu.fichiers, empreinte: secu.empreinte });
    const nx = noyauTouche(c.fichiers);
    if (nx.length && !noyauPermis) throw Object.assign(new Error(`ce déploiement touche le noyau (${nx.join(', ')}) : il passe par « Appliquer », qui le sépare (application du noyau avec ta phrase, faite par l'hôte : deploy/nas/maj.sh noyau)`), { code: 409, hote: true, noyau: nx });
    const bloques = bloquesEnLecture(c.fichiers);
    if (bloques.length) throw Object.assign(new Error(`ce déploiement touche ${bloques.join(', ')}, monté(s) en lecture seule dans le conteneur : lance-le depuis le NAS avec deploy/nas/maj.sh deployer ${cible}`), { code: 409, hote: true });
    const id = nouvelId();
    const rec = { id, type: 'deploiement', lie_a, le: new Date().toISOString(), par, note: String(note || '').slice(0, 300), cible, avant, apres_code: vers, decision: c.decision, raisons: c.raisons, hote: c.hote,
      fichiers: c.fichiers.length, securite: secu.fichiers, sauvegarde: null, schema_avant: null, statut: 'en_cours' };
    // L'ancienne version reste atteignable même si les branches bougent.
    git(['update-ref', `refs/jacquard/deploiements/${id}/avant`, avant]);
    if (c.decision === 'redemarrage' && dbPath && existsSync(dbPath)) {
      rec.schema_avant = empreinteSchema(dbPath);
      rec.sauvegarde = sauvegarderBase(dbPath, join(SV, `jacquard-${id}-avant.db`));
    }
    const file = lire('file.json', null);
    const deFile = cible === 'integration' && file?.resultat?.commit === vers ? file.resultat : null;
    try {
      if (isAncestor(avant, vers)) git(['merge', '--ff-only', vers]);
      else git(['merge', '--no-ff', '-m', `Déploiement ${id}${rec.note ? ' : ' + rec.note : ''}`, vers]);
    } catch (e) {
      tryGit(['merge', '--abort']); tryGit(['reset', '--keep', avant]);
      throw Object.assign(new Error(`fusion dans la version en service impossible : ${String(e.stderr || e.message).split('\n')[0]}`), { code: 409 });
    }
    const commits = tryGit(['log', '--no-merges', '--format=%H%x1f%s', `${avant}..${notesDe || 'HEAD'}`, ...(notesSeul.length ? ['--', ...notesSeul] : notesSauf.length ? ['--', '.', ...notesSauf.map(f => `:(exclude)${f}`)] : [])]).split('\n').filter(Boolean).map(l => { const [h, s] = l.split('\x1f'); return { h, s }; });
    rec.commits = commits.length;
    if (conf().notes !== false) {
      try { const n = ecrireNotes(rec, commits, { branches: deFile?.integrees || [], ecartees: deFile?.ecartees || [] }); rec.notes = n.md; rec.notes_fichier = n.fichier; }
      catch (e) { rec.notes = notesDeVersion(commits, { de: avant, vers }); rec.notes_erreur = e.message; }
    }
    rec.apres = git(['rev-parse', 'HEAD']);
    git(['update-ref', `refs/jacquard/deploiements/${id}/apres`, rec.apres]);
    if (deFile) { rec.branches = deFile.integrees; rec.ecartees = deFile.ecartees; file.statut = 'deploye'; file.deploiement = id; ecrire('file.json', file); }
    // next repart de la version en service (seulement si c'est une avance simple et que sa copie est propre).
    rec.next = avancerNext(rec.apres);
    rec.statut = c.decision === 'redemarrage' ? 'redemarrage' : 'en_service';
    if (rec.statut === 'en_service') { rec.demarre_le = rec.le; try { rec.rechargement = recharger(c) || null; } catch (e) { rec.rechargement = { erreur: e.message }; } }
    const h = historique(); h.unshift(rec); ecrire('historique.json', h);
    journal(`Déploiement ${id} : ${rec.commits} changement(s), ${c.decision === 'redemarrage' ? 'un redémarrage' : c.decision === 'chaud' ? 'sans redémarrage' : 'sans effet sur le service'} (retour arrière : Réglages › Versions)`);
    emit({ type: 'version', partie: c.decision === 'redemarrage' ? 'serveur' : 'client', statut: rec.statut, deploiement: id });
    return { ...rec, redemarrer: c.decision === 'redemarrage' };
  }

  function avancerNext(vers) {
    const base = conf().base;
    const nx = commitDe(base);
    if (!nx) return null;
    if (isAncestor(vers, nx)) return 'à jour';
    if (!isAncestor(nx, vers)) return `${base} a ses propres changements : non avancé`;
    const wt = tryGit(['worktree', 'list', '--porcelain']).split('\n\n').find(b => b.includes(`branch refs/heads/${base}`));
    const chemin = wt?.match(/^worktree (.+)$/m)?.[1];
    if (!chemin) { git(['update-ref', `refs/heads/${base}`, vers, nx]); return 'avancé'; }
    if (tryGit(['status', '--porcelain', '--untracked-files=no'], chemin)) return `copie ${base} modifiée : non avancée`;
    return tryGit(['merge', '--ff-only', vers], chemin) !== '' || commitDe(base) === vers ? 'avancé' : 'non avancé';
  }

  // Ce vers quoi « Revenir à la version précédente » ramènerait.
  function precedent() {
    const h = historique();
    const actuel = h.find(r => ['en_service', 'redemarrage'].includes(r.statut));
    if (!actuel) return null;
    const lie = lieDe(h, actuel);
    const premier = lie || actuel;
    const sv = [premier.sauvegarde, actuel.sauvegarde].find(f => f && existsSync(f)) || null;
    return { depuis: actuel.id, vers: premier.avant, sujet: sujet(premier.avant), le: premier.le, type: actuel.type, lots: lie ? [actuel.id, lie.id] : [actuel.id], sauvegarde: sv };
  }
  // Application du noyau liée à la partie hors noyau de la même mise à jour (toujours en service juste avant elle).
  function lieDe(h, actuel) {
    if (!actuel.lie_a) return null;
    const l = h.find(r => r.id === actuel.lie_a);
    return l && ['en_service', 'redemarrage'].includes(l.statut) && l.apres === actuel.avant ? l : null;
  }

  function revenir({ base: restaurerBase = false, par = 'proprio', force = false, noyauPermis = false } = {}) {
    if (enCours) throw Object.assign(new Error('une intégration est en cours : attends qu\'elle soit finie'), { code: 409 });
    const h = historique();
    const actuel = h.find(r => ['en_service', 'redemarrage'].includes(r.statut));
    if (!actuel) throw Object.assign(new Error('aucun déploiement enregistré : rien à annuler'), { code: 404 });
    verifierPropre();
    const head = git(['rev-parse', 'HEAD']);
    if (head !== actuel.apres && !force) throw Object.assign(new Error(`la version en service a changé depuis le déploiement ${actuel.id} (changement fait à la main ?) : retour arrière refusé sans « forcer »`), { code: 409 });
    const lie = lieDe(h, actuel);
    const vers = (lie || actuel).avant;
    const c = classer(head, vers);
    const nxr = noyauTouche(c.fichiers);
    if (nxr.length && !noyauPermis) throw Object.assign(new Error(`le retour arrière touche le noyau (${nxr.join(', ')}) : il se fait depuis le NAS, avec deploy/nas/maj.sh revenir`), { code: 409, hote: true, noyau: nxr });
    const bloques = bloquesEnLecture(c.fichiers);
    if (bloques.length) throw Object.assign(new Error(`le retour arrière touche ${bloques.join(', ')}, monté(s) en lecture seule : lance-le depuis le NAS avec deploy/nas/maj.sh revenir`), { code: 409, hote: true });
    const id = nouvelId();
    const rec = { id, type: 'retour', le: new Date().toISOString(), par, annule: actuel.id, avant: head, apres: vers, decision: c.decision, raisons: c.raisons, fichiers: c.fichiers.length, sauvegarde: null, statut: 'en_cours', base_restauree: false };
    git(['update-ref', `refs/jacquard/deploiements/${id}/avant`, head]);
    if (restaurerBase) {
      const svb = [lie?.sauvegarde, actuel.sauvegarde].find(f => f && existsSync(f));
      if (!svb) throw Object.assign(new Error('pas de sauvegarde de la base pour ce déploiement'), { code: 404 });
      writeFileSync(join(dir, 'restaurer.json'), JSON.stringify({ fichier: svb, id }));
      rec.base_restauree = true; rec.decision = 'redemarrage'; rec.raisons = [...rec.raisons, 'base d\'avant restaurée au démarrage'];
    }
    if (rec.decision === 'redemarrage' && dbPath && existsSync(dbPath)) { rec.schema_avant = empreinteSchema(dbPath); rec.sauvegarde = sauvegarderBase(dbPath, join(SV, `jacquard-${id}-avant-retour.db`)); }
    try { git(['reset', '--keep', vers]); }
    catch (e) { try { renameSync(join(dir, 'restaurer.json'), join(dir, `restaurer-annule-${id}.json`)); } catch {} throw Object.assign(new Error(`retour arrière impossible : ${String(e.stderr || e.message).split('\n')[0]}`), { code: 409 }); }
    git(['update-ref', `refs/jacquard/deploiements/${id}/apres`, vers]);
    rec.commits = Number(tryGit(['rev-list', '--count', `${vers}..${head}`]) || 0);
    rec.notes = `## Retour à la version précédente\n\nVersion ${head.slice(0, 8)} → ${vers.slice(0, 8)} (${sujet(vers)}). Annule le déploiement ${actuel.id} (${rec.commits} changement(s)).${rec.base_restauree ? ' Base de données remise comme avant ce déploiement (la base d\'après est gardée).' : ''}\n`;
    actuel.statut = 'annule'; actuel.annule_par = id;
    if (lie) { lie.statut = 'annule'; lie.annule_par = id; rec.annule = `${actuel.id} + ${lie.id}`; }
    rec.statut = rec.decision === 'redemarrage' ? 'redemarrage' : 'en_service';
    if (rec.statut === 'en_service') { rec.demarre_le = rec.le; try { rec.rechargement = recharger(c) || null; } catch (e) { rec.rechargement = { erreur: e.message }; } }
    h.unshift(rec); ecrire('historique.json', h);
    journal(`Retour arrière ${id} : version ${vers.slice(0, 8)} remise en service (annule ${actuel.id})`);
    emit({ type: 'version', partie: rec.decision === 'redemarrage' ? 'serveur' : 'client', statut: rec.statut, deploiement: id });
    return { ...rec, redemarrer: rec.decision === 'redemarrage' };
  }

  // Au démarrage : le déploiement qui attendait ce redémarrage passe « en service » (ou est signalé s'il manque).
  function auDemarrage() {
    const h = historique();
    const r = h.find(x => x.statut === 'redemarrage');
    if (!r) return null;
    const head = tryGit(['rev-parse', 'HEAD']);
    if (head === r.apres) { r.statut = 'en_service'; r.demarre_le = new Date().toISOString(); r.schema_apres = dbPath ? empreinteSchema(dbPath) : null; r.schema_change = !!(r.schema_avant && r.schema_apres && r.schema_avant !== r.schema_apres); }
    else { r.statut = 'inconnu'; r.remarque = `au démarrage, la version en service est ${head.slice(0, 8)} et non ${String(r.apres).slice(0, 8)}`; }
    ecrire('historique.json', h);
    return r;
  }

  function etat() {
    const head = tryGit(['rev-parse', 'HEAD']);
    const file = lire('file.json', null);
    const h = historique();
    let pret = null;
    if (file?.statut === 'pret' && file.resultat?.commit && !isAncestor(file.resultat.commit, head)) {
      const s = diffSecurite(head, file.resultat.commit);
      pret = { ...file.resultat, securite: s.fichiers, empreinte: s.empreinte, noyau: noyauTouche(tryGit(['diff', '--name-only', head, file.resultat.commit]).split('\n').filter(Boolean)), apercu: notesDeVersion(tryGit(['log', '--no-merges', '--format=%H%x1f%s', `${head}..${file.resultat.commit}`]).split('\n').filter(Boolean).map(l => { const [hh, ss] = l.split('\x1f'); return { h: hh, s: ss }; }), { titre: 'Ce qui va arriver', de: head, vers: file.resultat.commit, branches: file.resultat.integrees, ecartees: file.resultat.ecartees, decision: file.resultat.decision }) };
    }
    return { en_service: { commit: head, court: head.slice(0, 8), sujet: sujet(head), date: tryGit(['log', '-1', '--format=%cI', head]), branche: principale() },
      base: conf().base, tests: [].concat(conf().tests || []), file, integration_en_cours: !!enCours, pret, precedent: precedent(), historique: h.slice(0, 40), sans_redemarrage: redemarrageAuto() };
  }
  function diffSecuritePret() { const f = lire('file.json', null); return f?.resultat?.commit ? diffSecurite(git(['rev-parse', 'HEAD']), f.resultat.commit) : { fichiers: [], diff: '', empreinte: '' }; }
  // Redémarrage pris en charge par un superviseur (Docker « restart: unless-stopped », appli de bureau, JACQUARD_SUPERVISE).
  function redemarrageAuto() { return existsSync('/.dockerenv') || !!process.env.JACQUARD_SUPERVISE || !!process.env.JACQUARD_ELECTRON; }

  return { etat, branches, integrer, attendre, deployer, revenir, precedent, auDemarrage, classer, diffSecurite, diffSecuritePret, importerBundle, redemarrageAuto, dir, integDir, git, tryGit, commitDe, lire, ecrire, conf, historique, verifierPropre, bloquesEnLecture, isAncestor, nouvelId, occupe: () => !!enCours };
}
