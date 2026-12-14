import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const web = new URL('../../web/', import.meta.url);
const origine = 'http://jacquard.test';
const projet = {id:'jacquard', name:'Projet test'};
const fil = {id:'fil', project_id:'jacquard', title:'Interface de développement'};
const api = {
  '/api/login/etat': {connecte:true, moi:{id:'test',role:'admin',racine:'jacquard',nom:'Test'}},
  '/api/projects':[projet], '/api/projects/jacquard':{project:projet,chemin:[projet],threads:[fil],enfants:[],fils:[],taches:[],donnees:[]},
  '/api/threads/fil':{thread:fil,messages:[]}, '/api/pc/commandes':[], '/api/envois':[], '/api/tasks':[], '/api/activity':[], '/api/demandes':[],
  '/api/recents':{fils:[],compteurs:{}}, '/api/regles':{niveaux:{},architectures:{}},
};
const navigateur = await chromium.launch({executablePath:process.env.PW_CHROME || undefined});
try {
  const page = await navigateur.newPage({viewport:{width:1600,height:900}, serviceWorkers:'block'});
  await page.route('**/*',async r=>{
    const u=new URL(r.request().url());
    if(u.origin!==origine)return r.abort();
    if(r.request().headers().accept==='text/event-stream')return r.fulfill({contentType:'text/event-stream',body:'retry: 60000\n\n'});
    if(u.pathname.startsWith('/api/'))return r.fulfill({json:api[u.pathname] ?? {}});
    const nom=u.pathname.slice(1)||'index.html';
    try {return await r.fulfill({body:await readFile(new URL(nom,web)),contentType:nom.endsWith('.js')?'text/javascript':nom.endsWith('.css')?'text/css':'text/html'});}
    catch{return r.fulfill({status:404});}
  });
  const taille = async (id, dimension) => (await page.locator(id).boundingBox())[dimension];
  const proche = (a,b) => assert.ok(Math.abs(a-b)<2,`${a} vs ${b}`);
  const ouvrirTerminal=()=>page.getByRole('button',{name:'Terminal du fil',exact:true}).click();
  await page.goto(origine+'/#/p/jacquard/t/fil',{waitUntil:'domcontentloaded'});
  await ouvrirTerminal();
  const style = (selector, property) => page.locator(selector).first().evaluate((el, key) => getComputedStyle(el)[key], property);
  assert.equal(await style('#composer .comp-box', 'borderTopLeftRadius'), '10px');
  assert.equal(await style('#tabs button', 'borderTopLeftRadius'), '5px');
  assert.ok(parseFloat(await style('[data-terminal-ouvrir]', 'fontSize')) >= 14);
  await page.setViewportSize({width:3840,height:2160});
  proche(await taille('#terminal-fil','width'),3840 * .42);
  await page.setViewportSize({width:1280,height:800});
  assert.ok(await taille('#main','width') >= 360);
  const titre = page.locator('#crumbs button.cur');
  await titre.waitFor();
  assert.ok((await titre.boundingBox()).height < 48, 'Le titre reste lisible sur une ligne');
  assert.ok(await taille('#terminal-fil','width') >= 380);
  await page.setViewportSize({width:1600,height:900});
  const gauche=await taille('#side','width'), droite=await taille('#terminal-fil','width');
  await page.locator('#side-resize').press('ArrowRight');
  proche(await taille('#side','width'),gauche+16);
  const prise=await page.locator('#right-resize').boundingBox();
  const x=prise.x+3,y=prise.y+prise.height/2;
  await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x-100,y,{steps:5}); await page.mouse.up();
  proche(await taille('#terminal-fil','width'),droite+100);
  await page.locator('#right-resize').press('ArrowRight');
  proche(await taille('#terminal-fil','width'),droite+84);
  const hauteur=await taille('#input','height');
  await page.locator('#saisie-resize').press('Shift+ArrowUp');
  proche(await taille('#input','height'),hauteur+64);
  await page.reload({waitUntil:'domcontentloaded'});
  await ouvrirTerminal();
  proche(await taille('#side','width'),gauche+16);
  proche(await taille('#terminal-fil','width'),droite+84);
  proche(await taille('#input','height'),hauteur+64);
  await page.locator('#right-resize').dblclick();
  proche(await taille('#terminal-fil','width'),droite);
  await page.locator('#nav-direct-btn').click();
  const nav = await taille('#right','width');
  await page.locator('#right-resize').press('ArrowLeft');
  proche(await taille('#right','width'),nav+16);
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('bt-ouvrir', {detail:{pid:'jacquard',chemin:'notes.md'}})));
  const conversation = await taille('#main','width');
  await page.locator('#ap-resize').press('ArrowLeft');
  proche(await taille('#main','width'),conversation+16);
  await page.locator('#ap-resize').press('End');
  await page.setViewportSize({width:1100,height:800});
  assert.ok(await taille('#apercu','width') >= 320);
  await page.locator('#ap-resize').press('Home');
  proche(await taille('#main','width'),conversation);
  await page.locator('#ap-x').click();
  await page.setViewportSize({width:390,height:844}); await ouvrirTerminal();
  proche(await taille('#terminal-fil','width'),390);
  assert.equal(await page.locator('#right-resize').isVisible(),false);
  assert.equal(await page.locator('#side-resize').isVisible(),false);
  await page.setViewportSize({width:1600,height:900});
  await page.goto(origine+'/#/reglages/apparence');
  const palette = page.locator('[data-palette-terminal]');
  await palette.selectOption('clair');
  await page.locator('#reg-x').click();
  await page.goto(origine+'/#/p/jacquard/t/fil');
  await page.reload({waitUntil:'domcontentloaded'});
  await ouvrirTerminal();
  assert.equal(await style('#terminal-fil','backgroundColor'),'rgb(250, 250, 250)');
  await page.goto(origine+'/#/reglages/apparence');
  await palette.selectOption('graphite');
  assert.equal(await style('#terminal-fil','backgroundColor'),'rgb(23, 25, 28)');
  console.log('Edge : navigation, terminal, saisie et navigateur ajustables ; tailles restaurées après rechargement, double-clic par défaut, volet mobile pleine largeur.');
} finally { await navigateur.close(); }
