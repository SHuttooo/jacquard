import { correspond, lignesDe } from '../server/memoire-oubli.mjs';
let ko = 0; const ok = (c, m) => { console.log((c ? 'OK   ' : 'ÉCHEC ') + m); if (!c) ko++; };
const L = '- 2026-12-06 : Dans le projet Jacquard, le soir après 22 h (heure de Paris), l’utilisateur préfère des réponses très courtes.';
ok(correspond(L, 'le soir après 22h, réponses très courtes'), '« 22h » trouve « 22 h »');
ok(correspond(L, 'réponses courtes le soir après 22 h'), 'reformulation proche trouvée');
ok(!correspond(L, 'L’utilisateur aime le café noir'), 'sujet sans rapport non trouvé');
ok(lignesDe(L + '\nautre', 'soir après 22h réponses courtes').length === 1, 'une seule ligne');
process.exit(ko ? 1 : 0);
