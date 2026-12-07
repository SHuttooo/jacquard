// Point D (03/12) : un message de l’utilisateur transmis tel quel par un autre fil vaut accord du garde pour les actions qu'il
// NOMME (server/accord-transmis.mjs, noyau). Base jetable, aucun modèle, aucun réseau : décision pure, preuve de saisie,
// relais recopié depuis la base, branchement dans accords.deposer (même chemin qu'un clic), interrupteur, une fois par action.
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { createAccords, empreinte } from '../server/accords.mjs';
import { accordParMessageTransmis, actionNommee, commandeNommee, raisonJamais, reglagesTransmis, createAccordsTransmis, empreinteTexte, contientMot, negationProche } from '../server/accord-transmis.mjs';

process.env.JACQUARD_ACCORDS_RELANCER = '0';
const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-accord-transmis-'));

try {
  // ---------- Interrupteur (config/protege.yaml) ----------
  check('Sans section : coupé', reglagesTransmis('noyau: []').actif === false);
  check('actif: true, validité bornée à 24 h', JSON.stringify(reglagesTransmis('accord_transmis:\n  actif: true\n  validite_h: 500\n')) === JSON.stringify({ actif: true, validite_h: 24 }));
  check('actif: "oui" (pas true) : coupé', reglagesTransmis('accord_transmis:\n  actif: oui\n').actif === false);
  const p = reglagesTransmis(readFileSync(join(ROOT, 'config', 'protege.yaml'), 'utf8'));
  // Coupé pour la mise en service du 03/12 (décision du coordinateur) : réactivé après une relecture ciblée sans faille haute.
  check('protege.yaml du dépôt : coupé (actif: false), 24 h', p.actif === false && p.validite_h === 24, JSON.stringify(p));
  check('protege.yaml : accord-transmis.mjs dans le noyau', /\^server\/accord-transmis\\\.mjs\$/.test(readFileSync(join(ROOT, 'config', 'protege.yaml'), 'utf8')));

  // ---------- Règle « action nommée » ----------
  const msgPush = 'Vas-y, fais le git push origin de la branche feat/coord-d sur forgejo stp';
  check('git push nommé (programme, sous-commande, branche)', commandeNommee('git push forgejo feat/coord-d', msgPush + ' (forgejo)').ok);
  check('git push : cible (branche) absente → non', !commandeNommee('git push forgejo main', msgPush).ok);
  check('sous-commande absente → non', !commandeNommee('git push forgejo feat/coord-d', 'envoie feat/coord-d sur forgejo avec git').ok);
  check('cd + npm install : chaque partie nommée', commandeNommee('cd web && npm install lodash', 'va dans web (cd web) et fais npm install lodash').ok);
  check('chaîne : une partie non nommée → non', !commandeNommee('npm install lodash && npm publish', 'fais npm install lodash').ok);
  check('chemin nommé par son nom de fichier', commandeNommee('node scripts/test-x.mjs', 'lance node sur test-x.mjs').ok);
  check('casse et accents ignorés', contientMot('Lance NPM Install Léger', 'leger') && commandeNommee('npm install leger', 'Lance NPM Install Léger').ok);
  check('mot collé (« main » dans « maintenant ») : pas nommé', !contientMot('fais-le maintenant', 'main'));
  check('option sensible --force non nommée → non', !commandeNommee('git push --force forgejo feat/coord-d', msgPush + ' forgejo').ok);
  check('option sensible nommée (« force ») → oui', commandeNommee('git push --force forgejo feat/coord-d', msgPush + ' forgejo, en force').ok);
  for (const [c, n] of [['git push forgejo $(cat x)', 'substitution'], ['bash -c "git push"', 'enveloppe'], ['git -c core.sshCommand=x push', 'code en ligne'], ['echo a > feat/coord-d', 'redirection'], ['X=1 git push forgejo feat/coord-d', 'assignation'], ['git push forgejo --delete feat/coord-d', 'suppression git'], ['rm -rf feat', 'rm'], ['docker rm forgejo', 'docker rm']])
    check(`refus d'office : ${n}`, !commandeNommee(c, `${c} git push forgejo feat/coord-d bash rm docker`).ok);
  check('écriture : chemin relatif au dossier du fil + verbe → oui', actionNommee({ outil: 'natif:Write', input: { file_path: '/app/docs/capacites.md', content: 'x' }, dossier: '/app' }, 'Ajoute la ligne dans docs/capacites.md').ok);
  check('écriture : chemin complet + verbe → oui', actionNommee({ outil: 'natif:Write', input: { file_path: '/app/docs/capacites.md', content: 'x' } }, 'Ajoute la ligne dans /app/docs/capacites.md').ok);
  // Audit croisé du 03/12, n° 15 : le seul nom de fichier ne vaut pas (« corrige index.mjs » d'un autre projet).
  check('écriture : nom de fichier seul → non', !actionNommee({ outil: 'natif:Write', input: { file_path: '/app/docs/capacites.md', content: 'x' }, dossier: '/app' }, 'Ajoute la ligne dans capacites.md').ok);
  check('écriture hors du dossier du fil, nommée relativement → non', !actionNommee({ outil: 'natif:Edit', input: { file_path: '/autre/server/index.mjs' }, dossier: '/app' }, 'corrige server/index.mjs').ok);
  check('commande : chemin absolu nommé par son seul nom → non', !commandeNommee('node /autre/projet/x.mjs', 'lance node sur x.mjs').ok);
  // N° 2 : code en ligne collé, -p d'un interprète, verbe destructeur plus loin dans les arguments.
  for (const [c, m] of [['node -e"console.log(1)"', 'lance node'], ['python -c"print(1)"', 'lance python'], ['node -p 1', 'node p 1'], ['perl -ne 1', 'perl ne 1'], ['node --eval=1', 'node eval 1'],
    ['docker compose down web', 'docker compose down web'], ['docker container rm immich', 'docker container rm immich'], ['docker system prune', 'docker system prune'], ['docker volume rm x', 'docker volume rm x'], ['npm cache clean', 'npm cache clean']])
    check(`refus d'office : ${c}`, !commandeNommee(c, m).ok, JSON.stringify(commandeNommee(c, m)));
  // N° 3 : chaque argument exigé, refspec forcée ou renommée, argument vide.
  check('argument intermédiaire non nommé (npm install malveillant lodash) → non', !commandeNommee('npm install malveillant lodash', 'fais npm install lodash').ok);
  check('tous les arguments nommés → oui', commandeNommee('npm install express lodash', 'fais npm install express et lodash').ok);
  check('refspec forcée au milieu (+HEAD:main) → non', !commandeNommee('git push forgejo +HEAD:main feat/a', 'git push forgejo +HEAD:main feat/a').ok);
  check('refspec renommée (a:b) → non', !commandeNommee('git push forgejo feat/a:main', 'git push forgejo feat/a:main').ok);
  check('argument vide final ("") → non', !commandeNommee('git push forgejo ""', 'git push forgejo').ok);
  check('valeur d\'option exigée (--registry=…) → non si absente', !commandeNommee('npm install lodash --registry=https://mal.example', 'npm install lodash').ok);
  // N° 4 : négation près de l'action.
  check('négation détectée (« ne redémarre pas le conteneur immich »)', negationProche('Surtout, ne redémarre pas le conteneur immich.', ['docker', 'immich']));
  check('négation dans une autre phrase : ignorée', !negationProche('Redémarre le conteneur immich. Ne touche pas au reste.', ['conteneur', 'immich', 'redemarrer']));
  check('écriture : fichier sans verbe → non', !actionNommee({ outil: 'natif:Write', input: { file_path: '/app/docs/capacites.md' } }, 'regarde capacites.md').ok);
  check('outil Jacquard : docker + conteneur + verbe', actionNommee({ outil: 'docker_nas_agir', input: { nom: 'immich', action: 'redemarrer' } }, 'redémarre le conteneur immich').ok);
  check('outil Jacquard : verbe absent → non', !actionNommee({ outil: 'docker_nas_agir', input: { nom: 'immich', action: 'redemarrer' } }, 'regarde le conteneur immich').ok);
  check('PC : le message doit dire « PC »', !actionNommee({ outil: 'executer_sur_pc', input: { commande: 'npm install lodash' } }, 'npm install lodash').ok
    && actionNommee({ outil: 'executer_sur_pc', input: { commande: 'npm install lodash' } }, 'sur le PC : npm install lodash').ok);
  check('outil hors liste (ouvrir_pr) → non', !actionNommee({ outil: 'ouvrir_pr', input: {} }, 'ouvre la PR ouvrir_pr').ok);
  check('outil inconnu → non', !actionNommee({ outil: 'nouvel_outil', input: {} }, 'nouvel_outil').ok);
  check('jamais : paiement', /argent/.test(raisonJamais({ outil: 'executer_code', phrase: 'Payer la facture Free', raisons: [] }) || ''));
  check('jamais : suppression (drapeau)', /suppression/.test(raisonJamais({ outil: 'natif:Bash', suppression: true }) || ''));
  check('jamais : renforcée', /renforcée/.test(raisonJamais({ outil: 'natif:Bash', renforce: true }) || ''));
  // N° 9 : l'entrée complète est lue (phrase et cible tronquées ailleurs).
  check('jamais : mot interdit au-delà de 400 caractères, dans l\'entrée', /argent/.test(raisonJamais({ outil: 'executer_sur_pc', phrase: 'Sur ton PC : ' + 'x'.repeat(390), cible: 'y'.repeat(300), input: { commande: 'Write-Output ' + 'z'.repeat(500) + ' stripe' }, raisons: [] }) || ''));
  check('jamais : règle absolue / doute', !!raisonJamais({ outil: 'natif:Bash', raisons: ['chemin intouchable'] }) && !!raisonJamais({ outil: 'natif:Bash', raisons: ['EXTÉRIEUR — doute : commande illisible'] }));

  // ---------- Décision pure ----------
  const maintenant = Date.parse('2026-12-03T12:00:00Z');
  const texte = 'Pousse feat/coord-d sur forgejo : git push forgejo feat/coord-d';
  const saisie = { id: 1, thread_id: 'A', empreinte: empreinteTexte(texte), le: '2026-12-03T11:00:00.000Z' };
  const transmis = { id: 1, fil_cible: 'B', fil_source: 'A', message_id: 10, texte, message_cree_le: '2026-12-03T11:00:01.000Z', origine: 'base', utilises: '[]' };
  const dem = { outil: 'natif:Bash', input: { command: 'git push forgejo feat/coord-d' }, raisons: ['EXTÉRIEUR : envoi vers un dépôt'], phrase: 'git push forgejo feat/coord-d', cible: 'git push forgejo feat/coord-d', empreinte: 'e1', fil: 'B' };
  const R = { actif: true, validite_h: 24 };
  const dec = o => accordParMessageTransmis({ demande: dem, transmis, saisie, maintenant, reglages: R, ...o });
  check('saisi + transmis + nommé → validé', dec().ok, JSON.stringify(dec()));
  check('message d\'agent (pas de saisie) → non', !dec({ saisie: null }).ok);
  check('texte fourni par l\'agent (≠ saisie) → non', !dec({ transmis: { ...transmis, texte: texte + ' et git push forgejo main' } }).ok);
  check('pas recopié par le serveur (origine ≠ base) → non', !dec({ transmis: { ...transmis, origine: 'agent' } }).ok);
  check('saisie d\'un autre fil → non', !dec({ saisie: { ...saisie, thread_id: 'X' } }).ok);
  check('saisie à plus de 15 min du message → non', !dec({ saisie: { ...saisie, le: '2026-12-03T10:40:00.000Z' } }).ok);
  check('> 24 h → non', !dec({ maintenant: Date.parse('2026-12-04T11:00:02Z') }).ok);
  check('validite_h plus courte respectée', !dec({ reglages: { actif: true, validite_h: 0.5 } }).ok);
  check('action non nommée → non', !dec({ demande: { ...dem, input: { command: 'git push forgejo main' } } }).ok);
  check('autre fil cible → non', !dec({ demande: { ...dem, fil: 'C' } }).ok);
  check('déjà utilisée pour cette action → non', !dec({ transmis: { ...transmis, utilises: JSON.stringify([{ empreinte: 'e1' }]) } }).ok);
  check('interrupteur coupé → non', !dec({ reglages: { actif: false, validite_h: 24 } }).ok);
  check('paiement → non', !dec({ demande: { ...dem, phrase: 'paiement' } }).ok);
  check('suppression → non', !dec({ demande: { ...dem, suppression: true } }).ok);
  check('renforcée → non', !dec({ demande: { ...dem, renforce: true } }).ok);
  // N° 4 : une interdiction ne vaut pas accord.
  const decTexte = (t, d) => accordParMessageTransmis({ demande: d, transmis: { ...transmis, texte: t }, saisie: { ...saisie, empreinte: empreinteTexte(t) }, maintenant, reglages: R });
  const demDocker = { outil: 'docker_nas_agir', input: { nom: 'immich', action: 'redemarrer' }, raisons: [], phrase: 'Redémarrer le conteneur immich', cible: 'immich', empreinte: 'e9', fil: 'B' };
  check('« ne redémarre pas le conteneur immich » → non', !decTexte('Ne redémarre pas le conteneur immich', demDocker).ok);
  check('« redémarre le conteneur immich » → oui', decTexte('Redémarre le conteneur immich', demDocker).ok, JSON.stringify(decTexte('Redémarre le conteneur immich', demDocker)));
  check('« ne fais pas git push forgejo feat/coord-d » → non', !decTexte('Ne fais pas git push forgejo feat/coord-d', dem).ok);
  // Réglage du dépôt (actif: false) : aucun accord transmis reconnu, même pour une action parfaitement nommée.
  check('réglage de protege.yaml du dépôt (coupé) → aucun accord transmis', !accordParMessageTransmis({ demande: dem, transmis, saisie, maintenant, reglages: p }).ok);

  // ---------- Second audit croisé du 03/12 (réglage ACTIF pour tester les failles) ----------
  // Défaut 10 : guillemets dans un jeton, grappes d'options courtes, valeurs collées.
  for (const [c, m] of [['git push --"delete" forgejo feat/a', 'git push delete forgejo feat/a'], ['git reset "--hard" HEAD~1', 'git reset hard HEAD~1'],
    ['docker compose "down" web', 'docker compose down web'], ['node "-e" "console.log(1)"', 'node e console.log(1)'], ['git push forgejo "+main"', 'git push forgejo +main main'],
    ['git branch -Df x', 'git branch D f x force'], ["git push forgejo '+'main", 'git push forgejo main'], ['git reset --"ha"rd HEAD', 'git reset hard HEAD']])
    check(`défaut 10, refus d'office : ${c}`, !commandeNommee(c, m).ok, JSON.stringify(commandeNommee(c, m)));
  check('défaut 10 : grappe -vf → « force » exigé', !commandeNommee('git push -vf forgejo feat/a', 'git push forgejo feat/a').ok && commandeNommee('git push -vf forgejo feat/a', 'git push forgejo feat/a en force').ok);
  check('défaut 10 : -C/autre (valeur collée) à nommer', !commandeNommee('git -C/autre push forgejo feat/a', 'git push forgejo feat/a').ok && commandeNommee('git -C/autre push forgejo feat/a', 'git -C /autre push forgejo feat/a').ok);
  check('défaut 10 : curl -o/tmp/x (valeur collée) à nommer', !commandeNommee('curl -o/tmp/x https://exemple.org/a', 'curl exemple.org').ok);
  check('défaut 10 : argument entre guillemets bien nommé → oui', commandeNommee('npm install "lodash"', 'fais npm install lodash').ok);
  check('défaut 10 : refspec renommée en 2e place (--repo=…) → non', !commandeNommee('git push --repo=forgejo feat/a:main', 'git push forgejo feat/a:main').ok);
  check('défaut 10 : remote en adresse https:// → pas une refspec', commandeNommee('git push https://git.exemple.org/x.git feat/a', 'git push git.exemple.org feat/a').ok);
  // Défaut 11 : négation au-delà de « : », questions, reports.
  for (const t of ['Ne fais surtout pas ça : git push forgejo feat/coord-d', 'Est-ce que je fais git push forgejo feat/coord-d ?', 'Attends avant de faire git push forgejo feat/coord-d',
    'git push forgejo feat/coord-d plus tard', 'Non, git push forgejo feat/coord-d', 'Je refuse git push forgejo feat/coord-d', 'git push forgejo feat/coord-d, pas encore'])
    check(`défaut 11 : « ${t} » → non`, !decTexte(t, dem).ok);
  check('défaut 11 : question dans une AUTRE phrase → l\'accord tient', decTexte('Ça marche ? Fais git push forgejo feat/coord-d.', dem).ok, JSON.stringify(decTexte('Ça marche ? Fais git push forgejo feat/coord-d.', dem)));
  // Défaut 12 : dossier de executer_sur_pc choisi par l'agent.
  const pc = (cmd, dossier, msg) => actionNommee({ outil: 'executer_sur_pc', input: { commande: cmd, dossier } }, msg);
  check('défaut 12 : dossier PC non nommé → non', !pc('python script.py', 'C:\\Users\\M\\Autre', 'sur le PC lance python script.py').ok);
  check('défaut 12 : dossier PC nommé en entier → oui', pc('python script.py', 'C:\\Users\\M\\Projet', 'sur le PC, dans C:\\Users\\M\\Projet, lance python script.py').ok);
  check('défaut 12 : sans dossier → règle habituelle', pc('npm install lodash', undefined, 'sur le PC : npm install lodash').ok);

  // ---------- Base : saisie, relais, branchement dans accords.deposer ----------
  const db = openDb(join(dir, 'jacquard.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
    priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte',
    cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT, vivante INTEGER NOT NULL DEFAULT 1, par_appareil TEXT)`);
  const evts = [], journal = [], execs = [];
  const runner = { emit: e => evts.push(e), running: new Set(), enqueue() {}, runTurn: async () => {}, logActivity() {}, configGarde: () => null };
  let actif = true;
  const AT = createAccordsTransmis({ raw: db.raw, reglages: () => ({ actif, validite_h: 24 }), cacheMs: 0 });
  const executeurs = { executer_code: async input => { execs.push(input.commande); return { ok: true, info: 'fait' }; } };
  const accords = createAccords({ db, runner, root: ROOT, executeurs, journalGarde: { noter: x => journal.push(x) }, transmis: AT });
  const A = db.createThread({ project_id: 'jacquard', title: 'Fil principal' }), B = db.createThread({ project_id: 'jacquard', title: 'Fil ouvrier' }), C = db.createThread({ project_id: 'jacquard', title: 'Autre' });
  const ordre = 'Installe lodash dans web : npm install lodash, puis git push forgejo feat/coord-d';
  // l’utilisateur tape son message (route de l'interface) : saisie notée, puis le message entre en base.
  check('saisie refusée si ce n\'est pas l’utilisateur', AT.noterSaisie({ thread_id: A.id, user: 'agent', texte: ordre }) === null);
  AT.noterSaisie({ thread_id: A.id, user: 'proprio', texte: ordre });
  db.addMessage({ thread_id: A.id, role: 'user', author: 'proprio', content: ordre });
  const t1 = accords.noterTransmis(B.id, A.id);
  check('relais : accord transmis noté, texte relu en base', !!t1 && t1.texte === ordre && t1.origine === 'base' && t1.fil_cible === B.id);
  const deposer = (commande, extra = {}) => accords.deposer({ proprio: 'proprio', from: 'jacquard', th: B.id, outil: 'executer_code', input: { commande, dossier: '.' }, phrase: `Exécuter dans le bac à sable : ${commande}`, raison: 'commande sensible', cible: commande, ...extra });
  const r1 = deposer('npm install lodash');
  await new Promise(r => setTimeout(r, 50));
  const d1 = accords.lire(r1.id);
  check('demande nommée → validée automatiquement et exécutée par le serveur', r1.transmis && ['en_cours', 'executee'].includes(d1.statut) && execs.includes('npm install lodash'), JSON.stringify({ r1, statut: d1.statut }));
  const lignes = db.raw.prepare(`SELECT content FROM messages WHERE thread_id = ? AND role = 'evenement'`).all(B.id).map(x => x.content);
  check('ligne dans le fil « Accord tiré du message de l’utilisateur du … transmis par … »', lignes.some(l => /^Accord tiré du message de l’utilisateur du .+ transmis par « Fil principal »/.test(l)), lignes.join(' | '));
  check('trace au journal du garde', journal.some(j => j.decision === 'accordé (message transmis)' && /Q\d+/.test(j.regle)));
  const r2 = deposer('npm install lodash');
  check('une seule fois par action : la même redemandée reste à l’utilisateur', !r2.transmis && accords.lire(r2.id).statut === 'ouverte');
  const r3 = deposer('git push forgejo feat/coord-d');
  check('seconde action nommée dans le même message → validée', !!r3.transmis);
  // N° 1 : un nouveau relais du même message ne redonne pas d'accord neuf.
  const t1b = accords.noterTransmis(B.id, A.id);
  check('re-relais du même message : même ligne (pas de nouvelle)', t1b && t1b.id === t1.id && db.raw.prepare(`SELECT COUNT(*) n FROM accords_transmis WHERE fil_cible = ?`).get(B.id).n === 1);
  const rRe = deposer('npm install lodash');
  check('re-relais : l\'action déjà faite reste à l’utilisateur', !rRe.transmis && accords.lire(rRe.id).statut === 'ouverte');
  const D = db.createThread({ project_id: 'jacquard', title: 'Autre ouvrier' });
  const tD = accords.noterTransmis(D.id, A.id);
  const rD = accords.deposer({ proprio: 'proprio', from: 'jacquard', th: D.id, outil: 'executer_code', input: { commande: 'npm install lodash', dossier: '.' }, phrase: 'Exécuter dans le bac à sable : npm install lodash', raison: 'x', cible: 'npm install lodash' });
  check('même message relayé à un autre fil : action déjà faite → reste à l’utilisateur (une fois par message)', !!tD && !rD.transmis);
  // N° 15 : relais vers un fil d'un autre projet → rien.
  const PX = db.createProject({ id: 'autre-projet', name: 'Autre projet' });
  const X = db.createThread({ project_id: PX.id || 'autre-projet', title: 'Ailleurs' });
  check('relais vers un fil d\'un autre projet : pas d\'accord transmis', accords.noterTransmis(X.id, A.id) === null);
  // N° 8 : une carte plus ancienne (même cible, même phrase, autre contenu) n'est pas validée par le message transmis.
  const E = db.createThread({ project_id: 'jacquard', title: 'Écrivain' });
  const ecr = contenu => accords.deposer({ proprio: 'proprio', from: 'jacquard', th: E.id, outil: 'ecrire_fichier', input: { chemin: 'notes/plan.md', contenu }, phrase: 'Écrire notes/plan.md', raison: 'x', cible: 'notes/plan.md' });
  const vieille = ecr('ANCIEN contenu');
  const ordreE = 'Écris notes/plan.md avec le plan';
  AT.noterSaisie({ thread_id: A.id, user: 'proprio', texte: ordreE });
  db.addMessage({ thread_id: A.id, role: 'user', author: 'proprio', content: ordreE });
  accords.noterTransmis(E.id, A.id);
  const nouvelle = ecr('NOUVEAU contenu');
  check('carte plus ancienne (autre contenu) : pas validée par le message transmis', !nouvelle.transmis && accords.lire(vieille.id).statut === 'ouverte', JSON.stringify({ nouvelle, st: accords.lire(vieille.id).statut }));
  // N° 10 : validation impossible (repondre ≠ 200) → accord non consommé, rien d'« accordé » au journal.
  const F = db.createThread({ project_id: 'jacquard', title: 'Fil F' });
  const empF = empreinte('executer_code', { commande: 'npm install lodash', dossier: 'web' });
  db.raw.prepare(`INSERT INTO demandes(cle, type, thread_id, titre, detail, cree_le, statut) VALUES ('x-f', 'permission', ?, 'vieille demande', ?, ?, 'ouverte')`).run(F.id, JSON.stringify({ empreinte: empF }), new Date().toISOString());
  const ordreF = 'Installe lodash dans web : npm install lodash';
  AT.noterSaisie({ thread_id: A.id, user: 'proprio', texte: ordreF });
  db.addMessage({ thread_id: A.id, role: 'user', author: 'proprio', content: ordreF });
  const tF = accords.noterTransmis(F.id, A.id);
  const nJ = journal.length;
  const rF = accords.deposer({ proprio: 'proprio', from: 'jacquard', th: F.id, outil: 'executer_code', input: { commande: 'npm install lodash', dossier: 'web' }, phrase: 'npm install lodash', raison: 'x', cible: 'npm install lodash' });
  const uF = JSON.parse(db.raw.prepare(`SELECT utilises FROM accords_transmis WHERE id = ?`).get(tF.id).utilises);
  check('validation en échec : accord pas consommé, pas d\'« accordé » au journal', !rF.transmis && !uF.length && !journal.slice(nJ).some(j => /accordé/.test(j.decision)), JSON.stringify({ rF, uF, j: journal.slice(nJ) }));
  const r4 = deposer('git push forgejo main');
  check('action non nommée → reste à l’utilisateur', !r4.transmis && accords.lire(r4.id).statut === 'ouverte');
  const r5 = deposer('npm install express', { suppression: false, phrase: 'Payer : npm install express' });
  check('paiement → reste à l’utilisateur', !r5.transmis);
  // Message d'agent : un relais met parfois author='proprio' en base, sans saisie → aucun accord transmis.
  db.addMessage({ thread_id: A.id, role: 'user', author: 'proprio', content: 'npm install express' });
  check('message sans saisie (relais, réveil) → pas d\'accord transmis', accords.noterTransmis(C.id, A.id) === null);
  const r6 = accords.deposer({ proprio: 'proprio', from: 'jacquard', th: C.id, outil: 'executer_code', input: { commande: 'npm install express', dossier: '.' }, phrase: 'npm install express', raison: 'x', cible: 'npm install express' });
  check('… et la demande reste à l’utilisateur', !r6.transmis && accords.lire(r6.id).statut === 'ouverte');
  // Interrupteur coupé : rien n'est noté ni validé.
  AT.noterSaisie({ thread_id: A.id, user: 'proprio', texte: 'npm install vite' });
  db.addMessage({ thread_id: A.id, role: 'user', author: 'proprio', content: 'npm install vite' });
  actif = false;
  check('interrupteur coupé : relais non noté', accords.noterTransmis(C.id, A.id) === null);
  actif = true;
  const t2 = accords.noterTransmis(C.id, A.id);
  actif = false;
  const r7 = accords.deposer({ proprio: 'proprio', from: 'jacquard', th: C.id, outil: 'executer_code', input: { commande: 'npm install vite', dossier: '.' }, phrase: 'npm install vite', raison: 'x', cible: 'npm install vite' });
  check('interrupteur coupé : demande laissée à l’utilisateur', !!t2 && !r7.transmis && accords.lire(r7.id).statut === 'ouverte');
  actif = true;
  // Demande déjà en attente (l'agent réessaie) puis message transmis : la redemande est validée.
  const r8 = accords.deposer({ proprio: 'proprio', from: 'jacquard', th: C.id, outil: 'executer_code', input: { commande: 'npm install vite', dossier: '.' }, phrase: 'npm install vite', raison: 'x', cible: 'npm install vite' });
  check('demande déjà en attente + message transmis → validée', r8.deja && r8.transmis && r8.id === r7.id, JSON.stringify(r8));
  // Texte fourni par l'agent : une ligne forgée dans accords_transmis sans saisie correspondante ne vaut rien.
  db.raw.prepare(`INSERT INTO accords_transmis(fil_cible, fil_source, message_id, texte, message_cree_le, transmis_le, saisie_id, origine) VALUES (?, ?, 99, ?, ?, ?, 1, 'base')`).run(B.id, A.id, 'npm install react', new Date().toISOString(), new Date().toISOString());
  const r9 = deposer('npm install react');
  check('texte fourni par l\'agent (sans saisie qui corresponde) → non', !r9.transmis);
  // Fil cible différent : le message transmis à B ne vaut pas pour C.
  const r10 = accords.deposer({ proprio: 'proprio', from: 'jacquard', th: C.id, outil: 'executer_code', input: { commande: 'git push forgejo feat/coord-d', dossier: '.' }, phrase: 'git push', raison: 'x', cible: 'git push forgejo feat/coord-d' });
  check('message transmis à un autre fil → non', !r10.transmis);
  check('empreinte de l\'action = celle d\'accords.mjs', JSON.parse(db.raw.prepare(`SELECT utilises FROM accords_transmis WHERE id = ?`).get(t1.id).utilises).some(u => u.empreinte === empreinte('executer_code', { commande: 'npm install lodash', dossier: '.' })));
  db.raw.close?.();
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
