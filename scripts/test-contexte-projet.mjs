// Contexte projet vivant (#124, 30/11) : CONTEXTE.md réécrit après de l'activité ; une modification à la main du bloc garde
// la priorité N jours (proposition seulement), puis la fiche est réécrite en partant de cette version (copie gardée) ;
// enRetard() liste les projets actifs dont le contexte a plus de 3 jours. Modèle simulé, aucun appel réseau.
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createContexteProjet, extraireBloc, remplacerBloc } from '../server/contexte-projet.mjs';

let ok = 0, ko = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, JSON.stringify(info)); } };

const base = mkdtempSync(join(tmpdir(), 'jacquard-ctxp-'));
const db = openDb(join(base, 'jacquard.db'));
const dossiers = {};
const contexte = { projectDir: pid => { const d = dossiers[pid] || (dossiers[pid] = join(base, 'projets', pid)); mkdirSync(d, { recursive: true }); return d; }, dossiersProjet: () => [] };
let n = 0, prompts = [];
const provider = { id: 'faux', type: 'faux', supportsHistory: false, status: async () => ({ ok: true }),
  async *chat({ prompt }) { prompts.push(prompt); n++; yield { type: 'text', text: `### État actuel\n- version ${n}\n### Décisions\n(rien de connu)\n### Points ouverts / prochaines étapes\n(rien de connu)\n### Environnement (système, machine, chemins, commandes utiles)\n(rien de connu)` }; yield { type: 'done', usage: {} }; } };
let horloge = Date.parse('2026-11-20T10:00:00Z');
const activites = [];
const cp = createContexteProjet({ db, contexte, resolveChain: () => [{ provider, model: null }], logActivity: a => activites.push(a.texte), maintenant: () => new Date(horloge) });

const p = db.createProject({ name: 'Projet test', parent_id: 'jacquard' });
const t = db.createThread({ project_id: p.id, title: 'Fil de travail' });
const dire = (texte, iso) => { const m = db.addMessage({ thread_id: t.id, role: 'assistant', author: 'agent', content: texte }); db.raw.prepare('UPDATE messages SET created_at = ? WHERE id = ?').run(iso, m.id); return m; };
const fichier = join(contexte.projectDir(p.id), 'CONTEXTE.md');
writeFileSync(fichier, '# Projet test\n\n## But\nEssai.\n', 'utf8');
const jour = 86400e3, iso = () => new Date(horloge).toISOString();

// 1. Première mise à jour : le bloc est écrit, le reste du fichier intact.
dire('Commit abc123 : ajout du module.', iso());
let r = await cp.mettreAJour(p.id);
check('activité → bloc écrit', r.resultat === 'ecrit' && /version 1/.test(extraireBloc(readFileSync(fichier, 'utf8'))), r);
check('… le texte de l’utilisateur hors du bloc est intact', readFileSync(fichier, 'utf8').startsWith('# Projet test\n\n## But\nEssai.'));
check('… rien de nouveau → rien', (await cp.mettreAJour(p.id)).resultat === 'rien');

// 2. L’utilisateur modifie le bloc à la main : priorité à sa version (proposition seulement).
horloge += 3600e3;
const manuel1 = '### État actuel\n- ma note à moi : ne pas toucher au moteur\n### Décisions\n- garder SQLite';
writeFileSync(fichier, remplacerBloc(readFileSync(fichier, 'utf8'), manuel1), 'utf8');
dire('Suite du travail.', iso());
r = await cp.mettreAJour(p.id);
check('bloc modifié à la main → proposition, fichier non écrasé', r.resultat === 'propose' && extraireBloc(readFileSync(fichier, 'utf8')) === manuel1, r);
check('… la proposition part de la version de l’utilisateur', /ma note à moi/.test(prompts.at(-1)));
const debut = cp.info(p.id).manuel_le;

// 3. Deux jours plus tard, toujours pas acceptée : encore une proposition (priorité de 3 jours).
horloge += 2 * jour; dire('Encore du travail.', iso());
r = await cp.mettreAJour(p.id);
check('2 jours après : toujours proposition', r.resultat === 'propose' && extraireBloc(readFileSync(fichier, 'utf8')) === manuel1, r);
check('… la date de la modification manuelle ne bouge pas', cp.info(p.id).manuel_le === debut, cp.info(p.id));

