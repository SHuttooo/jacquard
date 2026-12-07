// Affiche les quotas réels des abonnements (faux db minimal, fournisseurs lus dans le YAML).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { lireQuotas, notePlanEvent } from '../server/quota.mjs';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cfg = YAML.parse(fs.readFileSync(path.join(racine, 'config', 'fournisseurs.yaml'), 'utf8'));
const db = { usageSince: () => ({ runs: 0, input_tokens: 0, output_tokens: 0, cost: 0 }) };

// Avec « --evt » : simule le rate_limit_event réel observé avec claude -p (stream-json).
if (process.argv.includes('--evt')) {
  notePlanEvent('claude', { status: 'allowed', rateLimitType: 'seven_day', resetsAt: 1795953600, isUsingOverage: false,
    unifiedWindows: { seven_day: { utilization: 0.14, resetsAt: 1795953600, status: 'allowed' } } });
}
const r = await lireQuotas({ db, fournisseurs: cfg.fournisseurs, abonnements: cfg.abonnements });
console.log(JSON.stringify(r, null, 2));
