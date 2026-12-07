// Tests de la mise à jour automatique de l'appli PC (03/12, point 11) : comparaison des versions, format latest.yml,
// refus d'un fichier dont le sha512 ne correspond pas, rien en mode jeu, réglage coupé, installation (Windows/Linux),
// route du serveur protégée et limitée aux fichiers publiés, script de publication. Sans Electron ni réseau.
// 03/12 (audit A1-A6) : signature Ed25519 du latest (valide / invalide / absente / autre plateforme), clé publique non
// configurée → aucune mise à jour, pret.json toujours revérifié contre le latest signé, téléchargement en erreur ou hors
// délai → fichier partiel effacé, Linux sans re-téléchargement, quit() sans double installeur, publication ratée →
// package.json restauré, script de signature (clés JETABLES générées ici, jamais une vraie clé).
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, mkdirSync, readdirSync, createWriteStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { createRequire } from 'node:module';
import { createAppliMaj } from '../server/appli-maj.mjs';
import { versionSuivante, nomsArtefacts, publierFichier, principal as publier } from './publier-appli.mjs';
import { signerDossier, creerCle, cheminCleRefuse } from './signer-appli.mjs';

const require = createRequire(import.meta.url);
const { comparerVersions, lireLatest, ecrireLatest, nomSur, signerLatest, verifierSignature } = require('../electron/maj-format.cjs');
const { creerMajAppli, MAX_TENTATIVES } = require('../electron/maj-appli.cjs');

let ok = 0, ko = 0;
const t = (nom, cond, detail = '') => { if (cond) { ok++; console.log(`  ✓ ${nom}`); } else { ko++; console.log(`  ✗ ${nom} ${detail}`); } };
const racine = mkdtempSync(join(tmpdir(), 'maj-appli-'));
const sha = b => createHash('sha512').update(b).digest('base64');
// Clés JETABLES (tests seulement) : celle de l'appli et une autre (signature d'un intrus).
const paire = () => { const k = generateKeyPairSync('ed25519'); return { pub: k.publicKey.export({ type: 'spki', format: 'pem' }), priv: k.privateKey.export({ type: 'pkcs8', format: 'pem' }) }; };
const CLE = paire(), INTRUS = paire();

// ---------------------------------------------------------------- versions et format
console.log('Versions et format');
t('0.1.1 > 0.1.0', comparerVersions('0.1.1', '0.1.0') === 1);
t('0.1.10 > 0.1.9 (numérique, pas alphabétique)', comparerVersions('0.1.10', '0.1.9') === 1);
t('1.0.0 = v1.0.0', comparerVersions('1.0.0', 'v1.0.0') === 0);
t('0.2.0 < 0.10.0', comparerVersions('0.2.0', '0.10.0') === -1);
t('préversion plus ancienne', comparerVersions('1.0.0-beta', '1.0.0') === -1);
t('version illisible → null', comparerVersions('abc', '1.0.0') === null);
const yml = ecrireLatest({ version: '0.1.2', path: 'Jacquard-Setup-0.1.2.exe', sha512: 'AAA==', size: 12, releaseDate: '2026-12-03T00:00:00.000Z' });
const lu = lireLatest(yml);
t('latest.yml relu', lu && lu.version === '0.1.2' && lu.path === 'Jacquard-Setup-0.1.2.exe' && lu.sha512 === 'AAA==' && lu.size === 12, JSON.stringify(lu));
t('latest.yml d’electron-builder (guillemets, plusieurs fichiers) relu', lireLatest("version: 1.2.3\nfiles:\n  - url: 'A B.exe'\n    sha512: XYZ\n    size: 5\n  - url: autre.exe\n    sha512: ZZZ\npath: 'A B.exe'\nsha512: XYZ\n")?.path === 'A B.exe');
t('chemin avec dossier refusé', lireLatest(yml.replace(/Jacquard-Setup-0\.1\.2\.exe/g, '../x.exe')) === null);
t('noms sûrs', nomSur('Jacquard-Setup-0.1.2.exe') && !nomSur('../a') && !nomSur('a/b') && !nomSur('.cache'));

// ---------------------------------------------------------------- appli : faux serveur
// Faux NAS : les latest*.yml sont signés automatiquement avec la clé de l'appli (signe: false → pas de .sig).
function fauxServeur(fichiers, { signe = true, cle = CLE.priv } = {}) {
  const appels = [];
  if (signe) for (const n of ['latest.yml', 'latest-linux.yml']) if (n in fichiers && !(`${n}.sig` in fichiers)) fichiers[`${n}.sig`] = signerLatest(n, fichiers[n], cle);
  const recuperer = async url => {
    appels.push(url); const nom = decodeURIComponent(url.split('/api/appli/maj/')[1] || '');
    if (!(nom in fichiers)) return { ok: false, status: 404, text: async () => '' };
    const b = Buffer.from(fichiers[nom]);
    return { ok: true, status: 200, text: async () => b.toString('utf8'), body: (async function* () { yield b.subarray(0, 3); yield b.subarray(3); })() };
  };
  return { recuperer, appels, fichiers };
}
function appli(nom, o = {}) {
  const d = join(racine, nom); mkdirSync(d, { recursive: true });
  const avis = [], lances = [];
  const m = creerMajAppli({ version: '0.1.0', plateforme: 'win32', origin: 'https://jacquard.test', dossier: join(d, 'maj'), reglageFichier: join(d, 'reglage.json'), journalFichier: join(d, 'logs', 'maj-appli.log'),
    clePublique: CLE.pub, pid: 4242,
    notifier: e => avis.push(e), lancer: (exe, args, opt) => { lances.push({ exe, args, opt }); return { on() {}, unref() {} }; }, executable: 'C:/Jacquard/Jacquard.exe', ...o });
  return { m, d, avis, lances, journal: () => { try { return readFileSync(join(d, 'logs', 'maj-appli.log'), 'utf8'); } catch { return ''; } } };
}
const restes = d => { try { return readdirSync(join(d, 'maj')).filter(f => !f.endsWith('.json')); } catch { return []; } };
const installeur = Buffer.from('MZ faux installeur Jacquard 0.1.1');
const bonLatest = ecrireLatest({ version: '0.1.1', path: 'Jacquard-Setup-0.1.1.exe', sha512: sha(installeur), size: installeur.length });