// 4. Plus de 3 jours : la fiche est réécrite (avant le correctif : figée pour toujours), copie du bloc manuel gardée.
horloge += 1.5 * jour; dire('Travail du jour 4.', iso());
r = await cp.mettreAJour(p.id);
const i4 = cp.info(p.id);
check('plus de 3 jours sans acceptation → CONTEXTE.md réécrit', r.resultat === 'ecrit' && /version \d/.test(extraireBloc(readFileSync(fichier, 'utf8'))), r);
check('… le bloc manuel remplacé est gardé', i4.manuel_remplace === manuel1 && !!i4.manuel_remplace_le, i4);
check('… priorité manuelle levée, plus de proposition', !i4.manuel_le && !i4.proposition, i4);
check('… le journal dit pourquoi', /a servi de base/.test(activites.at(-1)), activites.at(-1));
check('… la réécriture part encore de la version de l’utilisateur', /ma note à moi/.test(prompts.at(-1)));

// 5. Nouvelle modification à la main : la priorité repart pour 3 jours (datée de cette modification).
horloge += jour;
const manuel2 = '### État actuel\n- deuxième note';
writeFileSync(fichier, remplacerBloc(readFileSync(fichier, 'utf8'), manuel2), 'utf8');
dire('Jour 5.', iso());
r = await cp.mettreAJour(p.id);
check('nouvelle modification → proposition', r.resultat === 'propose' && extraireBloc(readFileSync(fichier, 'utf8')) === manuel2, r);
const d5 = cp.info(p.id).manuel_le;
horloge += 2 * jour;
// Elle rechange (sans passer par l'onglet) : nouvelle date.
const manuel3 = '### État actuel\n- troisième note';
writeFileSync(fichier, remplacerBloc(readFileSync(fichier, 'utf8'), manuel3), 'utf8');
dire('Jour 7.', iso());
r = await cp.mettreAJour(p.id);
check('le bloc rechange à la main → la priorité repart de cette date', r.resultat === 'propose' && cp.info(p.id).manuel_le > d5, cp.info(p.id));

// 6. Modification par l'onglet Contexte (noterEcritureManuelle) : datée, empreinte notée.
horloge += 3600e3;
const manuel4 = '### État actuel\n- note par l’onglet';
const texte4 = remplacerBloc(readFileSync(fichier, 'utf8'), manuel4);
check('onglet Contexte : modification notée', cp.noterEcritureManuelle(p.id, texte4) === true);
writeFileSync(fichier, texte4, 'utf8');
dire('Jour 7 bis.', iso());
r = await cp.mettreAJour(p.id);
check('… proposition, priorité datée de l’onglet', r.resultat === 'propose' && cp.info(p.id).manuel_le === new Date(horloge).toISOString(), cp.info(p.id));

// 7. Bloc RETIRÉ à la main : respecté sans limite de temps.
const p2 = db.createProject({ name: 'Projet retrait', parent_id: 'jacquard' });
const t2 = db.createThread({ project_id: p2.id, title: 'F' });
const f2 = join(contexte.projectDir(p2.id), 'CONTEXTE.md');
writeFileSync(f2, '# Retrait\n', 'utf8');
db.addMessage({ thread_id: t2.id, role: 'assistant', author: 'agent', content: 'travail' });
await cp.mettreAJour(p2.id);
writeFileSync(f2, '# Retrait\n\nSans bloc automatique, merci.\n', 'utf8');
horloge += 10 * jour;
db.addMessage({ thread_id: t2.id, role: 'assistant', author: 'agent', content: 'encore' });
r = await cp.mettreAJour(p2.id);
check('bloc retiré à la main : jamais remis, même 10 jours après', r.resultat === 'propose' && extraireBloc(readFileSync(f2, 'utf8')) === null, r);

