import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Le handshake ACP est indépendant de l'authentification. Un profil vide suffit.
export async function verifierAcpAgy(binaire, { executer = execFile } = {}) {
  const temporaire = await mkdtemp(join(tmpdir(), 'jacquard-agy-acp-'));
  try {
    const sortie = await new Promise((resolve, reject) => {
      const args = ['acp', '--stdio', '--sandbox', '--disable-telemetry',
        '--include-default-customizations=false', '--gemini-dir', temporaire];
      const env = {
        PATH: process.env.PATH, HOME: temporaire, USERPROFILE: temporaire,
        TMPDIR: temporaire, TEMP: temporaire, TMP: temporaire, APPDATA: temporaire, LOCALAPPDATA: temporaire,
      };
      if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
      let erreurEntree;
      const enfant = executer(binaire, args, {
        encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 128 * 1024,
        cwd: temporaire, windowsHide: true, env,
      }, (err, stdout) => {
        if (err) return reject(new Error(err.killed ? 'Délai ACP dépassé' : 'Échec du lancement ACP'));
        if (erreurEntree) return reject(new Error('Entrée ACP fermée avant initialize'));
        resolve(stdout);
      });
      enfant.stdin.on('error', erreur => { erreurEntree = erreur; });
      enfant.stdin.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {
        protocolVersion: 1, clientInfo: { name: 'jacquard', version: '1' },
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      } }) + '\n');
    });
    let reponse;
    for (const ligne of sortie.split('\n')) {
      if (!ligne.trim()) continue;
      const message = JSON.parse(ligne);
      if (message.jsonrpc === '2.0' && message.id === 1) reponse = message;
    }
    const init = reponse?.result;
    if (init?.protocolVersion !== 1) throw new Error('Initialisation ACP v1 non confirmée');
    return { ok: true, version: 1, version_agent: init.agentInfo?.version || null,
      reprise: init.agentCapabilities?.loadSession === true,
      instructions: init.agentCapabilities?._meta?.antigravity?.systemPrompt?.append === true };
  } catch (e) {
    return { ok: false, detail: e instanceof SyntaxError ? 'Réponse ACP illisible' : e.message };
  } finally {
    await rm(temporaire, { recursive: true, force: true });
  }
}
