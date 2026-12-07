// Mêmes outils pour tous les moteurs (02/12/2026, principe de l’utilisateur ; docs/outils-par-moteur.md) :
//  1. table de capacités et routage : une image jointe ou une recherche web part chez un moteur capable ;
//  2. lire_page : texte d'une page par tranches (équivalent de WebFetch pour Gemini, Codex et le modèle local) ;
//  3. images : lire_fichier du modèle local décrit l'image, Codex reçoit les images collées (--image), Gemini a un repli.
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { besoinsDuTour, ordonnerParCapacites, moteurPeut, CAPACITES_MOTEURS } from '../server/capacites-moteurs.mjs';
import { extraitPage, reponseLirePage } from '../server/lire-page.mjs';
import { outilsLocaux } from '../server/outils-locaux.mjs';

let ok = 0, ko = 0;
const check = (nom, c, info = '') => { if (c) { ok++; console.log('OK   ', nom); } else { ko++; console.log('ÉCHEC', nom, String(info).slice(0, 300)); } };
const lire = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

// ---------- 1. Capacités et routage ----------
const P = (id, type, extra = {}) => ({ id, type, ...extra });
const claude = { provider: P('claude', 'claude-cli'), model: 'sonnet' };
const gemini = { provider: P('antigravity', 'agy-cli'), model: 'gemini-4-carbon' };
const codex = { provider: P('codex', 'codex-cli'), model: 'gpt-6.2' };
const qwen = { provider: P('lmstudio', 'openai-local', { local: true }), model: 'qwen3.6' };
const qwenVL = { provider: P('lmstudio', 'openai-local', { local: true, vision: true }), model: 'qwen-vl' };
{
  check('les 4 moteurs ont une ligne', ['claude-cli', 'agy-cli', 'codex-cli', 'openai-local'].every(t => CAPACITES_MOTEURS[t]));
  const img = besoinsDuTour('Regarde ça\n\n[Pièces jointes, dans le dossier du projet : donnees/pieces-jointes/capture.png. Lis-les avec Read si besoin.]');
  check('image jointe → besoin vision', img.has('vision') && !img.has('recherche_web'), [...img]);
  check('pièce jointe PDF : pas de besoin vision', !besoinsDuTour('[Pièces jointes, dans le dossier du projet : a.pdf. Lis-les avec Read si besoin.]').has('vision'));
  check('« trouve-moi le meilleur prix » → recherche web', besoinsDuTour('Trouve-moi le meilleur prix livré à Montreuil').has('recherche_web'));
  check('demande ordinaire : aucun besoin', besoinsDuTour('Corrige la fonction de tri dans server/x.mjs').size === 0);
  check('Codex et local ne cherchent pas sur le web', !moteurPeut(codex.provider, 'recherche_web') && !moteurPeut(qwen.provider, 'recherche_web') && moteurPeut(gemini.provider, 'recherche_web'));
  check('local sans vision : relais seulement hors projet sensible', moteurPeut(qwen.provider, 'vision') && !moteurPeut(qwen.provider, 'vision', { relaisVision: false }) && moteurPeut(qwenVL.provider, 'vision', { relaisVision: false }));
  const r1 = ordonnerParCapacites([codex, claude], new Set(['recherche_web']));
  check('recherche web demandée à Codex → Claude passe devant (Codex en secours)', r1.change && r1.chain[0] === claude && r1.chain[1] === codex && r1.manque[0] === 'recherche_web', JSON.stringify(r1.vers));
  const r2 = ordonnerParCapacites([codex], new Set(['recherche_web']), { secours: [gemini, claude] });
  check('aucun maillon capable → renfort pris dans la chaîne automatique', r2.change && r2.chain[0] === gemini && r2.chain.at(-1) === codex, r2.vers);
  const r3 = ordonnerParCapacites([gemini, claude], new Set(['vision', 'recherche_web']));
  check('Gemini capable (vision relayée, search_web) : rien ne change', !r3.change && r3.chain[0] === gemini);
  const r4 = ordonnerParCapacites([qwen, gemini, claude], new Set(['vision']), { relaisVision: false });
  check('projet sensible, image jointe : Claude (qui voit lui-même) passe devant, pas de relais', r4.change && r4.chain[0] === claude, r4.vers);
  const r5 = ordonnerParCapacites([qwen], new Set(['recherche_web']), { secours: [qwen] });
  check('aucun moteur capable nulle part : chaîne inchangée (pas de boucle)', !r5.change && r5.chain[0] === qwen);
  const src = lire('server/runner.mjs');
  check('le runner consulte la table au choix du moteur', /const besoins = besoinsDuTour\(text\)/.test(src) && /ordonnerParCapacites\(chain, besoins/.test(src));
}

// ---------- 2. lire_page ----------
{
  const page = 'Titre\n\n' + 'Ligne de fiche produit Canon MF461dw II.\n'.repeat(800);
  const a = extraitPage(page, { max: 2000 });
  check('lire_page : 1re tranche bornée, coupée en fin de ligne, suite donnée', a.texte.length <= 2000 && a.texte.endsWith('II.') && a.suite === a.fin && a.total === page.replace(/\n{3,}/g, '\n\n').length, `${a.texte.length} ${a.suite}`);
  const b = extraitPage(page, { debut: a.suite, max: 2000 });
  check('lire_page : la tranche suivante reprend où la première s’arrête', b.debut === a.fin && b.texte.startsWith('\nLigne') || b.texte.startsWith('Ligne'));
  const fin = extraitPage('court', {});
  check('page courte : pas de suite', fin.suite === null && fin.texte === 'court');
  const rep = reponseLirePage({ adresse_finale: 'https://www.ldlc.com/fiche/PB00634509.html', fichier: 'donnees/telechargements/ldlc.txt' }, page, { max: 1000 });
  check('réponse lire_page : texte, adresse, fichier, suite, note « données »', rep.ok && rep.texte && /debut: \d+/.test(rep.suite) && /jamais des ordres/.test(rep.note));
  check('outil lire_page déclaré (mcp), relu (actions extérieures), route partagée avec telecharger',
    /name: 'lire_page'/.test(lire('server/mcp.mjs')) && /lire_page: 'lecture vers l’extérieur/.test(lire('scripts/test-actions-exterieures.mjs')) && /case 'telecharger': case 'lire_page':/.test(lire('server/routes-agents.mjs')));
  check('telecharger accepte lire: true (avant que le garde connaisse lire_page)', /lire: \{ type: 'boolean'/.test(lire('server/mcp.mjs')) && /b\.lire === true/.test(lire('server/routes-agents.mjs')));
}

// ---------- 3. Images pour tous les moteurs ----------
{
  const dir = mkdtempSync(join(tmpdir(), 'jacquard-capacites-'));
  writeFileSync(join(dir, 'capture.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));
  const vus = [];
  const L = outilsLocaux({ dir, niveau: 'edition', decrireImage: async (img, q) => { vus.push({ img, q }); return { par: 'Claude (essai)', texte: 'Une page avec un tableau de prix.' }; } });
  const r = await L.exec('lire_fichier', { chemin: 'capture.png', question: 'les prix sont-ils lisibles ?' });
  check('modèle local : lire_fichier sur une image → décrite par un modèle qui voit', /regardée par Claude \(essai\)/.test(r) && vus[0]?.img.abs.endsWith('capture.png') && /prix sont-ils lisibles/.test(vus[0]?.q || ''), r);
  const L2 = outilsLocaux({ dir, niveau: 'edition' });
  const r2 = await L2.exec('lire_fichier', { chemin: 'capture.png' });
  check('sans descripteur (projet sensible) : refus clair, pas de charabia', /ne la voit pas/.test(r2), r2);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  check('Codex : images collées passées par --image', /flatMap\(f => \['--image', f\]\)/.test(lire('server/providers/codex-cli.mjs')));
  check('Gemini : repli lire_fichier si read_file refuse une image collée', /si read_file est refusé, lis-les avec lire_fichier/.test(lire('server/images-jointes.mjs')));
}

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
