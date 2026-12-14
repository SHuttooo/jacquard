import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright';
const root = fileURLToPath(new URL('../../', import.meta.url));
const data = await mkdtemp(join(tmpdir(), 'jacquard-architecture-ui-'));
const reserve = createServer();
await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
const port = reserve.address().port;
await new Promise(resolve => reserve.close(resolve));
await writeFile(join(data, 'instance.json'), JSON.stringify({id:randomUUID(),fonctions:{routines:false,messagerie:false}}));
const faux = join(data, process.platform === 'win32' ? 'interdit.cmd' : 'interdit.sh');
await writeFile(faux, process.platform === 'win32' ? '@exit /b 99' : '#!/bin/sh\nexit 99');
const serveur = spawn(process.execPath, ['--no-warnings', join(root, 'server/index.mjs')], {
    cwd: root, windowsHide:true, stdio:['ignore','pipe','pipe'],
    env:{...process.env,JACQUARD_TEST_DIR:data,JACQUARD_PORT:String(port),JACQUARD_BANC_11:'1',JACQUARD_TEST_CODEX:faux,JACQUARD_TEST_REEL:'',JACQUARD_ATTENTE_AUTO:'0'}
});
let logs = '';
serveur.stdout.on('data', b => { logs += b; });
serveur.stderr.on('data', b => { logs += b; });
const browser = await chromium.launch({executablePath:process.env.PW_CHROME || undefined});
const base = `http://127.0.0.1:${port}`;
try {
    for (let i=0;i<200;i++) {
        if (serveur.exitCode != null) throw Error(logs.slice(-1500));
        try { const r=await fetch(base+'/api/login/etat'); if(r.ok)break; } catch {}
        await new Promise(resolve=>setTimeout(resolve,100));
    }
    const page = await browser.newPage({serviceWorkers:'block'});
    const erreurs=[];page.on('pageerror',e=>erreurs.push(e.message));
    await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    const api = async (p, method='GET', data) => {
        const r=await page.request.fetch(base+p,{method,data,headers:{'x-jacquard-client':'1'}});
        const j=await r.json(); assert.ok(r.ok(), `${method} ${p}: ${r.status()} ${JSON.stringify(j)}`); return j;
    };
    await api('/api/login','POST',{identifiant:'proprio',nom:'Compte fictif',phrase:'phrase de banc locale uniquement'});
    const parent=(await api('/api/projects','POST',{name:'Parent architecture fictif',architecture:'equipe',niveau:'edition',rediger:false})).project;
    await api('/api/roles/affectations','PUT',{creneau:'pilote',projet:parent.id,role:'pilote-etudes'});
    const enfants=[];
    for (const architecture of ['pilote','equipe','pipeline','solo']) {
        await page.goto(base+`/#/p/${parent.id}`,{waitUntil:'domcontentloaded'});
        await page.keyboard.press('Control+Shift+n');
        await page.locator('#np-arch').waitFor();
        assert.deepEqual(await page.locator('#np-arch option').evaluateAll(xs=>xs.map(x=>x.value)),['pilote','equipe','pipeline','solo']);
        assert.equal(await page.locator('#np-arch').inputValue(),'pilote');
        await page.locator('#np-name').fill('Architecture '+architecture+' fictive');
        await page.locator('#np-arch').selectOption(architecture);
        await page.locator('#np-niv').selectOption('edition');
        await page.locator('#np-red').uncheck();
        const requete=page.waitForRequest(r=>r.method()==='POST' && new URL(r.url()).pathname==='/api/projects',{timeout:5000});

        await page.locator('#np button.primary').click();
        let requeteRecue;try { requeteRecue=await requete; }catch(e){console.log('FORMULAIRE',await page.locator('#np').evaluate(f=>({valide:f.checkValidity(),nom:f.querySelector('#np-name').value,html:f.outerHTML,submit:typeof f.onsubmit})).catch(()=>null));throw e;}
        const corps=requeteRecue.postDataJSON();
        assert.equal(corps.parent_id,parent.id,'Le POST cible le parent de l’URL même avant son chargement');
        assert.equal(corps.architecture,architecture);
        assert.equal(corps.rediger,false);
        await page.locator('#np').waitFor({state:'hidden'});
        const ps=await api('/api/projects');
        const enfant=ps.find(p=>p.name==='Architecture '+architecture+' fictive');
        assert.ok(enfant);assert.equal(enfant.parent_id,parent.id);assert.equal(enfant.architecture,architecture);enfants.push(enfant);
        const aff=await api('/api/roles/affectations?projet='+enfant.id);
        assert.equal(aff.pilote.role,'pilote-etudes');assert.equal(aff.pilote.herite_de,parent.id);
    }
    const autre=(await api('/api/projects','POST',{name:'Autre parent fictif',rediger:false})).project;
    await page.goto(base+`/#/p/${autre.id}`,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.querySelector('#crumbs')?.textContent?.includes('Autre parent fictif'));
    await page.evaluate(id=>{location.hash='#/p/'+id;},parent.id);
    await page.keyboard.press('Control+Shift+n');
    await page.locator('#np-name').fill('Navigation rapide fictive');
    await page.locator('#np-red').uncheck();
    const rapide=page.waitForRequest(r=>r.method()==='POST' && new URL(r.url()).pathname==='/api/projects');
    await page.locator('#np button.primary').click();
    assert.equal((await rapide).postDataJSON().parent_id,parent.id);
    await page.locator('#np').waitFor({state:'hidden'});
    let lecturesRegles=0;
    page.on('request',r=>{if(new URL(r.url()).pathname==='/api/regles')lecturesRegles++;});
    await page.context().setOffline(true);
    await page.keyboard.press('Control+Shift+n');
    await page.locator('#np-name').waitFor();
    assert.deepEqual(await page.locator('#np-arch option').evaluateAll(xs=>xs.map(x=>x.value)),['pilote','equipe','pipeline','solo']);
    assert.equal(lecturesRegles,0,'Sans réseau, les règles déjà chargées suffisent');
    await page.locator('#np-x').click();
    await page.context().setOffline(false);
    const enfant=enfants[0];
    const bibliotheque=await api('/api/bibliotheque?role=codeur&projet='+enfant.id);
    assert.ok(bibliotheque.roles.some(r=>r.id==='codeur'));
    assert.ok(bibliotheque.skills.some(s=>s.nom==='code-propre'));
    await api('/api/roles/affectations','PUT',{creneau:'pilote',projet:enfant.id,role:'orchestrateur'});
    assert.equal((await api('/api/roles/affectations?projet='+enfant.id)).pilote.role,'orchestrateur');
    assert.equal((await api('/api/roles/affectations?projet='+parent.id)).pilote.role,'pilote-etudes');
    await api('/api/roles/affectations','PUT',{creneau:'pilote',projet:enfant.id,role:null});
    assert.equal((await api('/api/roles/affectations?projet='+enfant.id)).pilote.herite_de,parent.id);
    const db=new DatabaseSync(join(data,'jacquard.db'),{readOnly:true});
    for(const enfant of enfants){const stocke=db.prepare('SELECT parent_id, architecture FROM projects WHERE id=?').get(enfant.id);assert.equal(stocke.parent_id,parent.id);assert.equal(stocke.architecture,enfant.architecture);}
    assert.equal(db.prepare('SELECT parent_id FROM projects WHERE name=?').get('Navigation rapide fictive').parent_id,parent.id);
    assert.equal(db.prepare('SELECT count(*) n FROM runs').get().n,0,'Aucun appel modèle');
    assert.deepEqual(erreurs,[]);
    db.close();
    console.log(JSON.stringify({ok:true,architectures:enfants.map(p=>p.architecture),roleHerite:'pilote-etudes',surcharge:'orchestrateur',skill:'code-propre',appelsModeles:0}));
} finally {
    await browser.close();
    if(serveur.exitCode==null){serveur.kill();await new Promise(resolve=>serveur.once('exit',resolve));}
    await rm(data,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
