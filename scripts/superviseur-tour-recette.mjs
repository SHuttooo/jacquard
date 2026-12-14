// Superviseur HÔTE de recette. Le service et le worker n’ont aucun socket Docker.
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { realpathSync, lstatSync, chmodSync, unlinkSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import { creerProxyFournisseur } from './proxy-fournisseur-recette.mjs';
import { consommerTicketPlan, MODELE_PLAN_RECETTE } from '../server/providers/plan-recette.mjs';
const [racine, image, code, modules, seccomp, ticketPath] = process.argv.slice(2);
if (!racine || !/^sha256:[a-f0-9]{64}$/.test(image || ''))
    throw Error('Configuration hôte explicite requise');
const ipc = realpathSync(racine), socket = join(ipc, 'superviseur.sock');
const actifs = new Set();
let consommes = 0;
function ticketValide(fil) {
    if (!ticketPath)
        throw Error('Aucun ticket réel');
    const t = JSON.parse(readFileSync(ticketPath, 'utf8'));
    if (!/^[a-f0-9]{40}$/.test(t.sha || '') || t.sha !== readFileSync(join(code, 'CANDIDATE_SHA'), 'utf8').trim() || t.fil !== fil || t.modele !== MODELE_PLAN_RECETTE || t.effort !== 'low' || t.maximum !== 1)
        throw Error('Ticket réel non conforme');
    return t;
}
const docker = (...args) => execFileSync('docker', args, {
    encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe']
});
const verifier = c => {
    const h = c.HostConfig;
    if (!h.ReadonlyRootfs || h.NetworkMode !== 'none' || !h.CapDrop?.includes('ALL') || h.PidsLimit !== 128 || h.Memory !== 536870912 || c.Config.User !== '1000:10' || h.PidMode || h.IpcMode !== 'private' || h.CgroupnsMode !== 'private' || h.Privileged || h.CapAdd?.length || h.Binds.some(b => b.includes('docker.sock')))
        throw Error('Confinement non conforme');
    if (!h.SecurityOpt.some(s => s.includes('no-new-privileges')) || !h.SecurityOpt.some(s => s.startsWith('seccomp=')))
        throw Error('Protections manquantes');
};
const serveur = net.createServer(c => {
    let tampon = '', enfant, nom, proxy, appels = 0, reel = false, filCible, pret = false, preparation = false, ferme = false;
    const attente = [];
    const finir = () => { if (ferme)
        return; ferme = true; proxy?.fermer(); try {
        c.destroy();
    }
    catch { } if (nom) {
        try {
            docker('rm', '-f', nom);
        }
        catch { }
        actifs.delete(nom);
    } };
    const refuser = (id, message) => {
        console.log('RPC_REFUSE id_present=' + (id != null)); c.write(JSON.stringify({
        jsonrpc: '2.0', id, error: {
            code: -32001, message
        }
    }) + '\n'); };
    const acheminer = ligne => {
        let m;
        try {
            m = JSON.parse(ligne);
        }
        catch {
            refuser(null, 'JSON refusé');
            return;
        }
        const autorise = pret === 'mcp-probe' ? ['initialize', 'notifications/initialized', 'tools/list', 'tools/call'] : ['initialize', 'initialized', 'account/read', 'thread/start', 'mcpServerStatus/list', ...(reel ? ['turn/start'] : [])];
        if (!autorise.includes(m.method)) {
            refuser(m.id, 'Méthode hors prévol : budget génération = 0');
            return;
        }
        if (m.method === 'tools/call' && (++appels > 1 || m.params?.name !== 'plan_du_fil' || m.params?.arguments?.action !== 'voir' || Object.keys(m.params?.arguments || {}).some(k => k !== 'action'))) {
            refuser(m.id, 'Outil ou budget MCP refusé');
            return;
        }
        if (m.method === 'account/read' && m.params?.refreshToken !== false) {
            refuser(m.id, 'Rafraîchissement RPC refusé');
            return;
        }
        if (m.method === 'turn/start') {
            try {
                ticketValide(filCible);
                consommerTicketPlan(ticketPath, {fil:filCible,effort:m.params?.effort,input:m.params?.input});
                console.log('TICKET_UNIQUE_CONSOMME');
            }
            catch (e) {
                refuser(m.id, e.message);
                return;
            }
        }
        if (m.method === 'thread/start' && (m.params?.cwd !== '/tmp/projet' || m.params?.sandbox !== 'read-only' || m.params?.approvalPolicy !== 'never' || (reel && (m.params?.model !== MODELE_PLAN_RECETTE || m.params?.modelProvider !== 'openai')))) {
            refuser(m.id, 'Contexte thread refusé');
            return;
        }
        enfant.stdin.write(ligne + '\n');
    };
    c.on('data', async (b) => {
        tampon += b;
        if (preparation)
            return;
        if (tampon.length > 1048576) {
            finir();
            return;
        }
        let i;
        while ((i = tampon.indexOf('\n')) >= 0) {
            const ligne = tampon.slice(0, i);
            tampon = tampon.slice(i + 1);
            if (!ligne)
                continue;
            if (pret) {
                acheminer(ligne);
                continue;
            }
            try {
                preparation = true;
                const r = JSON.parse(ligne);
                if (Object.keys(r).some(k => !['version', 'dossier', 'mode', 'fil'].includes(k)) || r.version !== 1 || !['mcp-probe', 'app-server-probe', 'app-server-plan'].includes(r.mode))
                    throw Error('Requête refusée');
                if (consommes >= 3)
                    throw Error('Budget de trois workers épuisé');
                const feuille = basename(r.dossier);
                if (r.dossier !== '/recette/ipc/' + feuille || !/^tour-[a-zA-Z0-9]+$/.test(feuille))
                    throw Error('Dossier refusé');
                const dir = realpathSync(join(ipc, feuille));
                if (dir !== join(ipc, feuille) || !lstatSync(dir).isDirectory() || (lstatSync(dir).mode & 0o077) !== 0)
                    throw Error('IPC non privé');
                for (const n of ['mcp-jacquard.sock', 'mcp-jacquard-fichiers.sock'])
                    if (!lstatSync(join(dir, n)).isSocket())
                        throw Error('Socket MCP manquant');
                reel = r.mode === 'app-server-plan';
                filCible = r.fil;
                if (reel) {
                    ticketValide(r.fil);
                    if (existsSync(ticketPath + '.consomme'))
                        throw Error('Ticket déjà consommé');
                }
                const compte = join(ipc, '..', 'compte-prive');
                if (reel && (realpathSync(compte) !== compte.replace('/ipc/..', '') || (lstatSync(compte).mode & 0o077) !== 0 || !lstatSync(join(compte, 'auth.json')).isFile() || lstatSync(join(compte, 'auth.json')).isSymbolicLink()))
                    throw Error('Profil privé invalide');
                consommes++;
                nom = 'jacquard-tour-mcp-' + randomUUID();
                actifs.add(nom);
                if (reel)
                    proxy = await creerProxyFournisseur(join(dir, 'fournisseur.sock'));
                if (ferme) {
                    proxy?.fermer();
                    return;
                }
                docker('create', '--name', nom, '--label', 'jacquard.recette=' + basename(ipc.replace(/\/ipc$/, '')), '--init', '--read-only', '--network', 'none', '--user', '1000:10', '--cap-drop', 'ALL', '--pids-limit', '128', '--memory', '512m', '--ipc', 'private', '--cgroupns', 'private', '--security-opt', 'no-new-privileges', '--security-opt', 'seccomp=' + seccomp, '--security-opt', 'apparmor=unconfined', '--tmpfs', '/tmp:rw,nosuid,nodev,size=96m,mode=1777', '-v', code + ':/essai:ro', '-v', modules + ':/essai/node_modules:ro', '-v', dir + ':' + r.dossier + ':ro', ...(reel ? ['-v', compte + ':/compte-prive'] : []), '-e', 'JACQUARD_RECETTE_WORKER=1', '-i', '--entrypoint', 'node', image, '/essai/scripts/worker-tour-recette.mjs', r.mode, r.dossier);
                verifier(JSON.parse(docker('inspect', nom))[0]);
                console.log('CONFINE budget_generation=' + (reel ? 1 : 0) + ' mode=' + r.mode + ' nom=' + nom);
                pret = r.mode;
                preparation = false;
                enfant = spawn('docker', ['start', '-a', '-i', nom], {
                    stdio: ['pipe', 'pipe', 'pipe']
                });
                enfant.stdout.pipe(c, {
                    end: false
                });
                enfant.stderr.on('data', b => process.stderr.write(b));
                enfant.stdin.on('error', () => { });
                enfant.on('close', finir);
                enfant.on('error', finir);
            }
            catch (e) {
                refuser(null, e.message);
                setTimeout(finir, 100);
                return;
            }
        }
    });
    c.on('close', finir);
    c.on('error', finir);
    setTimeout(finir, 60000).unref();
});
serveur.listen(socket, () => { chmodSync(socket, 0o600); console.log('SUPERVISEUR_PRET'); });
const fermer = () => { for (const n of actifs) {
    try {
        docker('rm', '-f', n);
    }
    catch { }
} serveur.close(); try {
    unlinkSync(socket);
}
catch { } process.exit(); };
process.on('SIGTERM', fermer);
process.on('SIGINT', fermer);
