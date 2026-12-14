// Test sans navigateur du rangement du panneau de droite (web/panneau-droit.js, refonte « Threads » du 30/11/2026, reprise
// le 01/12) : groupes T'attend / En cours / Inactifs (Terminés repliés), une ligne par travail, seulement les fils lancés
// directement depuis le fil ouvert (N-1), processus et commandes de fond repliés sous leur fil (jamais des fils), tâche et
// fil fusionnés, tâche « à faire » jamais « en cours », livrables.
// Le module est chargé avec son import « /en-cours.js » remplacé par un instantané fourni ici.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let ok = 0, ko = 0;
const check = (nom, cond, detail = '') => { if (cond) { ok++; console.log(`OK   ${nom}`); } else { ko++; console.log(`ÉCHEC ${nom} ${String(detail).slice(0, 400)}`); } };

const src = readFileSync(new URL('../web/panneau-droit.js', import.meta.url), 'utf8')
  .replace("import { enCours, chargerEnCours } from '/en-cours.js';", 'const enCours = () => globalThis.__E; const chargerEnCours = async () => {};')
  .replace(/from '\/(statut-fil|fils-roles)\.js';/g, (_, nom) => `from '${new URL(`../web/${nom}.js`, import.meta.url).href}';`);
const f = join(mkdtempSync(join(tmpdir(), 'panneau-flux-')), 'panneau.mjs');
writeFileSync(f, src);
globalThis.document = { addEventListener() {}, querySelectorAll: () => [], getElementById: () => null, hidden: true };
globalThis.CSS = { escape: s => s };
const P = await import((await import("node:url")).pathToFileURL(f).href); // chemin → URL : marche aussi sous Windows

const il = h => new Date(Date.now() - h * 3600e3).toISOString();
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const S = { pid: 'jacquard', special: false, thread: { id: 'T0' }, proj: { donnees: [{ nom: 'rapport.pdf', modifie: il(24) }, { nom: 'plan.md', modifie: il(48) }, { nom: 'sous', dossier: true }], taches: [{ id: 30, titre: 'Évolution : Accès en écriture', etat: 'en_cours', project_id: 'jacquard', thread_id: 'f1' }, { id: 31, titre: 'Impossible de lister', etat: 'a_faire', project_id: 'jacquard' }] }, orch: { noeuds: [
  { id: 'f1', titre: 'Évolution · Accès en écriture', etat: 'en_cours', project_id: 'jacquard', parent_thread_id: 'T0', maj_le: il(0.1) },
  { id: 'f2', titre: 'Audit · Architecture', etat: 'attend', project_id: 'jacquard', parent_thread_id: 'T0', derniere: { texte: 'Je pousse sur la forge ?', at: il(0.2) } },
  { id: 'f3', titre: 'Sous-fil de f1', etat: 'fini', project_id: 'jacquard', parent_thread_id: 'f1', derniere: { texte: 'Tests verts', at: il(1) } },
  { id: 'f4', titre: 'Corriger le défilement', etat: 'fini', project_id: 'jacquard', parent_thread_id: 'T0', derniere: { texte: 'Défilement corrigé, 12 tests verts', at: il(2) } },
  { id: 'f5', titre: 'Vieux fil', etat: 'fini', project_id: 'jacquard', parent_thread_id: 'T0', derniere: { texte: 'ok', at: il(40) } },
] } };
globalThis.__E = {
  agents: [{ id: 'f1', titre: 'Évolution · Accès en écriture', projet: 'Jacquard', project_id: 'jacquard', etat: 'en_cours', parent: 'T0', depuis: il(0.1), tache: { id: 30, titre: 'Évolution : Accès en écriture' } }],
  taches: [], pc: [{ id: 5, thread_id: 'f1', commande: 'npm test', statut: 'en_cours', cree_le: il(0.05) }],
  processus: [{ pid: 4242, ports: [{ port: 5173, ecoute: 'localhost' }], commande: 'npm run dev', commande_complete: 'vite', origine: 'fil', fil: 'f1', depuis: il(0.1) },
    { pid: 4243, ports: [], commande: 'sleep 600', commande_complete: 'sleep 600', origine: 'orphelin', fil: 'zzz', depuis: il(3) }],
  travaux: [], finis: [], compte_finis: 0, attente: 0,
};
P.installerPanneau({ S, esc, ic: () => '', provName: x => x, demandesHtml: () => '', tachesHtml: () => '', compteAttente: () => 0, go() {}, api: async () => ({}) });
{
  const avant = S.orch.noeuds;
  S.orch.noeuds = [...avant, { id: 'sa:test', kind: 'sous-agent', parent_thread_id: 'T0', project_id: 'jacquard', titre: 'Examiner le résultat', etat: 'en_cours' }];
  const vue = P._fluxHtml().html;
  const carte = vue.split('data-pd-k="f:sa:test"')[1]?.split('data-pd-k=')[0] || '';
  check('un sous-agent direct ouvre ses détails depuis sa ligne', /<button[^>]*class="pd-o"[^>]*data-pd-info/.test(carte) && carte.includes('Examiner le résultat'));
  check('aucune ouverture de fil ou commande destinée à un identifiant synthétique', !/(data-thread-go|data-ec-stop|data-pd-relancer)="[^"]*sa:test/.test(vue));
  S.orch.noeuds = avant;
}
const h = P._fluxHtml();
const html = h.html + h.attention;
const lignes = html.match(/data-pd-k="[^"]+"/g) || [];