console.log('Appli : téléchargement vérifié');
{
  const s = fauxServeur({ 'latest.yml': bonLatest, 'Jacquard-Setup-0.1.1.exe': installeur });
  const a = appli('bon', { recuperer: s.recuperer });
  const e = await a.m.verifier();
  t('version plus récente → prête', e.statut === 'prete' && e.version_dispo === '0.1.1', JSON.stringify(e));
  t('installeur téléchargé dans le dossier de l’appli', existsSync(join(a.d, 'maj', 'Jacquard-Setup-0.1.1.exe')));
  t('avis envoyé à l’interface', a.avis.some(x => x.statut === 'prete'));
  t('journal écrit', /téléchargée et vérifiée/.test(a.journal()));
  t('pas de .part qui traîne', !existsSync(join(a.d, 'maj', 'Jacquard-Setup-0.1.1.exe.part')));
  const r = await a.m.appliquer({ moment: 'fermeture' });
  t('fermeture : installeur lancé en silence (/S), sans fenêtre, détaché', r.ok && a.lances.length === 1 && a.lances[0].exe === 'powershell.exe' && a.lances[0].opt.windowsHide === true && a.lances[0].opt.detached === true && /'\/S'/.test(a.lances[0].args.join(' ')) && /WindowStyle Hidden/.test(a.lances[0].args.join(' ')), JSON.stringify(r));
  t('chemin de l’installeur passé par l’environnement', a.lances[0]?.opt.env.JACQUARD_MAJ_INSTALLEUR?.endsWith('Jacquard-Setup-0.1.1.exe') && a.lances[0].opt.env.JACQUARD_MAJ_RELANCER === '0');
  const script = a.lances[0]?.args.join(' ') || '';
  t('installeur lancé après la FIN du processus de l’appli (Wait-Process sur le PID), plus de Start-Sleep', /Wait-Process -Id \(\[int\]\$env:JACQUARD_MAJ_PID\)/.test(script) && !/Start-Sleep/.test(script) && a.lances[0].opt.env.JACQUARD_MAJ_PID === '4242');
  t('code de sortie de l’installeur noté au journal', /\$p\.ExitCode/.test(script) && /AppendAllText\(\$env:JACQUARD_MAJ_JOURNAL/.test(script) && a.lances[0].opt.env.JACQUARD_MAJ_JOURNAL.endsWith('maj-appli.log') && a.lances[0].opt.env.JACQUARD_MAJ_VERSION === '0.1.1');
  t('appli encore ouverte au bout de 120 s : installeur pas lancé', /Get-Process -Id \(\[int\]\$env:JACQUARD_MAJ_PID\)\) \{ Noter [^}]*exit 1/.test(script));
  t('latest.yml + signature relus avant de lancer', s.appels.filter(u => u.endsWith('/latest.yml.sig')).length >= 2);
  const r2 = await a.m.appliquer({ moment: 'demarrage', relancer: true, cachee: true });
  t('démarrage : relance cachée demandée', r2.ok && a.lances[1]?.opt.env.JACQUARD_MAJ_RELANCER === '1' && a.lances[1].opt.env.JACQUARD_MAJ_CACHEE === '1');
  const r3 = await a.m.appliquer({ moment: 'demarrage', relancer: true });
  t(`plus de ${MAX_TENTATIVES} essais → abandon (pas de boucle)`, !r3.ok && r3.raison === 'trop de tentatives' && a.lances.length === 2, JSON.stringify(r3));
  const r4 = await appli('bon2', { recuperer: s.recuperer }).m.appliquer({ finSession: true });
  t('arrêt de Windows : rien lancé', !r4.ok);
}

