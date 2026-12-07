// Test de la protection du compte Google d'Antigravity (#82) : rythme par minute et par heure, appels parallèles,
// détection des erreurs d'abus / de compte / 429 → pause + geste « En attente de toi », levée par le geste coché,
// pause gardée sur disque, réglages bornés ; puis le vrai fournisseur agy-cli avec un faux CLI agy (aucun appel réseau).
import { mkdtempSync, writeFileSync, readFileSync, chmodSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createProtectionAgy, reglagesProtection, natureErreurAgy, PROTECTION_DEFAUT, brancherProtectionAgy, protectionAgy } from '../server/agy-protection.mjs';
import { reordonnerParQuota } from '../server/seuils-quota.mjs';

let ok = 0, ko = 0;
const t = (nom, cond, info = '') => { if (cond) { ok++; console.log(`  ok  ${nom}`); } else { ko++; console.log(`  KO  ${nom} ${info}`); } };
const rejette = async (p) => { try { await p; return null; } catch (e) { return e; } };

// ---------- Réglages ----------
const R0 = reglagesProtection();
t('défauts prudents (≤ 6 par minute, ≤ 60 par heure, ≤ 2 en parallèle)', R0.par_minute <= 6 && R0.par_heure <= 60 && R0.paralleles <= 2 && R0.actif === true);
const R1 = reglagesProtection({ par_minute: 1000, par_heure: -3, paralleles: 'x', pause_compte_h: 2 });
t('valeurs de local.yaml bornées (1000/min → 60, -3/h → 1, texte ignoré)', R1.par_minute === 60 && R1.par_heure === 1 && R1.paralleles === PROTECTION_DEFAUT.paralleles && R1.pause_compte_h === 2);
t('actif: false respecté', reglagesProtection({ actif: false }).actif === false);

// ---------- Nature des erreurs ----------
t('429 → limite', natureErreurAgy('agy a quitté avec le code 1 : HTTP 429 Too Many Requests') === 'limite');
t('« rate limit exceeded » → limite', natureErreurAgy('Error: rate limit exceeded for project') === 'limite');
t('« suspended » → compte', natureErreurAgy('Your account has been suspended') === 'compte');
t('« abuse » → compte', natureErreurAgy('Request blocked: abuse detected') === 'compte');
t('« verify your account » → compte', natureErreurAgy('Please verify your account to continue') === 'compte');
t('« unusual traffic » → compte', natureErreurAgy('We detected unusual traffic from your network') === 'compte');
t('quota épuisé ordinaire → rien (la santé des fournisseurs le gère)', natureErreurAgy('You have exhausted your quota, resets at 14:00') === null);
t('erreur ordinaire → rien', natureErreurAgy('agy a quitté avec le code 2 : fichier introuvable') === null);
t('« vérifier le test » seul → rien', natureErreurAgy('Antigravity : FAILED — impossible de vérifier le test') === null);

// ---------- Horloge simulée ----------
function horloge() {
  let T = Date.parse('2026-11-30T10:00:00Z');
  const att = [];
  return {
    now: () => T,
    avancer: ms => { T += ms; for (const a of att.splice(0)) a(); },
    dormir: (ms, signal) => new Promise((res, rej) => { if (signal?.aborted) return rej(new Error('appel annulé')); att.push(res); }),
  };
}

// Rythme par minute : 4 lancés, le 5e attend que la minute glisse.
{
  const H = horloge();
  const P = createProtectionAgy({ now: H.now, dormir: H.dormir });
  const r = { par_minute: 4, par_heure: 100, paralleles: 10, attente_max_s: 300 };
  const libs = [];
  for (let i = 0; i < 4; i++) libs.push(await P.acquerir({ reglages: r }));
  libs.forEach(l => l());
  let parti = false;
  const p5 = P.acquerir({ reglages: r }).then(l => { parti = true; return l; });
  await new Promise(r2 => setTimeout(r2, 20));
  t('5e appel de la minute : attend (rien ne part)', parti === false);
  H.avancer(30e3); await new Promise(r2 => setTimeout(r2, 20));
  t('… toujours en attente 30 s plus tard', parti === false);
  H.avancer(31e3); await new Promise(r2 => setTimeout(r2, 20));
  t('… part quand la minute a glissé', parti === true);
  (await p5)();
  t('compteur de la dernière heure = 5', P.etat(r).derniere_heure === 5);
}

