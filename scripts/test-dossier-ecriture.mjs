// Fiche d'évolution 291acd4d0e83 : un accord d'écriture sur un dossier monté en lecture seule (Administratif « :ro »)
// laissait l'agent buter sur EROFS. demander_dossier doit le détecter et le dire, sans déposer d'accord vain.
import { mkdtempSync, mkdirSync, chmodSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ecritureImpossible, messageEcritureImpossible } from '../server/dossier-ecriture.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const erreur = code => () => { const e = new Error(code); e.code = code; throw e; };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-dossier-ecriture-'));
try {
  // Reproduction : montage en lecture seule (accessSync W_OK rend EROFS, comme /mnt/nas/Administratif dans le conteneur).
  const r = ecritureImpossible('/mnt/essai/Administratif/Pro', { acces: erreur('EROFS'), existe: () => true });
  check('EROFS détecté (montage en lecture seule)', /lecture seule/.test(r || ''), r);
  check('Dossier inscriptible : aucune raison', ecritureImpossible(dir) === null);
  check('Sous-dossier pas encore créé : jugé sur son parent', ecritureImpossible(join(dir, 'a', 'b')) === null);
  check('Erreur inconnue : on ne bloque pas', ecritureImpossible(dir, { acces: erreur('EIO') }) === null);
  check('Chemin vide : rien', ecritureImpossible('') === null);
  // Droits réels refusés (hors root) : dossier en 555.
  if (process.getuid?.() !== 0 && process.platform !== 'win32') {
    const ro = join(dir, 'ro'); mkdirSync(ro); chmodSync(ro, 0o555);
    check('Dossier sans droit d’écriture (555) détecté', !!ecritureImpossible(ro), 'aucune raison rendue');
    chmodSync(ro, 0o755);
  }
  const m = messageEcritureImpossible('/mnt/nas/Administratif/Pro', 'montage en lecture seule');
  check('Message : dit que l’accord serait vain et propose la copie', /n'y changerait rien/.test(m) && /copie exacte/.test(m) && /ecriture: false/.test(m));
  // Branchements : la route des agents refuse avant de déposer l'accord, la validation différée le signale.
  const routes = readFileSync(join(ROOT, 'server', 'routes-agents.mjs'), 'utf8');
  const cas = routes.slice(routes.indexOf("case 'dossier':"), routes.indexOf("case 'classement':"));
  check('routes-agents : contrôle avant le dépôt de l’accord', cas.includes('ecritureImpossible(v.reel)') && cas.indexOf('ecritureImpossible(v.reel)') < cas.indexOf('accords.deposer'));
  const idx = readFileSync(join(ROOT, 'server', 'index.mjs'), 'utf8');
  const dos = idx.slice(idx.indexOf('async dossier(b, ctx)'), idx.indexOf('async connecteurs(b, ctx)'));
  check('index : la validation différée signale l’écriture impossible', dos.includes('ecritureImpossible(v.reel)'));
} finally { rmSync(dir, { recursive: true, force: true }); }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