console.log('Appli : refus d’un fichier altéré');
{
  const altere = Buffer.from('MZ installeur MODIFIÉ en route!!');
  const s = fauxServeur({ 'latest.yml': bonLatest.replace(`size: ${installeur.length}`, `size: ${altere.length}`).replace(/^size: \d+$/m, `size: ${altere.length}`), 'Jacquard-Setup-0.1.1.exe': altere });
  const a = appli('altere', { recuperer: s.recuperer });
  const e = await a.m.verifier();
  t('sha512 différent → refusé, état erreur', e.statut === 'erreur' && /sha512 différente/.test(e.erreur || ''), JSON.stringify(e));
  t('fichier altéré effacé (ni final ni .part)', !existsSync(join(a.d, 'maj', 'Jacquard-Setup-0.1.1.exe')) && !existsSync(join(a.d, 'maj', 'Jacquard-Setup-0.1.1.exe.part')));
  t('rien de prêt, rien lancé', !a.m.pret() && (await a.m.appliquer()).ok === false && a.lances.length === 0);
  const trop = fauxServeur({ 'latest.yml': bonLatest.replace(/size: \d+/g, 'size: 4'), 'Jacquard-Setup-0.1.1.exe': installeur });
  const b = appli('trop', { recuperer: trop.recuperer });
  t('taille dépassée → refusé', (await b.m.verifier()).statut === 'erreur' && !existsSync(join(b.d, 'maj', 'Jacquard-Setup-0.1.1.exe')));
  // Fichier modifié APRÈS le téléchargement : revérifié avant d'être lancé.
  const s2 = fauxServeur({ 'latest.yml': bonLatest, 'Jacquard-Setup-0.1.1.exe': installeur });
  const c = appli('apres', { recuperer: s2.recuperer });
  await c.m.verifier(); writeFileSync(join(c.d, 'maj', 'Jacquard-Setup-0.1.1.exe'), 'virus');
  const r = await c.m.appliquer();
  t('fichier modifié sur le disque → pas lancé, effacé', !r.ok && r.raison === 'empreinte' && c.lances.length === 0 && !existsSync(join(c.d, 'maj', 'Jacquard-Setup-0.1.1.exe')));
}

console.log('Appli : mode jeu, réglage, erreurs');
{
  let joue = true;
  const s = fauxServeur({ 'latest.yml': bonLatest, 'Jacquard-Setup-0.1.1.exe': installeur });
  const a = appli('jeu', { recuperer: s.recuperer, jeuEnCours: () => joue });
  const e = await a.m.verifier();
  t('en jeu : aucune requête, reporté', e.statut === 'reporte_jeu' && s.appels.length === 0, JSON.stringify(e));
  joue = false; await a.m.verifier(); joue = true;
  const r = await a.m.appliquer({ moment: 'fermeture' });
  t('en jeu : rien installé', !r.ok && r.raison === 'mode jeu' && a.lances.length === 0);
  joue = false;
  t('après le jeu : installé', (await a.m.appliquer()).ok && a.lances.length === 1);

  const s2 = fauxServeur({ 'latest.yml': bonLatest });
  const b = appli('coupe', { recuperer: s2.recuperer });
  b.m.regler(false);
  t('réglage coupé : aucune requête', (await b.m.verifier()).statut === 'coupe' && s2.appels.length === 0 && b.m.actif() === false);
  b.m.regler(true);
  t('réglage rétabli', b.m.actif() === true);

  const c = appli('reseau', { recuperer: async () => { throw new Error('ECONNREFUSED'); } });
  const ec = await c.m.verifier();
  t('serveur injoignable : état erreur, pas d’exception', ec.statut === 'erreur' && /ECONNREFUSED/.test(ec.erreur));
  const d = appli('401', { recuperer: async () => ({ ok: false, status: 401 }) });
  t('non connecté (401) : erreur lisible', /pas connectée/.test((await d.m.verifier()).erreur || ''));
  const s3 = fauxServeur({ 'latest.yml': ecrireLatest({ version: '0.1.0', path: 'Jacquard-Setup-0.1.0.exe', sha512: 'x', size: 1 }) });
  const f = appli('ajour', { recuperer: s3.recuperer });
  t('même version : à jour, rien téléchargé', (await f.m.verifier()).statut === 'a_jour' && s3.appels.length === 1);
  // Version déjà installée : le fichier prêt est retiré.
  const g = appli('installee', { recuperer: fauxServeur({ 'latest.yml': bonLatest, 'Jacquard-Setup-0.1.1.exe': installeur }).recuperer });
  await g.m.verifier();
  const g2 = creerMajAppli({ version: '0.1.1', plateforme: 'win32', origin: 'https://jacquard.test', dossier: join(g.d, 'maj'), reglageFichier: join(g.d, 'reglage.json'), journalFichier: join(g.d, 'logs', 'maj-appli.log') });
  t('après installation : plus rien de prêt, fichier retiré', !g2.pret() && !existsSync(join(g.d, 'maj', 'Jacquard-Setup-0.1.1.exe')));
}

console.log('Appli : Linux (AppImage)');
{
  const img = Buffer.from('ELF appimage 0.1.1');
  const s = fauxServeur({ 'latest-linux.yml': ecrireLatest({ version: '0.1.1', path: 'Jacquard-0.1.1.AppImage', sha512: sha(img), size: img.length }), 'Jacquard-0.1.1.AppImage': img });
  const dApp = join(racine, 'linux-app'); mkdirSync(dApp, { recursive: true }); const appimage = join(dApp, 'Jacquard.AppImage'); writeFileSync(appimage, 'ancienne');
  const a = appli('linux', { plateforme: 'linux', recuperer: s.recuperer, appimage });
  const e = await a.m.verifier();
  t('Linux : latest-linux.yml demandé', s.appels[0]?.endsWith('/latest-linux.yml'));
  t('Linux : AppImage remplacée d’un bloc', e.statut === 'prete' && readFileSync(appimage, 'utf8') === img.toString() && a.lances.length === 0, JSON.stringify(e));
}

