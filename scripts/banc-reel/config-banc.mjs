// Banc réel : config/local.yaml de l'instance du banc, tiré de celui du NAS (mêmes chemins /mnt/nas/… = les COPIES).
// Changements : hôte autorisé banc-jacquard:7799, LM Studio via le relais du proxy du banc, pas de redémarrage automatique.
// Usage : node config-banc.mjs <local.yaml réel> <local.yaml du banc>
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import YAML from 'yaml';
const [, , src, dst] = process.argv;
const c = existsSync(src) ? (YAML.parse(readFileSync(src, 'utf8')) || {}) : {};
c.jacquard = c.jacquard || {};
c.jacquard.hotes_autorises = ['banc-jacquard:7799', 'banc-jacquard'];
c.fournisseurs = c.fournisseurs || {};
c.fournisseurs.lmstudio = { ...(c.fournisseurs.lmstudio || {}), url: 'http://banc-proxy:1234/v1' };
c.fournisseurs.ollama = { ...(c.fournisseurs.ollama || {}), actif: false };
c.redemarrage_auto = 'inactif';
// Chien de garde (01/12) : coupé par défaut dans le banc (les autres scénarios ne doivent pas être relancés derrière le
// robot) ; le scénario « chien » l'active lui-même. Passage toutes les 20 s, fil inactif après 30 s, et rien d'avant le
// banc (la base est une copie : les vrais fils de l’utilisateur ne sont jamais relancés ici).
c.chien_de_garde = { ...(c.chien_de_garde || {}), actif: false, intervalle_s: 20, inactif_min: 0.5, relances_max: 3, max_par_passage: 3, depuis: new Date().toISOString() };
writeFileSync(dst, YAML.stringify(c));
console.log('local.yaml du banc écrit');
