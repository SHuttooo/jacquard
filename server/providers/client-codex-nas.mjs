import net from 'node:net';
import { mkdtempSync, rmSync, lstatSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

export const ipcNas = '/app/data/superviseur-codex';
const socketNas = join(ipcNas, 'socket');

export function superviseurNasPresent() {
  try { return process.platform === 'linux' && lstatSync(socketNas).isSocket(); }
  catch { return false; }
}

// Interrupteur de la route conversationnelle, posé par l'hôte (maj.sh conversation-activer) après son propre contrôle.
// Elle s'active et se coupe sans redéployer ni toucher au lanceur natif. Fichier ordinaire contenant « actif ».
export const interrupteurNas = join(ipcNas, 'conversation');
export function routeConversationNas({ fichier = interrupteurNas, present = superviseurNasPresent } = {}) {
  try {
    const st = lstatSync(fichier);
    return st.isFile() && st.size < 64 && readFileSync(fichier, 'utf8').trim() === 'actif' && present();
  } catch { return false; }
}

function connecter(tour, chantier = '', verification = false) {
  if (!/^tour-[a-zA-Z0-9]{6}$/.test(tour)) throw new Error('Dossier du tour NAS invalide');
  if (chantier && !/^[A-Za-z0-9_-]{1,8}$/.test(chantier)) throw new Error('Chantier NAS invalide');
  const connexion = net.connect(socketNas);
  connexion.once('connect', () => connexion.write(JSON.stringify(verification ? { tour, verification: true } : chantier ? { tour, chantier } : { tour }) + '\n'));
  return connexion;
}

export async function verifierSuperviseurNas() {
  const dossier = mkdtempSync(join(ipcNas, 'tour-'));
  let connexion;
  try {
    connexion = connecter(basename(dossier));
    connexion.setTimeout(30000, () => connexion.destroy(new Error('Délai du prévol Codex NAS dépassé')));
    const lignes = createInterface({ input: connexion });
    const iter = lignes[Symbol.asyncIterator]();
    connexion.on('error', () => lignes.close());
    async function requete(id, method, params) {
      connexion.write(JSON.stringify({ id, method, params }) + '\n');
      for (;;) {
        const { done, value } = await iter.next();
        if (done) throw new Error('Superviseur NAS interrompu au prévol ' + method);
        const reponse = JSON.parse(value);
        if (reponse.id !== id) continue;
        if (reponse.error) throw new Error('Prévol NAS refusé pour ' + method);
        return reponse.result;
      }
    }
    await new Promise((ok, ko) => { connexion.once('connect', ok); connexion.once('error', ko); });
    const init = await requete(1, 'initialize', { clientInfo: { name: 'jacquard_prevol', version: '1' }, capabilities: {} });
    if (!init?.userAgent) throw new Error('Le superviseur NAS ne confirme pas le lancement de Codex');
    connexion.write(JSON.stringify({ method: 'initialized', params: {} }) + '\n');
    // account/read peut contacter le fournisseur pour identifier le workspace.
    // Le tour le vérifie après ouverture de son proxy et avant toute génération.
    return { ok: true };
  } finally {
    connexion?.destroy();
    rmSync(dossier, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const verification = process.argv[3] === '--verification';
  const connexion = connecter(process.argv[2], verification ? '' : process.argv[3] || '', verification);
  connexion.once('connect', () => process.stdin.pipe(connexion));
  connexion.pipe(process.stdout);
  connexion.on('error', e => { process.stderr.write('Superviseur Codex NAS : ' + e.message + '\n'); process.exitCode = 1; });
  connexion.once('close', () => { process.stdin.unpipe(connexion); process.stdin.pause(); });
  process.stdout.on('error', () => connexion.destroy());
  process.stdin.on('error', () => connexion.destroy());
  process.once('SIGTERM', () => connexion.destroy());
}
