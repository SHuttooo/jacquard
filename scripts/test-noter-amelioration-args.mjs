// noter_amelioration : paramètres et valeurs devinés par les modèles (06/12, fiches 143c6e96223b, 525 échecs « paramètre
// inconnu : description », et 2a41a9996538, 520 échecs « gravite doit valoir … (reçu : "moyenne") »). Les remontées des
// agents vers Jacquard Évolution étaient perdues. Ici : alias de noms (description → constat…) et de valeurs (moyenne → genant…),
// sans rien accepter de nouveau : un vrai paramètre inconnu ou une gravité sans correspondance restent refusés.
import { readFileSync } from 'node:fs';
import { validerArguments, appliquerAlias, ALIAS_PARAMETRES, ALIAS_VALEURS } from '../server/valider-args.mjs';
import { normaliserAlias } from '../server/mcp-socle.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };

// Le schéma réel de server/mcp.mjs (lu dans la source : un changement de schéma fait échouer ce test au lieu de le contourner).
const src = readFileSync(new URL('../server/mcp.mjs', import.meta.url), 'utf8');
const bloc = src.slice(src.indexOf("name: 'noter_amelioration'"), src.indexOf("run: a => call('noter_amelioration', a)"));
const props = [...bloc.matchAll(/^\s{6}(\w+): \{ type: '(\w+)'(?:, enum: \[([^\]]*)\])?/gm)].map(m => ({ nom: m[1], type: m[2], enum: m[3] ? m[3].split(',').map(x => x.trim().replace(/^'|'$/g, '')) : null }));
const schema = { type: 'object', properties: Object.fromEntries(props.map(p => [p.nom, { type: p.type, ...(p.enum ? { enum: p.enum } : {}) }])) };
check('schéma de noter_amelioration lu dans mcp.mjs (titre, constat, gravite…)', ['titre', 'constat', 'proposition', 'gravite', 'outil', 'fiche', 'statut', 'raison'].every(n => n in schema.properties), Object.keys(schema.properties).join());
check('gravite : enum bloquant / genant / idee', JSON.stringify(schema.properties.gravite?.enum) === '["bloquant","genant","idee"]', JSON.stringify(schema.properties.gravite));
check('chaque alias vise un vrai paramètre du schéma', Object.values(ALIAS_PARAMETRES.noter_amelioration).every(v => v === null || v in schema.properties));
check('chaque valeur-cible de gravite est dans l’enum', Object.keys(ALIAS_VALEURS.noter_amelioration.gravite).every(v => schema.properties.gravite.enum.includes(v)));

const appel = args => validerArguments(schema, normaliserAlias('noter_amelioration', args), { outil: 'noter_amelioration', inconnues: 'erreur' });

// Les cas exacts des fiches.
const c1 = appel({ titre: 'Le garde refuse ls', description: 'Refus de ls dans /mnt/nas/Travail', gravite: 'genant' });
check('143c6e96223b : « description » accepté, devient « constat »', c1.ok && c1.args.constat === 'Refus de ls dans /mnt/nas/Travail' && !('description' in c1.args), JSON.stringify(c1));
const c2 = appel({ titre: 'Outil lent', constat: 'lire_fil met 30 s', gravite: 'moyenne' });
check('2a41a9996538 : gravite « moyenne » → genant', c2.ok && c2.args.gravite === 'genant', JSON.stringify(c2));
const c3 = appel({ titre: 'x y z', description: 'd', gravite: 'Haute' });
check('les deux à la fois : description + « Haute » (casse) → constat + genant', c3.ok && c3.args.constat === 'd' && c3.args.gravite === 'genant', JSON.stringify(c3));

// Valeurs.
const g = v => appel({ titre: 'titre assez long', gravite: v });
check('critique / Critical / urgente → bloquant', ['critique', 'Critical', 'urgente'].every(v => g(v).args?.gravite === 'bloquant'));
check('faible / low / mineure / idée (accent) → idee', ['faible', 'low', 'mineure', 'idée'].every(v => g(v).args?.gravite === 'idee'));
check('gênant (accent) / important / medium → genant', ['gênant', 'important', 'medium'].every(v => g(v).args?.gravite === 'genant'));
check('valeurs admises inchangées', ['bloquant', 'genant', 'idee'].every(v => g(v).args?.gravite === v));
const r = g('catastrophique-violet');
check('gravité sans correspondance : toujours refusée avec l’enum', !r.ok && /« gravite » doit valoir "bloquant", "genant", "idee"/.test(r.erreur), JSON.stringify(r));

// Noms.
const c4 = appel({ titre: 'titre assez long', constat: 'vu deux fois', description: 'dans le fil X' });
check('constat ET description : rien ne se perd (ajouté au constat)', c4.ok && c4.args.constat === 'vu deux fois — dans le fil X', JSON.stringify(c4));
const c5 = appel({ title: 'Title anglais', severity: 'low', suggestion: 'faire Y', tool: 'lire_fil' });
check('title / severity / suggestion / tool → titre / gravite / proposition / outil', c5.ok && c5.args.titre === 'Title anglais' && c5.args.gravite === 'idee' && c5.args.proposition === 'faire Y' && c5.args.outil === 'lire_fil', JSON.stringify(c5));
const c6 = appel({ titre: 'titre assez long', inventé: 'x' });
check('un vrai paramètre inconnu reste refusé', !c6.ok && /paramètre inconnu : inventé/.test(c6.erreur), JSON.stringify(c6));
const c7 = appel({ titre: 'Le vrai titre', title: 'autre' });
check('le vrai nom gagne (titre donné : « title » ignoré)', c7.ok && c7.args.titre === 'Le vrai titre');

// Pas d'effet de bord sur les autres outils.
check('autre outil : « description » pas réécrite', JSON.stringify(appliquerAlias('chercher_archive', { description: 'x' })) === '{"description":"x"}');
check('signaler_bug_harnais inchangé (description → erreur)', appliquerAlias('signaler_bug_harnais', { description: 'boum' }).erreur === 'boum');
check('nom préfixé mcp__jacquard__noter_amelioration reconnu', appliquerAlias('mcp__jacquard__noter_amelioration', { gravite: 'moyenne' }).gravite === 'genant');

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
