// Quota épuisé ≠ limite passagère (amélioration auto du 30/11) : classement des messages des fournisseurs, heure de
// reprise lue dans le message, santé (états « quota » / « limite »), décision de nouvel essai, message d'échec.
import { natureLimite, finLimite, decider } from '../server/fiabilite.mjs';
import { createSante } from '../server/sante-fournisseurs.mjs';
import { resumeEchecs } from '../server/runner.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const T = new Date(2026, 10, 30, 12, 0, 0).getTime(); // midi, heure locale du serveur
const nat = (m, o = {}) => natureLimite(m, { maintenant: T, ...o });

// ---------- Classement ----------
const quotas = ["Claude AI usage limit reached|" + Math.floor((T + 3 * 3600e3) / 1000), "You've hit your limit · resets 3pm (Europe/Paris)", 'Weekly limit reached', "You've hit your usage limit. Try again in 2 days 3 hours.", 'RESOURCE_EXHAUSTED: Quota exceeded for quota metric requests per day', 'quota épuisé', '5-hour limit reached ∙ resets 5pm', 'insufficient_quota'];
for (const m of quotas) check(`Quota épuisé : « ${m.slice(0, 50)} »`, nat(m)?.type === 'quota', JSON.stringify(nat(m)));
const passageres = ['API Error: 429 rate_limit_error', 'Rate limit exceeded (429)', 'Too many requests, retry after 20', 'Rate limit reached for requests', 'overloaded_error 529', 'please try again in 30 seconds (429)'];
for (const m of passageres) check(`Limite passagère : « ${m.slice(0, 50)} »`, nat(m)?.type === 'limite', JSON.stringify(nat(m)));
check('Erreur sans rapport : null', nat('Le prompt est invalide') === null && nat('ECONNREFUSED') === null);
check('Fenêtre connue à 100 % : quota même pour un simple 429', nat('429 too many requests', { quota: { pct: 100, resetsAt: new Date(T + 7200e3).toISOString() } })?.type === 'quota');
check('Reprise annoncée dans plus de 15 min : quota', nat('rate limited, retry after 3600')?.type === 'quota');

// ---------- Heure de reprise ----------
check('« |epoch » de Claude', nat(quotas[0]).jusqua === Math.floor((T + 3 * 3600e3) / 1000) * 1000);
check('« resets 3pm » → 15:00 aujourd\'hui', finLimite('resets 3pm', T) === new Date(2026, 10, 30, 15, 0).getTime());
check('« resets 11am » (déjà passé) → demain 11:00', finLimite('resets 11am', T) === new Date(2026, 11, 1, 11, 0).getTime());
check('« resets at 14:05 »', finLimite('limit reached, resets at 14:05', T) === new Date(2026, 10, 30, 14, 5).getTime());
check('« try again in 2 days 3 hours »', finLimite('Try again in 2 days 3 hours.', T) === T + 51 * 3600e3);
check('« retry after 20 » (secondes)', finLimite('retry after 20', T) === T + 20e3);
check('Rien d\'annoncé : null', finLimite('Weekly limit reached', T) === null);

// ---------- Santé ----------
let t = T;
const S = createSante({ now: () => t, chargeQuota: id => (id === 'claude' ? { pct: 62, fenetre: 'Semaine', resetsAt: new Date(T + 86400e3).toISOString() } : null) });
const claude = { id: 'claude', nom: 'Claude' }, gem = { id: 'antigravity', nom: 'Gemini' };
let r = S.noterEchec(claude, 'API Error: 429 rate_limit_error');
check('429 en rafale : « limite » 30 s, pas jusqu\'à la remise à zéro de la semaine', r.kind === 'limite' && r.jusqua === T + 30e3 && S.etat(claude).etat === 'limite', JSON.stringify(r));
r = S.noterEchec(claude, 'API Error: 429 rate_limit_error');
check('2e limite d\'affilée : 60 s', r.kind === 'limite' && r.jusqua === T + 60e3);
check('Libellé : limite passagère, pas le quota', /trop de demandes d'affilée \(limite passagère, pas le quota\)/.test(S.etat(claude).libelle), S.etat(claude).libelle);
check('Relancer lève une limite passagère', S.leverEcarts() === 1 && S.etat(claude).etat === 'disponible');
r = S.noterEchec(claude, "You've hit your limit · resets 3pm");
check('Forfait épuisé avec heure annoncée : « quota » jusqu\'à 15:00', r.kind === 'quota' && r.jusqua === new Date(2026, 10, 30, 15, 0).getTime() && S.etat(claude).etat === 'quota', JSON.stringify(r));
check('Relancer ne lève PAS un quota épuisé', S.leverEcarts() === 0 && S.etat(claude).etat === 'quota');
r = S.noterEchec(gem, 'Weekly limit reached');
check('Quota sans heure connue : hors service 15 min (avant : 30 s, réessayé en boucle)', r.kind === 'quota' && r.jusqua === T + 15 * 60e3, JSON.stringify(r));
t = T + 16 * 60e3;
check('Après 15 min : de nouveau disponible', S.etat(gem).etat === 'disponible');
const rr = S.noterEchec(gem, 'Retry after 10 seconds : too many requests');
check('Limite avec « retry after » : reprise à l\'heure annoncée', rr.kind === 'limite' && rr.jusqua === t + 10e3, JSON.stringify(rr));
S.noterSucces('antigravity');
check('Succès : la limite est effacée', S.etat(gem).etat === 'disponible' && !S.misALEcart(gem));

// ---------- Nouvel essai ----------
check('Limite passagère, rien fait : nouvel essai', decider({ erreur: 'API Error: 429 rate_limit_error', essai: 1 }).reessayer);
check('Forfait épuisé sans reprise proche : modèle suivant, sans attendre', (d => !d.reessayer && /quota épuisé/.test(d.raison))(decider({ erreur: 'Weekly limit reached', essai: 1 })));
check('Forfait « épuisé » mais reprise annoncée dans 20 s : on attend', decider({ erreur: 'usage limit reached', essai: 1, indice: 20000 }).reessayer);

// ---------- Message d'échec ----------
const m1 = resumeEchecs(['Claude : 429 too many requests', 'Gemini : rate limit exceeded']);
check('Échec : toutes des limites passagères → « Relancer dans une minute »', /limite passagère, pas le quota/.test(m1) && /dans une minute/.test(m1), m1.split('\n')[0]);
const m2 = resumeEchecs(["Claude : You've hit your limit · resets 3pm", 'Gemini : Weekly limit reached']);
check('Échec : tous les forfaits épuisés → « forfait épuisé »', /quota atteint \(forfait épuisé\)/.test(m2), m2.split('\n')[0]);
const m3 = resumeEchecs(['Claude : API Error: 429 rate_limit_error', 'Google : quota épuisé']);
check('Échec : mélange → « quota atteint » (comme avant)', /quota atteint sur tous les modèles/.test(m3), m3.split('\n')[0]);
check('Connexion expirée détectée par le code 401 seul', /connexion du compte expirée/.test(resumeEchecs(['Claude : API Error: 401 {"type":"error"}'])));

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
