// Régression Appareils : véritable serveur isolé + Edge mobile, aucun modèle.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,writeFileSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import {once} from 'node:events';
const ROOT=resolve(fileURLToPath(import.meta.url),'../..');
const {chromium}=await import(process.env.BANC_PLAYWRIGHT ? pathToFileURL(process.env.BANC_PLAYWRIGHT).href : 'playwright');
const dir=mkdtempSync(join(tmpdir(),'jacquard-appareils-'));
const reserve=createServer().listen(0,'127.0.0.1');await once(reserve,'listening');
const port=reserve.address().port;await new Promise(r=>reserve.close(r));
const base=`http://127.0.0.1:${port}`;
mkdirSync(join(dir,'secrets'));
writeFileSync(join(dir,'instance.json'),JSON.stringify({id:randomUUID(),hote:'NAS-SYNTHETIQUE',fonctions:{routines:false,messagerie:false}}));
const srv=spawn(process.execPath,['--no-warnings',join(ROOT,'server/index.mjs')],{cwd:ROOT,env:{...process.env,JACQUARD_TEST_DIR:dir,JACQUARD_SECRETS_DIR:join(dir,'secrets'),JACQUARD_PORT:String(port)},stdio:['ignore','pipe','pipe']});
let logs='';srv.stdout.on('data',d=>logs+=d);srv.stderr.on('data',d=>logs+=d);
let browser;const checks=[];const check=(n,v)=>{assert.ok(v,n);checks.push(n);console.log('OK',n)};
try {
 for(let i=0;i<100;i++){try{if((await fetch(base+'/api/login/etat')).ok)break}catch{}await new Promise(r=>setTimeout(r,150));if(i===99)throw Error(logs)}
 browser=await chromium.launch({executablePath:process.env.PW_CHROME,headless:true});
 const mobile=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile',extraHTTPHeaders:{'x-forwarded-for':'100.64.0.9'}});
 const windows=await browser.newContext({userAgent:'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Electron/33.0'});
 const req=async(ctx,p,method='GET',data)=>ctx.request.fetch(base+p,{method,data,headers:{'x-jacquard-client':'1'}});
 const login={identifiant:'proprio',nom:'Compte synthétique',phrase:'phrase synthétique longue appareils'};
 check('Création compte synthétique',(await req(windows,'/api/login','POST',login)).ok());
 check('Connexion Android distante',(await req(mobile,'/api/login','POST',login)).ok());
 const association=await windows.request.post(base+'/api/pc/associer-appli',{data:{},headers:{'x-jacquard-client':'1','x-jacquard-appli':'bureau'}});
 assert.equal(association.status(),200);const {jeton}=await association.json();
 assert.equal((await fetch(base+'/api/pc/travail',{headers:{'x-pc-jeton':jeton,'x-pc-nom':'PC-SYNTHETIQUE','x-pc-os':'windows'}})).status,200);
 const page=await mobile.newPage();const distant=[];await page.route('**/*',route=>{if(new URL(route.request().url()).origin!==base){distant.push(route.request().url());return route.abort()}return route.continue()});
 await page.goto(base+'/#/reglages/pc');await page.locator('#pc-off').waitFor();
 const panel=page.locator('.reg-global');
 check('NAS nommé visible',await panel.getByText('NAS-SYNTHETIQUE',{exact:true}).isVisible());
 check('PC nommé visible',await panel.getByText('PC-SYNTHETIQUE',{exact:true}).isVisible());
 check('Android session courante',/Android.*cet appareil/.test(await panel.innerText()));
 check('Windows autre session',/Windows.*appli bureau/.test(await panel.innerText()));
 check('Une seule session déconnectable',await panel.locator('[data-session-retirer]').count()===1);
 check('Mobile sans débordement horizontal',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 if(process.env.CAPTURE_APPAREILS)await page.screenshot({path:process.env.CAPTURE_APPAREILS,fullPage:true});
 const autreId=await panel.locator('[data-session-retirer]').getAttribute('data-session-retirer');
 await panel.locator(`[data-session-nommer="${autreId}"]`).click();
 await page.locator('#boite .boite-i').fill('Portable Windows recette');
 await page.locator('#boite [data-oui]').click();
 await panel.getByText('Portable Windows recette',{exact:true}).waitFor();
 await page.locator('#appareils-actualiser').click();
 await panel.getByText('Portable Windows recette',{exact:true}).waitFor();
 check('Alias par vrai bouton Renommer persisté', (await (await req(mobile,'/api/login/appareils')).json()).some(a=>a.id===autreId&&a.alias==='Portable Windows recette'));
 const cookie=(await windows.cookies(base)).map(c=>c.name+'='+c.value).join('; ');
 const sseAbort=new AbortController();
 const sse=await fetch(base+'/api/events',{headers:{cookie},signal:sseAbort.signal});
 const sseReader=sse.body.getReader();
 const finSse=(async()=>{try{while(!(await sseReader.read()).done){}return true}catch{return false}})();
 await panel.locator('[data-session-retirer]').click();await page.locator('#boite [data-non]').click();
 check('Annulation conserve session Windows',(await req(windows,'/api/projects')).status()===200);
 await panel.locator('[data-session-retirer]').click();await page.locator('#boite [data-oui]').click();
 await page.waitForFunction(()=>!document.querySelector('[data-session-retirer]'));
 check('Flux SSE autre session immédiatement fermé',await Promise.race([finSse,new Promise(r=>setTimeout(()=>r(false),2000))]));sseAbort.abort();
 check('Session Windows réellement révoquée',(await req(windows,'/api/projects')).status()===401);
 check('Session Android et accès conservés',(await req(mobile,'/api/projects')).status()===200);
 const associationCourante=(await (await req(mobile,'/api/pc')).json()).association;
 const stale=await mobile.request.delete(base+'/api/pc',{headers:{'x-jacquard-client':'1','If-Match':'"carte-perimee"'}});
 check('Carte périmée refusée 412',stale.status()===412);
 check('Association courante intacte après 412',(await (await req(mobile,'/api/pc')).json()).association===associationCourante);
 await page.locator('#pc-off').click();await page.locator('#boite [data-non]').click();
 check('Annulation conserve association',(await (await req(mobile,'/api/pc')).json()).associe);
 const debutAttente=Date.now();
 const attente=fetch(base+'/api/pc/travail?attente=20',{headers:{'x-pc-jeton':jeton}});
 await new Promise(r=>setTimeout(r,150));
 const suppression=page.waitForRequest(r=>r.method()==='DELETE'&&r.url()===base+'/api/pc');
 await page.locator('#pc-off').click();await page.locator('#boite [data-oui]').click();
 check('Vraie UI envoie If-Match exact',(await suppression).headers()['if-match']==='"'+associationCourante+'"');
 check('Long poll révoqué sans attendre 20s',(await attente).status===403&&Date.now()-debutAttente<4000);
 await page.waitForFunction(()=>document.querySelector('#pc-etat')?.textContent.includes('aucun PC associé'));
 check('Ancien jeton PC refusé',(await fetch(base+'/api/pc/travail',{headers:{'x-pc-jeton':jeton}})).status===403);
 check('Session courante conservée après dissociation',(await req(mobile,'/api/projects')).status()===200);
 await page.reload();await page.goto(base+'/#/reglages/pc');await page.locator('#appareils-actualiser').waitFor();
 check('Dissociation persistée après rechargement',!(await (await req(mobile,'/api/pc')).json()).associe);
 check('Aucune requête distante',distant.length===0);
 console.log(JSON.stringify({ok:true,checks:checks.length,modele:0,serveurReel:true,edgeMobile:true}));
} finally {await browser?.close();if(srv.exitCode===null){srv.kill();await once(srv,'exit').catch(()=>{});}rmSync(dir,{recursive:true,force:true});}




