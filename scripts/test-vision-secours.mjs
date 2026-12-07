// Vision de secours (06/12, fiche eac0d5a79143) : quand Claude ne peut pas regarder une image (limite hebdomadaire,
// panne), voir_image la fait regarder par Codex, qui voit les images (--image), si le projet le permet. Sans appel réel :
//  1. seuls les secours Codex sont pris (Antigravity ne peut pas ouvrir l'image : règle read_file) ;
//  2. le message joint l'image comme une pièce jointe : imagesPourAgy la retrouve → le vrai Codex reçoit --image ;
//  3. modèle exact, preuve et nom du moteur rendus ; un Codex en échec passe au suivant ;
//  4. aucun secours (projet sensible, autre personne, dossier central relié → Antigravity seul) : erreur claire ;
//  5. la route voir_image est câblée (secoursPour, fil incognito exclu, cause gardée).
// Usage : node --no-warnings scripts/test-vision-secours.mjs
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 600)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-vision-secours-'));
const dir = join(tmp, 'projet', 'captures'); mkdirSync(dir, { recursive: true });
const img = join(dir, 'planche.png');
writeFileSync(img, Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082', 'hex'));

const { voirImageSecours, voientImages } = await imp('vision-claude.mjs');
const { imagesPourAgy } = await imp('images-jointes.mjs');

const appels = [];
const codex = (id, { echoue = false, texte = 'RENDU OK : un graphique et deux boutons, rien de coupé.' } = {}) => ({
  id, nom: `Codex ${id}`, type: 'codex-cli',
  async *chat(a) {
    appels.push({ id, ...a });
    if (echoue) throw new Error('Codex : usage limit');
    yield { type: 'text', text: texte };
    yield { type: 'done', usage: { modele_exact: 'gpt-5.4-codex', preuve_modele: { source: 'journal de session Codex', verifie: true } } };
  },
});
const agy = { id: 'antigravity', nom: 'Antigravity', type: 'agy-cli', async *chat() { throw new Error('ne doit pas être appelé'); } };

// ---------- 1. Filtre ----------
check('secours : Codex gardé, Antigravity écarté', voientImages([{ provider: agy, model: 'g' }, { provider: codex('x'), model: '' }]).map(c => c.provider.type).join() === 'codex-cli');
check('secours : liste vide ou absente → aucun', voientImages([]).length === 0 && voientImages(undefined).length === 0);

// ---------- 2 et 3. Bascule sur Codex ----------
const r = await voirImageSecours({ fichier: img, question: 'le graphique est-il lisible ?', secours: [{ provider: agy, model: 'g' }, { provider: codex('a'), model: 'gpt-5.4' }] });
const a = appels[0] || {};
check('Codex appelé une fois, Antigravity jamais', appels.length === 1 && a.id === 'a', JSON.stringify(appels.map(x => x.id)));
check('image jointe : imagesPourAgy la retrouve (le vrai Codex reçoit --image)', imagesPourAgy(a.prompt, a.agent?.imagesBases || []).join() === realpathSync(img), `${a.prompt} | ${JSON.stringify(a.agent)}`);
check('rien d\'autre que le dossier de l\'image n\'est ouvert', (a.agent?.imagesBases || []).length === 1 && resolve(a.agent.imagesBases[0]) === resolve(dir) && resolve(a.cwd) === resolve(dir));
check('aucun outil de Jacquard donné à Codex', !a.agent?.mcpConfig && !a.agent?.tools);
check('la question est transmise', /le graphique est-il lisible/.test(a.prompt));
check('consigne adaptée (pas « ouvre avec Read »)', !/Ouvre l'image avec Read/.test(a.prompt) && /Regarde l'image jointe/.test(a.prompt));
check('modèle demandé transmis', a.model === 'gpt-5.4');
check('réponse : description, modèle exact vérifié, moteur', r.description.startsWith('RENDU OK') && r.modele_exact === 'gpt-5.4-codex' && r.verifie === true && r.par === 'Codex a', JSON.stringify(r));

appels.length = 0;
const r2 = await voirImageSecours({ fichier: img, secours: [{ provider: codex('b', { echoue: true }), model: '' }, { provider: codex('c'), model: '' }] });
check('un Codex en échec : le suivant regarde', appels.map(x => x.id).join() === 'b,c' && r2.par === 'Codex c', JSON.stringify(r2));
check('question par défaut si absente', /Que montre cette image/.test(appels[1]?.prompt || ''));

let e3 = null; try { await voirImageSecours({ fichier: img, secours: [{ provider: codex('d', { echoue: true }), model: '' }] }); } catch (e) { e3 = e; }
check('tous les Codex en échec : l\'erreur remonte', /usage limit/.test(e3?.message || ''), e3?.message);
let e4 = null; try { await voirImageSecours({ fichier: img, secours: [{ provider: codex('e', { texte: '   ' }), model: '' }] }); } catch (e) { e4 = e; }
check('réponse vide : échec, pas une fausse description', /réponse vide/.test(e4?.message || ''), e4?.message);

// ---------- 4. Aucun secours permis ----------
for (const [nom, s] of [['projet sensible ou autre personne (secoursPour → [])', []], ['dossier central relié (Antigravity seul)', [{ provider: agy, model: 'g' }]]]) {
  let e = null; appels.length = 0; try { await voirImageSecours({ fichier: img, secours: s }); } catch (x) { e = x; }
  check(`${nom} : refus clair, aucun appel`, /aucun moteur de secours/.test(e?.message || '') && appels.length === 0, e?.message);
}

// ---------- 5. Route voir_image (lecture du code, pas d'appel) ----------
const route = readFileSync(join(ROOT, 'server', 'routes-agents.mjs'), 'utf8');
const bloc = route.slice(route.indexOf("case 'voir_image'"), route.indexOf("case 'generer_image'"));
check('route : Claude d\'abord (voirImage)', /await voirImage\(\{ fichier: f/.test(bloc));
check('route : secours filtrés par runner.secoursPour du projet', /runner\.secoursPour\?\.\(db\.getProject\(from\)\)/.test(bloc));
check('route : jamais de secours pour un fil incognito', /db\.getThread\(th\)\?\.incognito\) \? \[\]/.test(bloc));
check('route : bascule tracée au journal et dans la réponse', /Claude indisponible : \$\{cause\}/.test(bloc) && /bascule: `Claude indisponible/.test(bloc));
check('route : 502 garde la cause de Claude et celle du secours', /vision indisponible : \$\{e\.message\}/.test(bloc) && /aucun secours permis pour ce projet/.test(bloc));
const runner = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
check('runner : secoursPour exporté', /return \{[^}]*\bsecoursPour\b/.test(runner));

try { rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log(`\n[vision-secours] ${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