// Attente trop longue → refus clair.
{
  const H = horloge();
  const P = createProtectionAgy({ now: H.now, dormir: H.dormir });
  const r = { par_minute: 1, par_heure: 100, paralleles: 10, attente_max_s: 10 };
  (await P.acquerir({ reglages: r }))();
  const p = rejette(P.acquerir({ reglages: r }));
  await new Promise(r2 => setTimeout(r2, 10)); H.avancer(11e3); await new Promise(r2 => setTimeout(r2, 10)); H.avancer(1e3);
  const e = await p;
  t('attente au-delà de attente_max_s → refus « non envoyé »', !!e && /non envoyé/.test(e.message), e?.message);
}

// Rythme horaire : refus (pas d'attente d'une heure), avec l'heure du prochain essai.
{
  const H = horloge();
  const P = createProtectionAgy({ now: H.now, dormir: H.dormir });
  const r = { par_minute: 60, par_heure: 3, paralleles: 10 };
  for (let i = 0; i < 3; i++) (await P.acquerir({ reglages: r }))();
  const e = await rejette(P.acquerir({ reglages: r }));
  t('4e appel de l\'heure (max 3) → refusé tout de suite', !!e && /rythme maximal/.test(e.message) && /une heure/.test(e.message), e?.message);
  H.avancer(3601e3);
  const l = await rejette(P.acquerir({ reglages: r }).then(f => f()));
  t('une heure plus tard → de nouveau permis', l === null);
}

// Parallèles : au plus N en même temps, le suivant attend la fin d'un appel.
{
  const H = horloge();
  const P = createProtectionAgy({ now: H.now, dormir: H.dormir });
  const r = { par_minute: 60, par_heure: 100, paralleles: 2, attente_max_s: 300 };
  const a = await P.acquerir({ reglages: r }), b = await P.acquerir({ reglages: r });
  let parti = false;
  const pc = P.acquerir({ reglages: r }).then(l => { parti = true; return l; });
  await new Promise(r2 => setTimeout(r2, 20));
  t('3e appel simultané (max 2) : attend', parti === false && P.etat(r).en_cours === 2);
  a(); await new Promise(r2 => setTimeout(r2, 20));
  t('… part dès qu\'un appel se termine', parti === true);
  b(); (await pc)();
  t('plus aucun appel en cours', P.etat(r).en_cours === 0);
  const ac = new AbortController();
  const x = await P.acquerir({ reglages: r }), y = await P.acquerir({ reglages: r });
  const pz = rejette(P.acquerir({ reglages: r, signal: ac.signal }));
  ac.abort(); const ez = await pz;
  t('attente annulée (Échap) → « appel annulé »', !!ez && /annulé/.test(ez.message));
  x(); y();
}

// Pause sur erreur : geste déposé, appels refusés, levée par le geste coché ; pause sur disque.
{
  const H = horloge();
  const dir = mkdtempSync(join(tmpdir(), 'agy-prot-'));
  const fichier = join(dir, 'agy-protection.json');
  const gestes = []; const fermes = new Set(); const journal = [];
  const mk = () => createProtectionAgy({ now: H.now, dormir: H.dormir, fichier, alerter: a => { gestes.push(a); return 100 + gestes.length; }, demandeFermee: id => fermes.has(id), journal: (x, n) => journal.push([n, x]) });
  const P = mk();
  t('erreur ordinaire → pas de pause', P.noterErreur('agy a quitté avec le code 1 : syntaxe') === null && !P.enPause());
  t('« suspended » → nature compte', P.noterErreur('ERROR: Your Google account has been suspended') === 'compte');
  t('pause active', !!P.enPause() && P.enPause().nature === 'compte');
  t('geste déposé (titre d\'action, pas un accord)', gestes.length === 1 && /^Vérifier le compte Google/.test(gestes[0].titre) && /Fait/.test(gestes[0].detail));
  t('ligne d\'Activité en alerte', journal.some(([n, x]) => n === 'alerte' && /pause/.test(x)));
  const e = await rejette(P.acquerir({}));
  t('appel refusé pendant la pause (rien ne part), renvoi vers Q101', !!e && /pause de protection/.test(e.message) && /Q101/.test(e.message), e?.message);
  P.noterErreur('HTTP 429 Too Many Requests');
  t('nouvelle erreur pendant la pause → pas de second geste', gestes.length === 1);
  t('la pause « compte » n\'est pas raccourcie par un 429', P.enPause().nature === 'compte');
  t('pause gardée sur disque', existsSync(fichier) && JSON.parse(readFileSync(fichier, 'utf8')).alerte === 101);
  const P2 = mk();
  t('redémarrage : la pause est relue', !!P2.enPause());
  fermes.add(101);
  t('geste coché par l’utilisateur → pause levée', P2.enPause() === null);
  t('… et l\'appel repart', (await rejette(P2.acquerir({}).then(f => f()))) === null);
  t('… fichier de pause vidé', JSON.parse(readFileSync(fichier, 'utf8')).jusqua === undefined);
  // 429 : pause courte, levée à l'échéance.
  const P3 = createProtectionAgy({ now: H.now, dormir: H.dormir, alerter: a => { gestes.push(a); return 7; } });
  t('429 → nature limite + geste', P3.noterErreur('status 429: RESOURCE_EXHAUSTED rate limit') === 'limite' && /429/.test(gestes.at(-1).titre));
  H.avancer(29 * 60e3);
  t('429 : encore en pause à 29 min (défaut 30 min)', !!P3.enPause());
  H.avancer(2 * 60e3);
  t('429 : pause finie après 30 min', P3.enPause() === null);
  t('levée à la main', (P3.noterErreur('suspended'), P3.lever('essai')) === true && P3.enPause() === null);
  rmSync(dir, { recursive: true, force: true });
}

