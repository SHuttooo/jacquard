// Filtres PowerShell d'un tube (01/12 soir) : « | Select-Object -First 5 » ne rend plus une lecture « non analysée » ;
// un bloc de script { … } reste « non analysé » (il peut exécuter n'importe quoi).
import { resumerAccord } from '../server/resume-accord.mjs';
let ok = 0, ko = 0;
const check = (n, c, d = '') => { if (c) { ok++; console.log('OK   ' + n); } else { ko++; console.log('ÉCHEC ' + n + ' — ' + d); } };
const R = c => resumerAccord({ outil: 'executer_sur_pc', input: { commande: c } });
const a = R('Get-ChildItem -Path "C:\\Users\\M\\Downloads" -Filter *.zip | Select-Object -First 5');
check('Get-ChildItem | Select-Object : lecture seule', a.lecture_seule && /^Lecture seule sur ton PC/.test(a.phrase), a.phrase);
const b = R('Get-ChildItem C:\\x | Sort-Object LastWriteTime -Descending | Format-Table Name, Length');
check('Sort-Object + Format-Table : lecture seule', b.lecture_seule, b.phrase);
const c = R('Get-ChildItem C:\\x | Where-Object { $_.Delete() }');
check('Where-Object avec bloc de script : reste « non analysée »', !c.lecture_seule && /non analysée/.test(c.phrase), c.phrase);
const d = R('Get-ChildItem C:\\x | Select-Object @{n="x";e={Remove-Item C:\\y}}');
check('Select-Object avec propriété calculée : jamais « lecture seule »', !d.lecture_seule, d.phrase);
const e = R('Get-ChildItem C:\\x | Select-Object -First 3 | Remove-Item');
check('Tube qui finit par Remove-Item : SUPPRIME', /SUPPRIME/.test(e.phrase), e.phrase);
console.log(`\n[resume-filtres-ps] ${ok} / ${ok + ko} réussis`);
process.exit(ko ? 1 : 0);