check('T’attend : le fil qui attend (avec sa demande en mots simples)', h.nAttention === 1 && /Audit · Architecture/.test(h.attention) && /Attend ta réponse/.test(h.attention), h.attention);
check('En cours : le fil f1 avec une seule ligne', (html.match(/data-pd-k="f:f1"/g) || []).length === 1 && /pd-sec-encours/.test(h.html));
check('Tâche #30 fusionnée avec son fil : aucune ligne « #30 », étiquette sur le fil', !lignes.includes('data-pd-k="t:30"') && />#30</.test(html));
check('Tâche #31 « à faire » : jamais une ligne « en cours »', !lignes.includes('data-pd-k="t:31"') && !/#31/.test(html));
check('Sous-fil f3 (N-2) : pas montré dans le fil ouvert (règle N-1)', !/data-pd-k="f:f3"/.test(html));
// Fiche 66e3ee079907 (03/12) : ni processus, ni commande PC, ni repli « en arrière-plan » dans le panneau (ils sont dans
// « Agents en cours »). En cours ne compte que les fils et tâches.
check('Panneau : aucun processus ni commande PC (ni sous f1, ni repli « fond »)', !/data-pd-k="(p|pc|w):/.test(html) && !/data-pd-arb=/.test(html) && !/arrière-plan|npm run dev|sleep 600|5173/.test(html), html.slice(0, 600));
check('En cours : le compteur ne compte que les fils (1)', /<span>En cours<\/span><span class="pd-n">1<\/span>/.test(h.html));
{
  const avant = S.orch.noeuds, E0 = globalThis.__E;
  S.orch.noeuds = [...avant, { id: 'f6', titre: 'En file de test', etat: 'file', attente_raison: 'Plus de place', project_id: 'jacquard', parent_thread_id: 'T0' }];
  globalThis.__E = { ...E0, agents: [...E0.agents, { id: 'f4', etat: 'en_cours', project_id: 'jacquard', parent: 'T0' }] };
  const vue = P._fluxHtml().html;
  check('À suivre : la file a son compteur et son motif ; un instantané actif périmé ne réactive pas un fil fini',
    /pd-sec-asuivre[\s\S]*En file de test[\s\S]*Plus de place/.test(vue) && /e-fini[^>]*data-pd-k="f:f4"/.test(vue) && /<span>En cours<\/span><span class="pd-n">1<\/span>/.test(vue));
  S.orch.noeuds = avant;
  globalThis.__E = E0;
}
{ const E0 = globalThis.__E; globalThis.__E = { ...E0, agents: [], processus: E0.processus, pc: E0.pc };
  S.proj.taches = []; const sav = S.orch.noeuds; S.orch.noeuds = sav.filter(n => n.etat !== 'en_cours');
  const h2 = P._fluxHtml();
  check('Seulement des processus et commandes qui tournent : pas de section En cours', !/pd-sec-encours/.test(h2.html) && !/arrière-plan/.test(h2.html), h2.html.slice(0, 400));
  globalThis.__E = E0; S.orch.noeuds = sav; }
// Livrables sous la ligne d'un fil : même liste blanche que la rangée du haut.
{ const sav = S.orch.noeuds; S.orch.noeuds = sav.map(n => n.id === 'f4' ? { ...n, livrables: ['donnees/rapport-final.pdf', 'donnees/extrait.py', 'scripts/lancer.sh', 'donnees/etat.json'] } : n);
  const h3 = P._fluxHtml().html;
  check('Livrables d’un fil : le PDF oui, jamais .py, .sh ni .json', /rapport-final\.pdf/.test(h3) && !/extrait\.py|lancer\.sh|etat\.json/.test(h3), h3.slice(-800));
  S.orch.noeuds = sav; }
check('Inactifs (comme « Idle » de Claude) : f4 et le vieux f5 visibles, rien de replié, le plus récent en haut', /pd-sec-inactifs[\s\S]*Corriger le défilement[\s\S]*Défilement corrigé, 12 tests verts[\s\S]*Vieux fil/.test(h.html) && !/pd-termines/.test(h.html) && /pd-sec-inactifs[\s\S]*pd-n">2</.test(h.html), h.html.slice(-900));
check('Aucune commande shell en ligne de premier niveau', !/socat|exec 3<&-|set \+euvx/.test(html));
const liv = P._livrablesHtml();
check('Livrables : rangée de vignettes (fichiers, pas les dossiers), le plus récent d’abord', /rapport\.pdf[\s\S]*plan\.md/.test(liv) && !/sous/.test(liv) && /data-preview="donnees\/rapport\.pdf"/.test(liv), liv);
// Règle de l’utilisateur (30/11) : livrables = documents produits pour lui, jamais scripts, commandes, fichiers techniques ni temporaires.
S.proj.donnees.push(...['extrait_lignes.py', 'tmp_wake3.py', 'lancer.sh', 'outil.mjs', 'aide.js', 'nettoie.ps1', 'sortie.log', 'etat.json', 'tmp_brouillon.md', 'notes.bak.md', '.cache.md', 'commande.txt.tmp']
  .map((nom, i) => ({ nom, modifie: il(1 + i) })));
const liv2 = P._livrablesHtml();
check('Livrables : aucun script, fichier technique ni temporaire (py, sh, mjs, js, ps1, log, json, tmp_*)', !/extrait_lignes|tmp_wake3|lancer\.sh|outil\.mjs|aide\.js|nettoie|sortie\.log|etat\.json|tmp_brouillon|notes\.bak|\.cache|commande\.txt/.test(liv2) && /rapport\.pdf/.test(liv2) && /plan\.md/.test(liv2), liv2);
const L = n => P.estLivrable({ nom: n });
check('estLivrable : documents, tableaux, images, vidéos, sons, HTML de rendu', ['a.md', 'b.pdf', 'c.docx', 'd.xlsx', 'e.pptx', 'f.odt', 'g.csv', 'h.PNG', 'i.jpg', 'j.mp4', 'k.mp3', 'rendu.html', 'l.svg', 'm.webm'].every(L));
check('estLivrable : jamais scripts, technique, temporaire, dossier ni sans extension', !['a.py', 'b.sh', 'c.js', 'd.mjs', 'e.ps1', 'f.json', 'g.log', 'h.yaml', 'tmp_x.md', 'Makefile', '~$rapport.docx'].some(L) && !P.estLivrable({ nom: 'sous', dossier: true }));
check('estLivrable : jamais les fichiers techniques de Jacquard (mémoire de fil, journal, contexte), les vrais documents oui', !['memoire-fil-7f3a.md', 'journal-2026-12-01.md', 'journal.md', 'memoire.md', 'CONTEXTE.md', 'contexte.md', 'Journal-du-fil.md'].some(L) && ['conclusions/synthese.md', 'memoire-technique.pdf', 'rapport-journalier.md'].every(L));
check('Ordre des sections : En cours, puis Inactifs ; plus de « Résolus »', html.indexOf('pd-sec-encours') < html.indexOf('pd-sec-inactifs') && !/pd-sec-resolus/.test(html));
{ // Livrables (01/12) : récents seulement (7 jours, 4 au plus), « Voir tout », retirés du panneau sans être supprimés.
  const maint = Date.parse('2026-12-10T12:00:00Z'), j = d => new Date(maint - d * 86400e3).toISOString();
  const d = [['a.pdf', 1], ['b.md', 2], ['c.pptx', 3], ['d.docx', 4], ['e.pdf', 5], ['vieux.pdf', 20], ['caca.txt', 1]].map(([nom, age]) => ({ nom, modifie: j(age) }));
  const c1 = P.choisirLivrables(d, [], { maintenant: maint });
  check('Livrables : 4 récents au plus, le plus récent d’abord, le reste derrière « Voir tout »', c1.vus.length === 4 && c1.vus[0].nom === 'a.pdf' && c1.autres === 3, JSON.stringify(c1));
  const c2 = P.choisirLivrables(d, ['caca.txt', 'a.pdf'], { maintenant: maint });
  check('Livrables retirés : absents du panneau, comptés pour « Remettre »', !c2.vus.some(x => ['caca.txt', 'a.pdf'].includes(x.nom)) && c2.retires === 2, JSON.stringify(c2));
  check('« Voir tout » : aussi les anciens', P.choisirLivrables(d, [], { tout: true, maintenant: maint }).vus.some(x => x.nom === 'vieux.pdf')); }
check('normTitre : « Évolution : X » = « Évolution · X »', P.normTitre('#30 Évolution : Accès') === P.normTitre('Évolution · Accès'));

// Q104-Q106 (01/12) : une commande ou un accord PC n'est pas un fil : aucune ligne « Refusé par le PC » dans Inactifs/Terminés.
{ const avant = globalThis.__E;
  globalThis.__E = { ...avant, finis: [1, 2, 3].map(i => ({ type: 'pc', id: 90 + i, titre: 'Chercher des idées cadeau', fil: 'T0', ok: false, statut: 'refuse', fini_le: il(0.1 * i) })).concat([{ type: 'pc', id: 99, titre: 'Lister les fichiers', fil: 'T0', ok: true, statut: 'fini', fini_le: il(0.5) }]) };
  const hp = P._fluxHtml(), tout = hp.html + hp.attention;
  check('commandes PC finies (refusées ou non) : jamais une ligne de fil', !/data-pd-k="r:pc/.test(tout) && !/Refusé par le PC/.test(tout) && !/Chercher des idées cadeau/.test(tout), tout.slice(0, 300));
  globalThis.__E = avant; }
{ // 01/12 soir : au niveau Jacquard (Conversation principale = Pilote), les N-1 sont aussi les « Fils directs » sans parent, même anciens.
  const T = { id: 'C0', kind: 'coordinateur', project_id: 'jacquard' };
  S.thread = T; S.orch = { noeuds: [
    { id: 'd1', titre: 'Préparer l’oral anglais', etat: 'fini', project_id: 'jacquard', parent_thread_id: null, kind: 'fil', maj_le: il(6) },
    { id: 'd2', titre: '#37 Résumé de la journée', etat: 'a_relire', project_id: 'jacquard', parent_thread_id: null, kind: 'tache', maj_le: il(200) },
    { id: 'd3', titre: 'Lancé par le Pilote', etat: 'fini', project_id: 'jacquard', parent_thread_id: 'C0', kind: 'fil', maj_le: il(1) },
    { id: 'd4', titre: 'Sous-fil de d1', etat: 'fini', project_id: 'jacquard', parent_thread_id: 'd1', kind: 'fil', maj_le: il(0.5) },
    { id: 'x1', titre: 'Fil d’un autre projet', etat: 'fini', project_id: 'brumes', parent_thread_id: null, kind: 'fil', maj_le: il(1) },
    { id: 'C0', titre: 'Conversation principale', etat: 'fini', project_id: 'jacquard', parent_thread_id: null, kind: 'coordinateur', maj_le: il(0) },
  ] };
  globalThis.__E = { agents: [], taches: [], pc: [], processus: [], travaux: [], finis: [] };
  const k = P._fluxHtml().html;
  check('Jacquard : fils directs sans parent + fils lancés par le Pilote, même vieux de 8 jours', /f:d1/.test(k) && /f:d2/.test(k) && /f:d3/.test(k), k.slice(0, 800));
  check('Jacquard : ni N-2, ni autre projet, ni le Pilote lui-même', !/f:d4/.test(k) && !/f:x1/.test(k) && !/f:C0/.test(k));
  check('Jacquard : À relire dans À suivre ; les Inactifs restent triés par date', /pd-sec-asuivre[\s\S]*f:d2[\s\S]*pd-sec-inactifs/.test(k) && k.indexOf('f:d3') < k.indexOf('f:d1'));
  check('estDirect : un fil sans parent n’est pas N-1 d’un fil ordinaire', !P.estDirect({ id: 'a', parent: null, pid: 'jacquard' }, { id: 'f9', kind: 'fil', project_id: 'jacquard' }));
}

console.log(`\n[panneau-flux] ${ok} / ${ok + ko} réussis`);
process.exit(ko ? 1 : 0);
