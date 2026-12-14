// Transport de recette uniquement. Aucun accès Docker ; les décisions restent sur l’hôte.
import net from 'node:net';
const [socket, dossier, mode, fil] = process.argv.slice(2);
const connexion = net.connect(socket);
connexion.once('connect', () => {
    connexion.write(JSON.stringify({
        version: 1, dossier, mode, ...(fil ? {
            fil
        } : {})
    }) + '\n');
    process.stdin.pipe(connexion);
});
connexion.pipe(process.stdout);
connexion.on('error', () => { process.stderr.write('Superviseur de recette indisponible\n'); process.exitCode = 1; });
connexion.on('close', () => process.exit(process.exitCode || 0));
process.stdin.on('error', () => connexion.destroy());
process.on('SIGTERM', () => connexion.destroy());