console.log('Appli : Linux sans re-téléchargement');
{
  const img = Buffer.from('ELF appimage 0.1.1 bis');
  const s = fauxServeur({ 'latest-linux.yml': ecrireLatest({ version: '0.1.1', path: 'Jacquard-0.1.1.AppImage', sha512: sha(img), size: img.length }), 'Jacquard-0.1.1.AppImage': img });
  const dApp = join(racine, 'linux2-app'); mkdirSync(dApp, { recursive: true }); const appimage = join(dApp, 'Jacquard.AppImage'); writeFileSync(appimage, 'ancienne');
  const a = appli('linux2', { plateforme: 'linux', recuperer: s.recuperer, appimage });
  await a.m.verifier();
  const e2 = await a.m.verifier();
  t('Linux : version déjà appliquée → pas de nouveau téléchargement', e2.statut === 'prete' && s.appels.filter(u => u.endsWith('.AppImage')).length === 1, JSON.stringify({ e2, appels: s.appels }));
  t('Linux : ancienne AppImage gardée (.precedente)', readFileSync(appimage + '.precedente', 'utf8') === 'ancienne' && !existsSync(appimage + '.maj'));
  const a2 = appli('linux2', { plateforme: 'linux', recuperer: s.recuperer, appimage, version: '0.1.1' });
  t('Linux : rouverte en 0.1.1 → à jour, note effacée', (await a2.m.verifier()).statut === 'a_jour' && !existsSync(join(a.d, 'maj', 'applique.json')));
}

console.log('Signature du latest');
{
  // Clé publique non configurée : mise à jour automatique désactivée, aucune requête.
  const s0 = fauxServeur({ 'latest.yml': bonLatest, 'Jacquard-Setup-0.1.1.exe': installeur });
  const n = appli('sans-cle', { recuperer: s0.recuperer, clePublique: null });
  const en = await n.m.verifier();
  t('clé publique non configurée → désactivée, aucune requête', en.statut === 'non_configure' && s0.appels.length === 0 && /clé publique/.test(en.erreur) && n.m.signatureConfiguree() === false, JSON.stringify(en));
  t('clé non configurée : noté au journal', /non configurée/.test(n.journal()));
  t('clé publique illisible → désactivée aussi', (await appli('cle-bidon', { recuperer: s0.recuperer, clePublique: 'pas une clé' }).m.verifier()).statut === 'non_configure');
  // Une mise à jour prête mais clé retirée de l'appli : jamais lancée.
  const pr = appli('prete-sans-cle', { recuperer: s0.recuperer }); await pr.m.verifier();
  const pr2 = appli('prete-sans-cle', { recuperer: s0.recuperer, clePublique: null });
  const rp = await pr2.m.appliquer();
  t('clé non configurée : une version prête n’est jamais lancée', !rp.ok && pr2.lances.length === 0, JSON.stringify(rp));

  const absente = fauxServeur({ 'latest.yml': bonLatest, 'Jacquard-Setup-0.1.1.exe': installeur }, { signe: false });
  const a = appli('sig-absente', { recuperer: absente.recuperer });
  const ea = await a.m.verifier();
  t('signature absente → refusé, rien téléchargé', ea.statut === 'erreur' && /signature absente/.test(ea.erreur) && !absente.appels.some(u => u.endsWith('.exe')) && !restes(a.d).length, JSON.stringify(ea));
  t('signature absente : message clair au journal', /signature absente — mise à jour refusée/.test(a.journal()));

  const intrus = fauxServeur({ 'latest.yml': bonLatest, 'Jacquard-Setup-0.1.1.exe': installeur }, { cle: INTRUS.priv });
  const b = appli('sig-intrus', { recuperer: intrus.recuperer });
  const eb = await b.m.verifier();
  t('signée par une autre clé → refusé', eb.statut === 'erreur' && /signature invalide/.test(eb.erreur) && !intrus.appels.some(u => u.endsWith('.exe')), JSON.stringify(eb));

  // Installeur remplacé sur le NAS + latest réécrit, ancienne signature gardée.
  const pirate = Buffer.from('MZ installeur PIRATE');
  const latestPirate = ecrireLatest({ version: '0.1.1', path: 'Jacquard-Setup-0.1.1.exe', sha512: sha(pirate), size: pirate.length });
  const mod = fauxServeur({ 'latest.yml': latestPirate, 'latest.yml.sig': signerLatest('latest.yml', bonLatest, CLE.priv), 'Jacquard-Setup-0.1.1.exe': pirate });
  const c = appli('sig-modifie', { recuperer: mod.recuperer });
  t('latest modifié après signature → refusé', /signature invalide/.test((await c.m.verifier()).erreur || '') && !restes(c.d).length);
  // Signature d'un autre latest (Linux) recopiée pour Windows : la signature est liée au nom du fichier.
  const croise = fauxServeur({ 'latest.yml': bonLatest, 'latest.yml.sig': signerLatest('latest-linux.yml', bonLatest, CLE.priv), 'Jacquard-Setup-0.1.1.exe': installeur });
  t('signature d’une autre plateforme → refusée', /signature invalide/.test((await appli('sig-croise', { recuperer: croise.recuperer }).m.verifier()).erreur || ''));
  t('signature illisible → refusée', !verifierSignature('latest.yml', bonLatest, '%%%', CLE.pub).ok && verifierSignature('latest.yml', bonLatest, signerLatest('latest.yml', bonLatest, CLE.priv), CLE.pub).ok);
  const sansTaille = bonLatest.replace(/^\s*size: \d+\n/m, '').replace(/^size: \d+\n/m, '');
  const st = fauxServeur({ 'latest.yml': sansTaille, 'Jacquard-Setup-0.1.1.exe': installeur });
  t('taille absente du latest → refusé', /taille/.test((await appli('sans-taille', { recuperer: st.recuperer }).m.verifier()).erreur || '') && !st.appels.some(u => u.endsWith('.exe')));
}