// 8. Ancienne ligne (avant le correctif) : manuel_le ancien, pas d'empreinte → expire tout de suite.
const p3 = db.createProject({ name: 'Projet ancien', parent_id: 'jacquard' });
const t3 = db.createThread({ project_id: p3.id, title: 'F' });
const f3 = join(contexte.projectDir(p3.id), 'CONTEXTE.md');
writeFileSync(f3, '# Ancien\n', 'utf8');
// La date du système peut dépasser l'horloge simulée du contrôle enRetard.
function activiteSimulee(fil, content) {
  const m = db.addMessage({ thread_id: fil.id, role: 'assistant', author: 'agent', content });
  db.raw.prepare('UPDATE messages SET created_at = ? WHERE id = ?').run(iso(), m.id);
}
activiteSimulee(t3, 'travail');
await cp.mettreAJour(p3.id);
writeFileSync(f3, remplacerBloc(readFileSync(f3, 'utf8'), '### État actuel\n- figé depuis longtemps'), 'utf8');
db.raw.prepare('UPDATE contexte_projet SET manuel_le = ?, hash_manuel = NULL, proposition = ?, proposition_le = ? WHERE project_id = ?').run(new Date(horloge - 4 * jour).toISOString(), 'x', new Date(horloge - jour).toISOString(), p3.id);
activiteSimulee(t3, 'activité');
r = await cp.mettreAJour(p3.id);
check('ligne d’avant le correctif (figée depuis 4 jours) → réécrite dès la prochaine activité', r.resultat === 'ecrit' && /version/.test(extraireBloc(readFileSync(f3, 'utf8'))), r);

// 9. enRetard : projet actif dont le contexte a plus de 3 jours.
const p4 = db.createProject({ name: 'Projet en retard', parent_id: 'jacquard' });
const t4 = db.createThread({ project_id: p4.id, title: 'F' });
writeFileSync(join(contexte.projectDir(p4.id), 'CONTEXTE.md'), '# Retard\n', 'utf8');
activiteSimulee(t4, 'v');
await cp.mettreAJour(p4.id);
horloge += 5 * jour;
db.raw.prepare('UPDATE messages SET created_at = ? WHERE id = ?').run(new Date(horloge - 3600e3).toISOString(), db.addMessage({ thread_id: t4.id, role: 'assistant', author: 'agent', content: 'w' }).id);
const ret = cp.enRetard({ jours: 3 });
check('enRetard : le projet actif au contexte vieux de 5 jours est listé', ret.some(x => x.project_id === p4.id && x.cause === 'aucune mise à jour déclenchée'), ret);
check('… pas le projet sans activité depuis sa fiche', !ret.some(x => x.project_id === p3.id), ret);
await cp.mettreAJour(p4.id);
check('… plus listé une fois la fiche réécrite', !cp.enRetard({ jours: 3 }).some(x => x.project_id === p4.id));

// 10. Réglage : priorite_manuelle_jours lu dans les règles (0 = pas de priorité au-delà de la première proposition).
const cp0 = createContexteProjet({ db, contexte, resolveChain: () => [{ provider, model: null }], getRegles: () => ({ contexte_projet: { priorite_manuelle_jours: 1 } }), maintenant: () => new Date(horloge) });
check('réglage priorite_manuelle_jours lu', cp0.info(p.id).priorite_manuelle_jours === 1 && cp.info(p.id).priorite_manuelle_jours === 3);

horloge += jour;
dire('Essai du contexte NAS.', iso());
let recu, actif = false;
const codex = { ...provider, type: 'codex-cli',
  status: async () => ({ ok:true, capacites:{ natif:{ok:false}, contexteNas:actif } }),
  async *chat(options) { recu = options.agent; yield* provider.chat(options); } };
const nas = createContexteProjet({ db, contexte, resolveChain: () => [{provider:codex,model:null}], logActivity:()=>{}, maintenant:()=>new Date(horloge) });
await nas.mettreAJour(p.id).catch(() => {});
check('Contexte NAS désactivé : aucun appel', !recu);
actif = true;
await nas.mettreAJour(p.id);
check('Contexte NAS activé : sans outils', recu?.verificationNas && recu.sandbox === 'read-only' && !recu.mcpConfig);
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