// ---------- Le vrai fournisseur agy-cli, avec un faux CLI agy ----------
if (process.platform !== 'win32') {
  const { createAgyCli } = await import('../server/providers/agy-cli.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'agy-faux-'));
  const compteur = join(dir, 'appels.txt');
  const faux = join(dir, 'agy');
  // Faux agy : --version / models répondent ; un appel « -p » note son passage puis réussit, ou échoue selon MODE.
  writeFileSync(faux, `#!/bin/sh
if [ "$1" = "--version" ]; then echo "agy 9.9.9"; exit 0; fi
if [ "$1" = "models" ]; then printf 'gemini-faux\\tGemini faux\\n'; exit 0; fi
echo x >> "${compteur}"
cat > /dev/null
MODE=$(cat "${join(dir, 'mode')}" 2>/dev/null)
if [ "$MODE" = "abus" ]; then echo "Error: account suspended for abuse, please verify your account" >&2; exit 3; fi
if [ "$MODE" = "429" ]; then echo '{"status":"ERROR","error":"429 Too Many Requests"}'; exit 0; fi
echo '{"status":"SUCCESS","response":"bonjour","conversation_id":"c1","usage":{"input_tokens":3,"output_tokens":1}}'
`);
  chmodSync(faux, 0o755);
  const gestes = [];
  brancherProtectionAgy({ fichier: join(dir, 'pause.json'), alerter: a => { gestes.push(a); return 55; }, demandeFermee: () => false });
  const pv = createAgyCli({ id: 'antigravity', nom: 'Google', type: 'agy-cli', commande: faux, modeles: [], protection: { par_minute: 30, par_heure: 100, paralleles: 2 } });
  const lire = async (gen) => { let txt = ''; for await (const ev of gen) if (ev.type === 'text') txt += ev.text; return txt; };
  const n = () => existsSync(compteur) ? readFileSync(compteur, 'utf8').trim().split('\n').filter(Boolean).length : 0;
  const txt = await lire(pv.chat({ prompt: 'salut', systemPrompt: 's', model: '', cwd: dir }));
  t('agy normal : réponse rendue', txt.includes('bonjour'), txt);
  t('agy normal : 1 appel compté', protectionAgy().etat().derniere_heure === 1 && n() === 1);
  writeFileSync(join(dir, 'mode'), 'abus');
  const e1 = await rejette(lire(pv.chat({ prompt: 'salut', systemPrompt: 's', model: '', cwd: dir })));
  t('agy « suspended / abuse » : erreur remontée', !!e1, e1?.message);
  t('… agy mis en pause + geste « Vérifier le compte Google »', !!protectionAgy().enPause() && gestes.length === 1 && /compte Google/.test(gestes[0].titre));
  const st = await pv.status();
  t('… status() : indisponible, raison de la pause', st.ok === false && st.pause_protection === true && /pause de protection/.test(st.detail), JSON.stringify(st));
  writeFileSync(join(dir, 'mode'), 'ok');
  const avant = n();
  const e2 = await rejette(lire(pv.chat({ prompt: 'salut', systemPrompt: 's', model: '', cwd: dir })));
  t('… appel suivant refusé SANS lancer agy', !!e2 && /pause de protection/.test(e2.message) && n() === avant, `${e2?.message} ${n()} ${avant}`);
  protectionAgy().lever('test');
  writeFileSync(join(dir, 'mode'), '429');
  const e3 = await rejette(lire(pv.chat({ prompt: 'salut', systemPrompt: 's', model: '', cwd: dir })));
  t('statut 429 dans le résultat JSON → erreur + pause « limite »', !!e3 && protectionAgy().enPause()?.nature === 'limite', e3?.message);
  protectionAgy().lever('test');
  // Rafale : 4 conversations en même temps avec paralleles: 2 → jamais plus de 2 agy en même temps.
  writeFileSync(join(dir, 'mode'), 'ok');
  let max = 0; const suivi = setInterval(() => { max = Math.max(max, protectionAgy().etat().en_cours); }, 2);
  await Promise.all([1, 2, 3, 4].map(() => lire(pv.chat({ prompt: 'salut', systemPrompt: 's', model: '', cwd: dir }))));
  clearInterval(suivi);
  t('rafale de 4 conversations : au plus 2 agy en même temps', max <= 2 && max >= 1, `max=${max}`);
  rmSync(dir, { recursive: true, force: true });
} else console.log('  (essai avec le faux CLI agy : seulement sous Linux)');

// ---------- Saturation (fiche 71a4f1eb6f12) : éviter de router un tour interactif vers un agy déjà plein ----------
{
  const H = horloge();
  const P = createProtectionAgy({ now: H.now, dormir: H.dormir });
  const r = { par_minute: 60, par_heure: 3, paralleles: 2, attente_max_s: 120 };
  t('sature() exposé et null tant que des créneaux restent libres', typeof P.sature === 'function' && P.sature(r) === null);
  const l1 = await P.acquerir({ reglages: r });
  t('1/2 en cours → pas saturé', typeof P.sature === 'function' && P.sature(r) === null);
  const l2 = await P.acquerir({ reglages: r });
  const sPar = typeof P.sature === 'function' ? P.sature(r) : null;
  t('2/2 en cours → saturé (raison paralleles)', sPar?.raison === 'paralleles' && sPar.en_cours === 2 && sPar.paralleles === 2, JSON.stringify(sPar));
  // Bascule quota interactive : avec agy saturé en parallèle, on passe sur Codex au lieu d'attendre 120 s et d'échouer.
  const claude = { id: 'claude', nom: 'Claude', type: 'claude-cli', local: false };
  const agy = { id: 'antigravity', nom: 'Antigravity', type: 'agy-cli', local: false, protection: r };
  const codex = { id: 'codex', nom: 'Codex', type: 'codex-cli', local: false };
  const charge = c => ({ pct: c.provider.id === 'claude' ? 95 : 10, fenetre: 'semaine' });
  const agySature = (p, fond) => { if (p.type !== 'agy-cli' || typeof P.sature !== 'function') return null; const s = P.sature(p.protection); return s && !(fond && s.raison === 'paralleles') ? s : null; };
  const rInt = reordonnerParQuota([{ provider: claude, model: 'opus' }], { niveau: 'courant', charge, secours: [agy, codex], exclu: p => !!agySature(p, false) });
  t('bascule quota interactive : agy plein (2/2) sauté → Codex choisi aussitôt', rInt.bascule?.vers?.provider?.id === 'codex', JSON.stringify(rInt.bascule?.vers?.provider?.id));
  const rFond = reordonnerParQuota([{ provider: claude, model: 'opus' }], { niveau: 'courant', charge, secours: [agy, codex], exclu: p => !!agySature(p, true) });
  t('bascule quota fil de fond : agy plein (2/2) gardé (il attendra son créneau)', rFond.bascule?.vers?.provider?.id === 'antigravity', JSON.stringify(rFond.bascule?.vers?.provider?.id));
  l1(); l2();
  t('créneaux libérés → plus saturé en parallèle', typeof P.sature === 'function' && P.sature(r) === null);
  const l3 = await P.acquerir({ reglages: r }); l3();
  const sH = typeof P.sature === 'function' ? P.sature(r) : null;
  t('rythme horaire atteint (3/3) → saturé (raison horaire, avec jusqua)', sH?.raison === 'horaire' && sH.jusqua > H.now(), JSON.stringify(sH));
  const rFondH = reordonnerParQuota([{ provider: claude, model: 'opus' }], { niveau: 'courant', charge, secours: [agy, codex], exclu: p => !!agySature(p, true) });
  t('rythme horaire atteint : même un fil de fond saute agy → Codex', rFondH.bascule?.vers?.provider?.id === 'codex', JSON.stringify(rFondH.bascule?.vers?.provider?.id));
  t('actif: false → jamais saturé', typeof P.sature === 'function' && P.sature({ ...r, actif: false }) === null);
  const runnerSrc = readFileSync(new URL('../server/runner.mjs', import.meta.url), 'utf8');
  t('runner branche agySature sur basculeQuotaTour, secoursHorsClaude, conseilSaute et pauseAgy', /function agySature\(/.test(runnerSrc) && /agySature\(p,\s*\{\s*fond\s*\}\)/.test(runnerSrc) && /!agySature\(p\)/.test(runnerSrc) && /!agySature\(agy\)/.test(runnerSrc) && /s\?\.raison === 'horaire'/.test(runnerSrc));
}

console.log(`\ntest-agy-protection : ${ok}/${ok + ko}`);
process.exit(ko ? 1 : 0);
