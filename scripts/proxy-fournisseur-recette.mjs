// CONNECT borné hôte : aucune clé, aucun cookie, aucun journal de contenu TLS.
import net from 'node:net';
import { lookup } from 'node:dns/promises';
import { chmodSync, unlinkSync } from 'node:fs';
const DOMAINES = new Set(['api.openai.com', 'chatgpt.com', 'auth.openai.com']);
const publicV4 = a => net.isIP(a) === 4 && !/^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|22[4-9]|23\d|24\d|25[0-5])(?:\.|$)/.test(a);
export async function creerProxyFournisseur(socket, {maximumConnexions = 16, resoudre = lookup, connecter = net.connect} = {}) {
    if (!Number.isInteger(maximumConnexions) || maximumConnexions < 1 || maximumConnexions > 16) throw Error('Budget CONNECT invalide');
    const connexions = new Set();
    let budget = maximumConnexions;
    const serveur = net.createServer(c => {
        connexions.add(c);
        let entete = '', amont, octets = 0, lance = false;
        const fermer = () => { c.destroy(); amont?.destroy(); connexions.delete(c); };
        const refuser = () => { c.end('REFUS\n'); };
        c.on('error', fermer);
        c.on('close', fermer);
        c.on('data', async (b) => {
            if (lance)
                return;
            entete += b;
            if (entete.length > 256) {
                refuser();
                return;
            }
            if (!entete.includes('\n'))
                return;
            lance = true;
            const cible = entete.trim().match(/^CONNECT ([a-z0-9.-]+):443$/);
            if (!cible || !DOMAINES.has(cible[1]) || budget-- <= 0) {
                refuser();
                return;
            }
            try {
                const adresses = await resoudre(cible[1], {
                    all: true, family: 4
                });
                const adresse = adresses.find(a => publicV4(a.address));
                if (!adresse)
                    throw Error('IP refusée');
                amont = connecter({
                    host: adresse.address, port: 443
                });
                amont.on('error', fermer);
                amont.on('close', fermer);
                amont.once('connect', () => { console.log('PROXY_TLS domaine=' + cible[1]); c.write('OK\n'); c.pipe(amont); amont.pipe(c); });
                c.on('data', d => { octets += d.length; if (octets > 4 * 1024 * 1024)
                    fermer(); });
            }
            catch {
                refuser();
            }
        });
        setTimeout(fermer, 15000).unref();
    });
    await new Promise((ok, ko) => { serveur.once('error', ko); serveur.listen(socket, ok); });
    chmodSync(socket, 0o600);
    return {
        fermer() { for (const c of connexions)
            c.destroy(); serveur.close(); try {
            unlinkSync(socket);
        }
        catch { } }
    };
}