console.log('pret.json toujours revérifié contre le latest signé');
{
  const fichiers = { 'latest.yml': bonLatest, 'Jacquard-Setup-0.1.1.exe': installeur };
  const s = fauxServeur(fichiers);
  const a = appli('pret-revu', { recuperer: s.recuperer });
  await a.m.verifier();
  t('prête après une vérification signée', a.m.pret()?.version === '0.1.1');
  // Signature retirée du NAS : la version prête n'est pas installée.
  delete fichiers['latest.yml.sig'];
  const r = await a.m.appliquer();
  t('pret.json sans latest signé valide → installation refusée', !r.ok && r.raison === 'verification' && a.lances.length === 0, JSON.stringify(r));
  t('refus noté au journal', /installation \(fermeture\) non lancée : latest\.yml : signature absente/.test(a.journal()));
  const e = await a.m.verifier();
  t('vérification suivante : pret.json ne court-circuite pas le NAS (erreur de signature vue)', e.statut === 'erreur' && /signature absente/.test(e.erreur) && s.appels.filter(u => u.endsWith('/latest.yml')).length >= 3, JSON.stringify(e));
  // NAS injoignable au moment d'installer : rien n'est lancé.
  fichiers['latest.yml.sig'] = signerLatest('latest.yml', bonLatest, CLE.priv);
  const hors = appli('pret-revu', { recuperer: async () => { throw new Error('ECONNREFUSED'); } });
  t('NAS injoignable à la fermeture → rien lancé', !(await hors.m.appliquer()).ok && hors.lances.length === 0);
  // Après 2 essais ratés, une version SUIVANTE est quand même téléchargée.
  t('1er essai', (await a.m.appliquer()).ok);
  t('2e essai', (await a.m.appliquer()).ok);
  t('3e : abandon', (await a.m.appliquer()).raison === 'trop de tentatives');
  const e3 = await a.m.verifier();
  t('même version après 2 essais : erreur, pas de re-téléchargement', e3.statut === 'erreur' && /ne s'installe pas/.test(e3.erreur) && s.appels.filter(u => u.endsWith('.exe')).length === 1, JSON.stringify(e3));
  const inst2 = Buffer.from('MZ installeur 0.1.2');
  fichiers['latest.yml'] = ecrireLatest({ version: '0.1.2', path: 'Jacquard-Setup-0.1.2.exe', sha512: sha(inst2), size: inst2.length });
  fichiers['latest.yml.sig'] = signerLatest('latest.yml', fichiers['latest.yml'], CLE.priv);
  fichiers['Jacquard-Setup-0.1.2.exe'] = inst2;
  const e4 = await a.m.verifier();
  t('version suivante publiée → téléchargée malgré l’ancien pret.json', e4.statut === 'prete' && a.m.pret()?.version === '0.1.2' && a.m.pret()?.tentatives === 0, JSON.stringify(e4));
  t('ancien installeur effacé', !existsSync(join(a.d, 'maj', 'Jacquard-Setup-0.1.1.exe')) && existsSync(join(a.d, 'maj', 'Jacquard-Setup-0.1.2.exe')));
  // Version prête différente du latest signé du moment (NAS revenu en 0.1.1 signée) : effacée à l'installation.
  fichiers['latest.yml'] = bonLatest; fichiers['latest.yml.sig'] = signerLatest('latest.yml', bonLatest, CLE.priv);
  const r5 = await a.m.appliquer();
  t('version prête ≠ latest signé → effacée, pas installée', !r5.ok && r5.raison === 'ne correspond plus' && !a.m.pret() && !existsSync(join(a.d, 'maj', 'Jacquard-Setup-0.1.2.exe')), JSON.stringify(r5));
  // Version retirée du NAS (retour à 0.1.0) : la version prête est effacée.
  await a.m.verifier();
  fichiers['latest.yml'] = ecrireLatest({ version: '0.1.0', path: 'Jacquard-Setup-0.1.0.exe', sha512: 'x', size: 1 });
  const e6 = await a.m.verifier();
  t('version retirée du NAS → version prête effacée', e6.statut === 'a_jour' && !a.m.pret() && !restes(a.d).length, JSON.stringify(e6));
}

console.log('Téléchargement : erreurs et délai');
{
  // Erreur d'écriture (disque plein simulé) : pas d'exception non gérée, fichier partiel effacé.
  const s = fauxServeur({ 'latest.yml': bonLatest, 'Jacquard-Setup-0.1.1.exe': installeur });
  const ouvrirEcriture = f => { const w = createWriteStream(f); const ecrire = w.write.bind(w); w.write = (b, cb) => { ecrire(b); setImmediate(() => w.destroy(new Error('ENOSPC: plus de place (simulé)'))); setTimeout(() => cb?.(new Error('ENOSPC: plus de place (simulé)')), 5); return false; }; return w; };
  const a = appli('ecriture-ko', { recuperer: s.recuperer, ouvrirEcriture });
  const e = await a.m.verifier();
  await new Promise(ok => setTimeout(ok, 50));
  t('erreur d’écriture → état erreur, pas de plantage', e.statut === 'erreur' && /ENOSPC/.test(e.erreur), JSON.stringify(e));
  t('erreur d’écriture → fichier partiel effacé, rien de prêt', !restes(a.d).length && !a.m.pret(), JSON.stringify(restes(a.d)));
  // Délai dépassé : le serveur envoie un morceau puis se tait.
  const lent = fauxServeur({ 'latest.yml': bonLatest });
  const recuperer = async (url, opt) => {
    if (url.endsWith('.exe')) return { ok: true, status: 200, body: (async function* () { yield installeur.subarray(0, 5); await new Promise(() => {}); })() };
    return lent.recuperer(url, opt);
  };
  const b = appli('delai', { recuperer, delai_telechargement_ms: 150 });
  const eb = await b.m.verifier();
  await new Promise(ok => setTimeout(ok, 50));
  t('délai dépassé → état erreur lisible', eb.statut === 'erreur' && /délai dépassé/.test(eb.erreur), JSON.stringify(eb));
  t('délai dépassé → fichier partiel effacé', !restes(b.d).length, JSON.stringify(restes(b.d)));
  // latest.yml qui ne répond jamais : délai aussi.
  const c = appli('delai-latest', { recuperer: () => new Promise(() => {}), delai_latest_ms: 100 });
  t('latest.yml muet → délai, pas de blocage', /délai dépassé/.test((await c.m.verifier()).erreur || ''));
  // Réponse plus longue qu'annoncé : coupée, effacée.
  const long = fauxServeur({ 'latest.yml': bonLatest.replace(/size: \d+/g, `size: ${installeur.length - 4}`), 'Jacquard-Setup-0.1.1.exe': installeur });
  const d = appli('trop-long', { recuperer: long.recuperer });
  t('réponse plus longue qu’annoncé → refusée et effacée', /taille dépassée/.test((await d.m.verifier()).erreur || '') && !restes(d.d).length);
}

console.log('Fermeture de l’appli (electron/main.cjs)');
{
  const src = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
  const q = src.slice(src.indexOf('async function quit()'), src.indexOf('// --- mise à jour automatique'));
  t('quit() : garde contre le double « Quitter »', /async function quit\(\) \{\s*if \(quitting\) return;/.test(q));
  const iA = q.indexOf('majAppli.appliquer'), iE = q.indexOf('arreterExecuteur()'), iS = q.indexOf('stopServer()'), iW = q.indexOf('arreterWhisper()');
  t('quit() : exécuteur, serveur et whisper arrêtés AVANT l’installeur', iA > 0 && iE > 0 && iS > 0 && iW > 0 && iE < iA && iS < iA && iW < iA);
  t('main.cjs : PID de l’appli et délai (signal) transmis', /pid: process\.pid/.test(src) && /signal: opt\.signal/.test(src));
}

// ---------------------------------------------------------------- serveur
console.log('Serveur : route protégée');
{
  const dossier = join(racine, 'installeurs'); mkdirSync(dossier, { recursive: true });
  writeFileSync(join(dossier, 'latest.yml'), bonLatest); writeFileSync(join(dossier, 'Jacquard-Setup-0.1.1.exe'), installeur);
  writeFileSync(join(dossier, 'REPRISE-notes.md'), 'notes privées'); writeFileSync(join(dossier, 'Jacquard-Setup-0.0.9.exe'), 'ancienne');
  const { routes } = createAppliMaj({ dossier: () => dossier });
  const appel = async (p, U = { id: 'proprio' }, method = 'GET') => {
    const res = { code: 0, corps: Buffer.alloc(0), entetes: {}, writeHead(c, h) { this.code = c; this.entetes = h; }, write(b) { this.corps = Buffer.concat([this.corps, Buffer.from(b)]); return true; }, end(b) { if (b) this.write(b); this.fini = true; }, on() { return this; }, once() { return this; }, emit() { return true; }, destroy() {} };
    const json = (r, c, b) => { r.code = c; r.corps = Buffer.from(JSON.stringify(b)); };
    const pris = await routes({ method }, res, { p, U, json });
    return { pris, code: res.code, corps: res.corps };
  };
  t('sans connexion : 401', (await appel('/api/appli/maj/latest.yml', null)).code === 401);
  t('sans connexion : installeur refusé aussi', (await appel('/api/appli/maj/Jacquard-Setup-0.1.1.exe', null)).code === 401);
  const l = await appel('/api/appli/maj/latest.yml');
  t('connecté : latest.yml servi', l.code === 200 && lireLatest(l.corps.toString())?.version === '0.1.1');
  const i = await appel('/api/appli/maj/Jacquard-Setup-0.1.1.exe');
  t('connecté : installeur publié servi, intact', i.code === 200 && sha(i.corps) === sha(installeur));
  writeFileSync(join(dossier, 'latest.yml.sig'), signerLatest('latest.yml', bonLatest, CLE.priv));
  const sg = await appel('/api/appli/maj/latest.yml.sig');
  t('connecté : signature servie', sg.code === 200 && verifierSignature('latest.yml', bonLatest, sg.corps.toString(), CLE.pub).ok);
  t('fichier du dossier non publié (notes) : 404', (await appel('/api/appli/maj/REPRISE-notes.md')).code === 404);
  t('ancienne version non listée : 404', (await appel('/api/appli/maj/Jacquard-Setup-0.0.9.exe')).code === 404);
  t('remontée de dossier : 404', (await appel('/api/appli/maj/..%2F..%2Fetc%2Fpasswd')).code === 404 && (await appel('/api/appli/maj/%2e%2e%2fjacquard.db')).code === 404);
  t('écriture refusée (405)', (await appel('/api/appli/maj/latest.yml', { id: 'proprio' }, 'PUT')).code === 405);
  const v = await appel('/api/appli/maj');
  t('liste des versions publiées (signée ou non)', v.code === 200 && JSON.parse(v.corps).windows?.version === '0.1.1' && JSON.parse(v.corps).windows?.signee === true && JSON.parse(v.corps).linux === null);
  t('autre route : non prise', (await appel('/api/appli/autre')).pris === false);
  const vide = createAppliMaj({ dossier: () => join(racine, 'absent') });
  t('dossier absent : 404 propre', await (async () => { const res = { code: 0 }; await vide.routes({ method: 'GET' }, res, { p: '/api/appli/maj/latest.yml', U: { id: 'm' }, json: (r, c) => { r.code = c; } }); return res.code === 404; })());
}

// ---------------------------------------------------------------- publication
console.log('Publication');
{
  t('version suivante (patch)', versionSuivante('0.1.9') === '0.1.10' && versionSuivante('0.1.9', 'minor') === '0.2.0' && versionSuivante('0.1.9', 'major') === '1.0.0');
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const n = nomsArtefacts(pkg, '0.2.0');
  t('noms des fichiers construits', n.win32 === 'Jacquard-Setup-0.2.0.exe' && n.linux === 'Jacquard-0.2.0.AppImage', JSON.stringify(n));
  const src = join(racine, 'dist-Jacquard-Setup-0.2.0.exe'); writeFileSync(src, Buffer.from('MZ version 0.2.0'));
  const dossier = join(racine, 'publie');
  const r = await publierFichier({ source: src, dossier, nom: n.win32, version: '0.2.0', plateforme: 'win32' });
  const l = lireLatest(readFileSync(join(dossier, 'latest.yml'), 'utf8'));
  t('latest.yml publié, empreinte juste', l?.version === '0.2.0' && l.path === n.win32 && l.sha512 === sha(readFileSync(src)) && l.size === r.size);
  t('pas de fichier .copie qui traîne', !existsSync(join(dossier, 'latest.yml.copie')) && !existsSync(join(dossier, n.win32 + '.copie')));
  // Bout à bout : ce que le script publie, l'appli le télécharge et l'accepte (via la route du serveur) une fois signé.
  const { routes } = createAppliMaj({ dossier: () => dossier });
  const recuperer = async url => {
    const p = new URL(url).pathname; const res = { code: 0, corps: Buffer.alloc(0), writeHead(c) { this.code = c; }, write(b) { this.corps = Buffer.concat([this.corps, Buffer.from(b)]); return true; }, end(b) { if (b) this.write(b); }, on() { return this; }, once() { return this; }, emit() { return true; }, destroy() {} };
    await routes({ method: 'GET' }, res, { p, U: { id: 'proprio' }, json: (r, c, b) => { r.code = c; r.corps = Buffer.from(JSON.stringify(b)); } });
    const b = res.corps; return { ok: res.code === 200, status: res.code, text: async () => b.toString('utf8'), body: (async function* () { yield b; })() };
  };
  const a = appli('bout-a-bout', { recuperer, version: '0.1.10' });
  t('bout à bout : publié mais pas signé → refusé', /signature absente/.test((await a.m.verifier()).erreur || ''));
  // Signature (script de l’utilisateur) avec une clé jetable.
  let refus = ''; try { await signerDossier({ dossier, clePrivee: INTRUS.priv, clePubliqueAppli: CLE.pub }); } catch (e) { refus = e.message; }
  t('signer : clé privée ≠ clé publique de l’appli → rien signé', /ne correspond pas/.test(refus) && !existsSync(join(dossier, 'latest.yml.sig')));
  refus = ''; try { await signerDossier({ dossier, clePrivee: CLE.priv, clePubliqueAppli: null }); } catch (e) { refus = e.message; }
  t('signer : pas de clé publique dans l’appli → rien signé', /aucune clé publique/.test(refus) && !existsSync(join(dossier, 'latest.yml.sig')));
  const plan = await signerDossier({ dossier, clePrivee: CLE.priv, clePubliqueAppli: CLE.pub });
  t('signer : latest.yml signé', plan.length === 1 && plan[0].version === '0.2.0' && existsSync(join(dossier, 'latest.yml.sig')));
  t('bout à bout : publié → signé → servi → téléchargé → prêt', (await a.m.verifier()).statut === 'prete' && a.m.pret()?.version === '0.2.0');
  t('bout à bout : installation (signature relue) lancée', (await a.m.appliquer()).ok && a.lances.length === 1);
  // Republication : l'ancienne signature est retirée (à resigner).
  await publierFichier({ source: src, dossier, nom: n.win32, version: '0.2.0', plateforme: 'win32' });
  t('republication : ancienne signature effacée', !existsSync(join(dossier, 'latest.yml.sig')));
  // Installeur altéré sur le NAS : le script refuse de signer.
  writeFileSync(join(dossier, n.win32), 'MZ trafiqué');
  refus = ''; try { await signerDossier({ dossier, clePrivee: CLE.priv, clePubliqueAppli: CLE.pub }); } catch (e) { refus = e.message; }
  t('signer : installeur qui ne correspond pas au latest → rien signé', /ne correspond pas/.test(refus) && !existsSync(join(dossier, 'latest.yml.sig')));
  // Emplacement de la clé privée.
  const depot = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  t('clé privée refusée dans le dépôt, sur le NAS, sur un partage', !!cheminCleRefuse(join(depot, 'cle.pem'), depot) && !!cheminCleRefuse('/mnt/nas/Projets/jacquard/cle.pem', depot) && !!cheminCleRefuse('\\\\NAS\\home\\cle.pem', depot) && !cheminCleRefuse(join(racine, 'cle', 'cle-privee.pem'), depot));
  const jetable = join(racine, 'cle-jetable', 'cle-privee.pem');
  const cj = creerCle(jetable, { racine: depot });
  t('creer-cle (jetable) : paire Ed25519 écrite, clé publique affichable', /BEGIN PRIVATE KEY/.test(readFileSync(jetable, 'utf8')) && /BEGIN PUBLIC KEY/.test(cj.pemPublique) && existsSync(cj.publique));
  refus = ''; try { creerCle(jetable, { racine: depot }); } catch (e) { refus = e.message; }
  t('creer-cle : jamais d’écrasement', /déjà présente/.test(refus));
  const cleDepot = readFileSync(new URL('../electron/maj-cle-publique.cjs', import.meta.url), 'utf8');
  t('aucune clé privée dans le dépôt (maj-cle-publique.cjs)', !/PRIVATE KEY/.test(cleDepot));
}

console.log('Publication ratée : package.json restauré');
{
  const r = join(racine, 'depot-publie'); mkdirSync(r, { recursive: true });
  const pkgTexte = JSON.stringify({ name: 'jacquard', version: '0.3.0', build: { directories: { output: 'dist' }, nsis: { artifactName: 'Jacquard-Setup-${version}.${ext}' }, appImage: { artifactName: 'Jacquard-${version}.${ext}' } } }, null, 2);
  writeFileSync(join(r, 'package.json'), pkgTexte);
  const muet = () => {};
  let err = ''; try { await publier(['--dossier', join(r, 'inst'), '--plateformes', 'win,linux'], { racine: r, construire: () => ({ status: 1 }), log: muet }); } catch (e) { err = e.message; }
  t('construction en échec → package.json restauré', /construction en échec/.test(err) && readFileSync(join(r, 'package.json'), 'utf8') === pkgTexte, err);
  // Construction « réussie » mais un seul des deux fichiers produit : rien copié, package.json restauré.
  err = ''; try { await publier(['--dossier', join(r, 'inst'), '--plateformes', 'win,linux'], { racine: r, log: muet, construire: () => { mkdirSync(join(r, 'dist'), { recursive: true }); writeFileSync(join(r, 'dist', 'Jacquard-Setup-0.3.1.exe'), 'MZ'); return { status: 0 }; } }); } catch (e) { err = e.message; }
  t('fichier construit manquant → rien publié, package.json restauré', /introuvable/.test(err) && readFileSync(join(r, 'package.json'), 'utf8') === pkgTexte && !existsSync(join(r, 'inst', 'Jacquard-Setup-0.3.1.exe')) && !existsSync(join(r, 'inst', 'latest.yml')), err);
  // Réussite : package.json garde la nouvelle version.
  const ok2 = await publier(['--dossier', join(r, 'inst'), '--plateformes', 'win'], { racine: r, log: muet, construire: () => ({ status: 0 }) });
  t('publication réussie → package.json à la nouvelle version', ok2.version === '0.3.1' && JSON.parse(readFileSync(join(r, 'package.json'), 'utf8')).version === '0.3.1' && existsSync(join(r, 'inst', 'latest.yml')));
}

rmSync(racine, { recursive: true, force: true });
console.log(`\n${ok} réussi(s), ${ko} en échec`);
process.exit(ko ? 1 : 0);
