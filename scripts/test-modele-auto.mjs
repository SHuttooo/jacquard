import { modeleReel, effortReel } from '../server/providers/proc.mjs';
import { preparerAppelAgy } from '../server/providers/agy-cli.mjs';
const eq=(a,b,n)=>{ if(JSON.stringify(a)!==JSON.stringify(b)){console.log('ÉCHEC',n,a,b);process.exitCode=1}else console.log('ok',n)};
eq(modeleReel('auto'),null,'auto');eq(modeleReel(''),null,'vide');eq(modeleReel('antigravity:auto'),null,'x:auto');
eq(modeleReel('auto','gemini-x'),'gemini-x','défaut');eq(modeleReel('gemini-4-argon'),'gemini-4-argon','normal');
eq(effortReel(''),null,'effort vide');eq(effortReel('High'),'high','effort');
for (const m of ['auto','',undefined,'défaut']) { const {args}=preparerAppelAgy('x',{modele:m}); eq(args.includes('--model')||args.includes('--effort'),false,'agy sans --model pour '+JSON.stringify(m)); }
const {args}=preparerAppelAgy('x',{modele:'gemini-4-argon-high'}); eq(args[args.indexOf('--model')+1],'gemini-4-argon-high','agy modèle normal');
