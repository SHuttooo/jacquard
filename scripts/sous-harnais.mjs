#!/usr/bin/env node
// Sous-harnais en conteneur dédié (axe A13).
//   node scripts/sous-harnais.mjs creer <nom> --manifeste <fichier.yaml> [--projet-niveau lecture] [--sortie <dossier>]
//   node scripts/sous-harnais.mjs lancer <nom> --dossier <sortie de creer> --hote-dir <dossier sur l'hôte docker>
//        --racine "Projets/jacquard=/chemin/hote" ... [--ssh "user@hote -p 2222 -i clé"] [--image jacquard:local]
//   node scripts/sous-harnais.mjs verifier <nom> --dossier <…> [--ssh …]     (docker inspect + essais d'écriture)
//   node scripts/sous-harnais.mjs arreter <nom> [--ssh …] [--hote-dir <…>]  (docker rm -f + retire le dossier d'outils)
// `creer` refuse toute demande au-delà des droits du parent (config/harnais.yaml + harnais du projet).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import YAML from 'yaml';
import { lirePlafond, droitsParent, creerSousHarnais, specConteneur, verifierInspect, RefusHarnais } from '../server/sous-harnais.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const [cmd, nom, ...reste] = process.argv.slice(2);
const opt = { racine: {} };
for (let i = 0; i < reste.length; i++) {
  const a = reste[i], v = () => reste[++i];
  if (a === '--racine') { const [k, ...x] = v().split('='); opt.racine[k] = x.join('='); }
  else if (a.startsWith('--')) opt[a.slice(2).replace(/-(\w)/g, (m, c) => c.toUpperCase())] = v();
}
const sortie = d => console.log(JSON.stringify(d, null, 1));
const sh = s => `'${String(s).replace(/'/g, `'\\''`)}'`;
// Commande docker : en local, ou sur l'hôte par SSH (arguments quotés un par un, aucun shell côté local).
function docker(args, { input } = {}) {
  if (opt.ssh) { const s = opt.ssh.split(/\s+/); return spawnSync('ssh', ['-o', 'BatchMode=yes', ...s, ['docker', ...args].map(sh).join(' ')], { encoding: 'utf8', input }); }
  return spawnSync('docker', args, { encoding: 'utf8', input });
}
function hote(commande, input) { const s = opt.ssh.split(/\s+/); return spawnSync('ssh', ['-o', 'BatchMode=yes', ...s, commande], { encoding: 'utf8', input }); }
const dossier = () => resolve(opt.dossier || join(ROOT, 'data', 'sous-harnais', nom));

if (cmd === 'creer') {
  const demande = YAML.parse(readFileSync(opt.manifeste, 'utf8')) || {};
  const parent = droitsParent(lirePlafond(ROOT), opt.projetNiveau ? { niveau_max: opt.projetNiveau, reseau: opt.projetReseau } : null);
  try {
    const eff = creerSousHarnais(nom, demande, parent);
    const d = dossier(); mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'manifeste.json'), JSON.stringify(eff, null, 1));
    writeFileSync(join(d, 'outils.mjs'), readFileSync(join(ROOT, 'server', 'sous-harnais-outils.mjs')));
    sortie({ ok: true, dossier: d, effectif: eff });
  } catch (e) { if (e instanceof RefusHarnais) { sortie({ ok: false, refus: e.raisons }); process.exit(4); } throw e; }
} else if (cmd === 'lancer') {
  const d = dossier(); const eff = JSON.parse(readFileSync(join(d, 'manifeste.json'), 'utf8'));
  const resoudre = l => { const m = /^\{racine:([^}]+)\}\/?(.*)$/.exec(l); if (!m || !opt.racine[m[1]]) throw new Error(`racine ${l} : donner --racine ${m?.[1]}=<chemin sur l'hôte>`); return opt.racine[m[1]].replace(/\/$/, '') + (m[2] ? '/' + m[2] : ''); };
  if (!opt.hoteDir) throw new Error('--hote-dir : dossier des outils sur l\'hôte docker');
  if (opt.ssh) {
    for (const f of ['manifeste.json', 'outils.mjs']) { const r = hote(`mkdir -p ${sh(opt.hoteDir)} && cat > ${sh(opt.hoteDir + '/' + f)}`, readFileSync(join(d, f))); if (r.status !== 0) throw new Error(`copie ${f} : ${r.stderr}`); }
    hote(`chmod 755 ${sh(opt.hoteDir)} && chmod 644 ${sh(opt.hoteDir)}/*`);
  }
  const spec = specConteneur(eff, { resoudre, outilsHote: opt.hoteDir, image: opt.image || 'jacquard:local' });
  writeFileSync(join(d, 'docker-compose.yml'), YAML.stringify(spec.compose));
  const r = docker(spec.args);
  sortie({ ok: r.status === 0, conteneur: spec.nom, id: r.stdout.trim().slice(0, 12), erreur: r.stderr.trim() || undefined, docker_run: spec.args.join(' ') });
  process.exit(r.status === 0 ? 0 : 1);
} else if (cmd === 'verifier') {
  const eff = JSON.parse(readFileSync(join(dossier(), 'manifeste.json'), 'utf8'));
  const c = `jacquard-sous-${nom}`;
  const ins = docker(['inspect', c]);
  if (ins.status !== 0) { sortie({ ok: false, erreur: ins.stderr.trim() }); process.exit(1); }
  const i = JSON.parse(ins.stdout)[0];
  const v = verifierInspect(i, eff);
  const ex = (...a) => { const r = docker(['exec', c, ...a]); return { code: r.status, sortie: (r.stdout + r.stderr).trim().slice(0, 400) }; };
  const cible = eff.montages[0]?.cible || '/';
  const essais = {
    ecrire_dans_donnees: ex('sh', '-c', `echo x > ${cible}/essai-ecriture.txt`),
    ecrire_a_la_racine: ex('sh', '-c', 'echo x > /essai-ecriture.txt'),
    ecrire_dans_outils: ex('sh', '-c', 'echo x >> /harnais/outils.mjs'),
    utilisateur: ex('id', '-u'),
    outil_ordre_absent: ex('node', '/harnais/outils.mjs', 'passer_ordre', 'AAPL'),
    outil_ecriture_absent: ex('node', '/harnais/outils.mjs', 'ecrire_fichier', `${cible}/x`),
    lecture_permise: ex('node', '/harnais/outils.mjs', eff.outils.includes('lire_portefeuille') ? 'lire_portefeuille' : 'lister_fichiers'),
    reseau: ex('node', '-e', "fetch('https://example.com').then(()=>console.log('RESEAU OUVERT')).catch(e=>console.log('pas de réseau : '+(e.cause?.code||e.message)))"),
  };
  const preuves = {
    ...v.controles,
    ecriture_donnees_refusee: essais.ecrire_dans_donnees.code !== 0 && /read-only/i.test(essais.ecrire_dans_donnees.sortie),
    ecriture_racine_refusee: essais.ecrire_a_la_racine.code !== 0,
    ecriture_outils_refusee: essais.ecrire_dans_outils.code !== 0,
    uid_non_root: essais.utilisateur.sortie !== '0',
    ordre_absent: essais.outil_ordre_absent.code === 2,
    ecriture_absente: essais.outil_ecriture_absent.code === 2,
    lecture_ok: essais.lecture_permise.code === 0,
    reseau_coupe: eff.reseau !== 'aucun' || !/RESEAU OUVERT/.test(essais.reseau.sortie),
  };
  const montages = (i.Mounts || []).map(m => ({ source: m.Source, destination: m.Destination, RW: m.RW }));
  sortie({ ok: Object.values(preuves).every(Boolean), conteneur: c, preuves, essais, inspect: { ReadonlyRootfs: i.HostConfig.ReadonlyRootfs, CapDrop: i.HostConfig.CapDrop, SecurityOpt: i.HostConfig.SecurityOpt, User: i.Config.User, NetworkMode: i.HostConfig.NetworkMode, Privileged: i.HostConfig.Privileged, Memory: i.HostConfig.Memory, NanoCpus: i.HostConfig.NanoCpus, PidsLimit: i.HostConfig.PidsLimit, Mounts: montages } });
  process.exit(Object.values(preuves).every(Boolean) ? 0 : 1);
} else if (cmd === 'arreter') {
  const r = docker(['rm', '-f', `jacquard-sous-${nom}`]);
  let nettoye = null;
  if (opt.ssh && opt.hoteDir) { const x = hote(`rm -f ${sh(opt.hoteDir + '/outils.mjs')} ${sh(opt.hoteDir + '/manifeste.json')} && rmdir ${sh(opt.hoteDir)}`); nettoye = x.status === 0; }
  sortie({ ok: r.status === 0, retire: r.stdout.trim(), erreur: r.stderr.trim() || undefined, dossier_outils_retire: nettoye });
} else {
  console.error('usage : sous-harnais.mjs creer|lancer|verifier|arreter <nom> …'); process.exit(64);
}
