// Quota Antigravity : lecture de « agy -p /usage --output-format json », cache, erreurs. Sans appeler agy (exécution simulée).
import { lireQuotas, fenetresDepuisAgyUsage, _viderCacheAgy } from '../server/quota.mjs';

let ok = 0, ko = 0;
const check = (nom, cond, detail = '') => { cond ? ok++ : ko++; console.log(`${cond ? 'OK ' : 'KO '} ${nom}${cond ? '' : ' — ' + detail}`); };

// Sortie réelle observée avec agy 1.5.17 (descriptions raccourcies).
const SORTIE = JSON.stringify({
  conversation_id: '', status: 'SUCCESS', response: 'Gemini Models\tWeekly Limit Remaining\t99%\t2026-12-01T08:42:01Z\n', num_turns: 0,
  usage: { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 },
  command: { name: 'usage', data: { groups: [
    { name: 'Gemini Models', buckets: [
      { id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.9945204854011536, reset_time: '2099-12-01T08:42:01Z' },
      { id: 'gemini-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 0.995291531085968, reset_time: '2099-11-25T20:24:38Z' } ] },
    { name: 'Claude and GPT models', buckets: [
      { id: '3p-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.8806911706924438, reset_time: '2099-12-01T11:11:17Z' },
      { id: '3p-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 1, reset_time: '2099-11-26T00:25:34Z' } ] } ] } },
});

const fen = fenetresDepuisAgyUsage(SORTIE);
check('4 jauges lues', fen.length === 4, JSON.stringify(fen));
const gw = fen.find(f => f.id === 'gemini-weekly');
check('Semaine Gemini : 0,5 % utilisé, 99,5 % restant', gw?.usedPct === 0.5 && gw?.restantPct === 99.5, JSON.stringify(gw));
check('Nom lisible', gw?.nom === 'Semaine, Gemini' && fen.find(f => f.id === '3p-5h')?.nom === '5 heures, Claude et GPT via Antigravity', fen.map(f => f.nom).join(' | '));
check('Claude/GPT semaine : 11,9 % utilisé', fen.find(f => f.id === '3p-weekly')?.usedPct === 11.9);
check('Source et confiance', fen.every(f => f.source === 'agy -p /usage' && f.confiance === 'mesure'));
let err = ''; try { fenetresDepuisAgyUsage('{"status":"ERROR","error":"not signed in"}'); } catch (e) { err = e.message; }
check('Statut en erreur signalé', /ERROR/.test(err), err);
err = ''; try { fenetresDepuisAgyUsage('pas du json'); } catch (e) { err = e.message; }
check('Sortie illisible signalée', /illisible/.test(err), err);

const fournisseurs = [{ id: 'antigravity', type: 'agy-cli', commande: 'agy' }];
const abonnements = { antigravity: { plan: 'ai-pro', fenetres: [] } };

// Cache : un seul appel à agy pour plusieurs rafraîchissements, y compris simultanés.
_viderCacheAgy();
let appels = 0;
const agy = { trouver: () => '/faux/agy', executer: async () => { appels++; await new Promise(r => setTimeout(r, 20)); return SORTIE; } };
const [a, b] = await Promise.all([lireQuotas({ fournisseurs, abonnements }, { agy }), lireQuotas({ fournisseurs, abonnements }, { agy })]);
await lireQuotas({ fournisseurs, abonnements }, { agy });
check('Un seul appel à agy (cache)', appels === 1, `appels=${appels}`);
check('Quota renvoyé par lireQuotas', a[0].provider === 'antigravity' && a[0].fenetres.length === 4 && !a[0].erreur && b[0].fenetres.length === 4, JSON.stringify(a[0]));

// Filtre des fenêtres déclarées dans le YAML.
_viderCacheAgy();
const r1 = await lireQuotas({ fournisseurs, abonnements: { antigravity: { plan: 'ai-pro', fenetres: ['gemini-weekly', 'gemini-5h'] } } }, { agy });
check('Filtre fenetres du YAML', r1[0].fenetres.map(f => f.id).join() === 'gemini-weekly,gemini-5h', JSON.stringify(r1[0].fenetres.map(f => f.id)));

// agy absent : état clair, pas d'exception.
_viderCacheAgy();
const r2 = await lireQuotas({ fournisseurs, abonnements }, { agy: { trouver: () => null, executer: async () => { throw new Error('ne doit pas être appelé'); } } });
check('agy absent : message clair', r2[0].fenetres.length === 0 && /non installé/.test(r2[0].erreur || ''), JSON.stringify(r2[0]));

// agy en erreur (ex. clé API, non connecté) : erreur relayée.
_viderCacheAgy();
const r3 = await lireQuotas({ fournisseurs, abonnements }, { agy: { trouver: () => '/faux/agy', executer: async () => { throw new Error('connecté par clé API : pas de quota d’abonnement à lire'); } } });
check('agy en erreur : message relayé', r3[0].fenetres.length === 0 && /clé API/.test(r3[0].erreur || ''), JSON.stringify(r3[0]));
_viderCacheAgy();

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
