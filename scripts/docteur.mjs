import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';

async function verifierCodex() {
  const enfant = spawn('codex', ['app-server', '--listen', 'stdio://'], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const sortie = once(enfant, 'close');
  // Une fermeture avant initialize doit aussi terminer la lecture.
  const lignes = createInterface({ input: enfant.stdout });
  const temporisateur = setTimeout(() => enfant.kill(), 10000);
  enfant.stdin.on('error', () => enfant.kill());
  try {
    await Promise.race([once(enfant, 'spawn'), sortie]);
    enfant.stdin.write(JSON.stringify({
      id: 1, method: 'initialize',
      params: { clientInfo: { name: 'jacquard_docteur', version: '1' }, capabilities: {} },
    }) + '\n');
    for await (const ligne of lignes) {
      const reponse = JSON.parse(ligne);
      if (reponse.id !== 1) continue;
      if (!reponse.result?.userAgent) throw new Error('initialisation refusée');
      enfant.stdin.end(JSON.stringify({ method: 'initialized' }) + '\n');
      return;
    }
    throw new Error('sortie avant la réponse initialize');
  } finally {
    clearTimeout(temporisateur);
    lignes.close();
    enfant.kill();
    await sortie;
  }
}

async function verifierServeur(adresse) {
  const reponse = await fetch(new URL('/api/sante', adresse), {
    signal: AbortSignal.timeout(8000), redirect: 'error',
  });
  const etat = await reponse.json();
  const manquants = ['base', 'interface', 'config'].filter(nom => etat[nom] !== true);
  if (!reponse.ok || etat.ok !== true || manquants.length) {
    throw new Error('contrôles en échec : ' + (manquants.join(', ') || reponse.status));
  }
}

const adresse = process.argv[2] || process.env.JACQUARD_URL;
if (!adresse || process.argv.length > 3) {
  console.error('Usage : npm run docteur -- <adresse du serveur Jacquard>');
  process.exitCode = 2;
} else {
  for (const [nom, verifier, conseil] of [
    ['Codex app-server local', verifierCodex, 'Vérifier la version de Codex et sa présence dans le PATH.'],
    ['Santé du serveur', () => verifierServeur(adresse), 'Vérifier la connexion, la base, les fichiers web et la configuration du serveur.'],
  ]) {
    try {
      await verifier();
      console.log('OK — ' + nom);
    } catch (erreur) {
      console.error('ÉCHEC — ' + nom + ' (' + erreur.message + '). ' + conseil);
      process.exitCode = 1;
    }
  }
}
