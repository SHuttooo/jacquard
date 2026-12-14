import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
const require = createRequire(import.meta.url), { creerGestionnaire } = require('../../electron/shell-pty.cjs');
// Banc uniquement : aucun serveur de production ni accès réseau. Tous les assets
// sont fournis par Playwright, la seule entrée PTY vient du frame local allowlisté.
const origine = 'http://jacquard.test', local = origine + '/__terminal/terminal-local.html';
const root = new URL('../../', import.meta.url), deps = process.env.TERMINAL_DEPS || join(process.env.LOCALAPPDATA, 'Jacquard/Bancs/terminal-dependances/node_modules');
const dossier = await mkdtemp(join(tmpdir(), 'jacquard-xterm-edge-'));
let page, execution = 0, evenements = 0, frameLocal;
const erreurs = [], sorties = [];
const gestionnaire = creerGestionnaire({ dossier, onSortie(id, texte, sequence) { sorties.push(texte); evenements++; if (frameLocal)
        frameLocal.evaluate(ev => window.__terminalRecevoir?.('sortie', ev), { id, texte, sequence }).catch(() => { }); }, onFin(id, fin) { if (frameLocal)
        frameLocal.evaluate(ev => window.__terminalRecevoir?.('fin', ev), { id, ...fin }).catch(() => { }); } });
const browser = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined, headless: true });
try {
    page = await browser.newPage({ viewport: { width: 1440, height: 940 }, serviceWorkers: 'block' });
    page.on('pageerror', e => erreurs.push(e.message));
    await page.exposeBinding('__terminalBanc', async ({ frame }, nom, o) => {
        assert.equal(frame.url(), local, 'Le clavier PTY reste dans la frame locale autorisée');
        frameLocal = frame;
        if (nom === 'theme') return 'graphite';
        if (nom === 'profils') return gestionnaire.profils();
        if (nom === 'lister') return gestionnaire.lister('fil');
        if (nom === 'choisir') return gestionnaire.choisir('fil',o.id);
        if (nom === 'fermerSession') return gestionnaire.fermerSession('fil',o.id);
        if (nom === 'restaurer')
            return gestionnaire.restaurer('fil');
        if (nom === 'ouvrir') {
            execution++;
            return gestionnaire.creer({ fil: 'fil', cols: o.cols, rows: o.rows, nouveau: o.nouveau, profil: o.profil });
        }
        const s = gestionnaire.restaurer('fil');
        assert.ok(s && s.id === o.id, 'Session exacte du fil');
        if (nom === 'saisir')
            return gestionnaire.saisir(o.id, o.texte);
        if (nom === 'redimensionner')
            return gestionnaire.redimensionner(o.id, o.cols, o.rows);
        if (nom === 'arreter')
            return gestionnaire.arreter(o.id);
        throw Error('Méthode privée inconnue');
    });
    await page.addInitScript(() => {
        if (location.pathname.startsWith('/__terminal/'))
            return;
        window.jacquardDesktop = { terminalLocal: { afficher(o) { let f = document.getElementById('banc-shell-natif'); if (!f) {
                    f = document.createElement('iframe');
                    f.id = 'banc-shell-natif';
                    f.title = 'Shell interactif local';
                    f.src = '/__terminal/terminal-local.html';
                    f.sandbox = 'allow-scripts allow-same-origin';
                    document.body.append(f);
                } Object.assign(f.style, { position: 'fixed', left: o.x + 'px', top: o.y + 'px', width: o.width + 'px', height: o.height + 'px', border: '0', zIndex: '95', display: 'block', background: '#300a24' }); return Promise.resolve(true); }, masquer() { const f = document.getElementById('banc-shell-natif'); if (f)
                    f.style.display = 'none'; return Promise.resolve(true); } } };
    });
    const api = {
        '/api/login/etat': { connecte: true, moi: { id: 'proprio', role: 'admin', racine: 'jacquard', nom: 'L’utilisateur' } },
        '/api/projects': [{ id: 'jacquard', name: 'Jacquard · Essai local' }],
        '/api/projects/jacquard': { project: { id: 'jacquard', name: 'Jacquard · Essai local' }, chemin: [{ id: 'jacquard', name: 'Jacquard · Essai local' }], enfants: [], fils: [], threads: [{ id: 'fil', project_id: 'jacquard', title: 'Terminal interactif' }], tasks: [], taches: [], donnees: [] },
        '/api/threads/fil': { thread: { id: 'fil', project_id: 'jacquard', title: 'Terminal interactif' }, messages: [{ id: 1, thread_id: 'fil', created_at: new Date().toISOString(), role: 'user', author: 'proprio', content: 'Ouvre un terminal à droite pour vérifier mon script.' }, { id: 2, thread_id: 'fil', created_at: new Date().toISOString(), role: 'assistant', author: 'codex', content: 'Le terminal est ouvert à droite. Tu peux saisir tes commandes dans le shell, interrompre avec Ctrl+C et replier le volet en conservant la session.' }] },
        '/api/pc': { associe: true, en_ligne: true, os: 'windows', capacites: ['analyse', 'langages', 'arret', 'partiel'] }, '/api/pc/commandes': [],
        '/api/envois': [], '/api/recents': { fils: [], compteurs: {} }, '/api/activity': [], '/api/tasks': [], '/api/demandes': [], '/api/regles': { niveaux: {}, architectures: {} }
    };
    const bridge = `const callbacks={};window.terminalPrive={};for(const k of ['ouvrir','restaurer','saisir','redimensionner','arreter','lister','choisir','fermerSession','profils','theme'])window.terminalPrive[k]=o=>window.__terminalBanc(k,o);for(const [k,v]of Object.entries({onSortie:'sortie',onFin:'fin',onContexte:'contexte',onTheme:'theme'}))window.terminalPrive[k]=cb=>{callbacks[v]=cb;return()=>delete callbacks[v]};window.__terminalRecevoir=(nom,v)=>callbacks[nom]?.(v);`;
    const instrumentation = `const Original=window.Terminal;window.__xtermInstances=[];Object.defineProperty(window,'__xtermBanc',{get:()=>window.__xtermInstances.find(t=>t.element?.parentElement?.hidden===false)});window.Terminal=class extends Original{constructor(o){super(o);window.__xtermInstances.push(this);}};`;
    await page.route('**/*', async (route) => {
        const u = new URL(route.request().url()), p = u.pathname;
        if (u.origin !== origine)
            return route.abort();
        if (route.request().headers().accept === 'text/event-stream')
            return route.fulfill({ contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
        if (p.startsWith('/api/'))
            return route.fulfill({ json: api[p] ?? {} });
        if (p === '/__terminal/bridge.js')
            return route.fulfill({ contentType: 'text/javascript', body: bridge });
        if (p === '/__terminal/instrumentation.js')
            return route.fulfill({ contentType: 'text/javascript', body: instrumentation });
        const assets = { '/node_modules/@xterm/xterm/lib/xterm.js': join(deps, '@xterm/xterm/lib/xterm.js'), '/node_modules/@xterm/xterm/css/xterm.css': join(deps, '@xterm/xterm/css/xterm.css'), '/node_modules/@xterm/addon-fit/lib/addon-fit.js': join(deps, '@xterm/addon-fit/lib/addon-fit.js') };
        if (assets[p])
            return route.fulfill({ contentType: p.endsWith('.css') ? 'text/css' : 'text/javascript', body: await readFile(assets[p]) });
        if (p.startsWith('/__terminal/')) {
            const nom = p.slice('/__terminal/'.length);
            if (!['terminal-local.html', 'terminal-local.js', 'terminal-local.css'].includes(nom))
                return route.abort();
            let body = await readFile(new URL('electron/' + nom, root));
            if (nom.endsWith('.html'))
                body = body.toString().replace('<script src="../node_modules', '<script src="bridge.js"></script><script src="../node_modules').replace('<script src="terminal-local.js">', '<script src="instrumentation.js"></script><script src="terminal-local.js">');
            return route.fulfill({ contentType: nom.endsWith('.html') ? 'text/html' : nom.endsWith('.css') ? 'text/css' : 'text/javascript', body });
        }
        const nom = p.slice(1) || 'index.html';
        if (nom.includes('..'))
            return route.abort();
        try {
            return route.fulfill({ contentType: nom.endsWith('.js') ? 'text/javascript' : nom.endsWith('.css') ? 'text/css' : 'text/html', body: await readFile(new URL('web/' + nom, root)) });
        }
        catch {
            return route.fulfill({ status: 404 });
        }
    });
    await page.goto(origine + '/#/p/jacquard/t/fil', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Terminal du fil', exact: true }).click();
    const host = page.locator('#banc-shell-natif');
    await host.waitFor();
    const frame = page.frameLocator('#banc-shell-natif');
    await frame.getByRole('button', { name: 'Nouveau terminal', exact: true }).click();
    await frame.locator('[data-shell-id]').first().waitFor();
    const premiere=gestionnaire.restaurer('fil');
    assert.equal(premiere.shell,process.platform==='win32'?'PowerShell':premiere.shell);
    if(process.platform==='win32'){await frame.locator('#shell-profils').selectOption('git-bash');await frame.getByRole('button',{name:'Nouveau terminal',exact:true}).click();await frame.locator('[data-shell-id]').nth(1).waitFor();}
    assert.equal(gestionnaire.lister('fil').length,process.platform==='win32'?2:1);
    await page.waitForTimeout(20);
    await frame.locator('.shell-surface:not([hidden]) .xterm-helper-textarea').focus();
    const snap = gestionnaire.restaurer('fil');
    assert.ok(snap?.actif);
    const shell = snap.shell;
    const commande = shell === 'PowerShell' ? `Write-Host 'JACQUARD_PTY_OK' -ForegroundColor Green` : String.raw `printf '\033[32mJACQUARD_PTY_OK\033[0m\n'`;
    await frame.locator('.shell-surface:not([hidden]) .xterm-helper-textarea').pressSequentially(commande, { delay: 8 });
    await frame.locator('.shell-surface:not([hidden]) .xterm-helper-textarea').press('Enter');
    await page.waitForTimeout(200);
    frameLocal = page.frames().find(f => f.url() === local);
    await frameLocal.waitForFunction(() => { const t = window.__xtermBanc; if (!t)
        return false; const b = t.buffer.active; return Array.from({ length: b.length }, (_, i) => b.getLine(i)?.translateToString(true) || '').some(s => s.trim() === 'JACQUARD_PTY_OK'); }, { timeout: 30000 });
    assert.ok(sorties.join('').includes('\x1b['), 'Sortie ANSI réelle du PTY');
    const couleur = await frameLocal.evaluate(() => { const b = window.__xtermBanc.buffer.active; for (let i = 0; i < b.length; i++) {
        const l = b.getLine(i);
        if (l?.translateToString(true).trim() === 'JACQUARD_PTY_OK')
            for (let j = 0; j < l.length; j++)
                if (l.getCell(j)?.getChars() === 'J')
                    return l.getCell(j).getFgColor();
    } return null; });
    assert.equal(couleur, 2, 'La cellule témoin est verte ANSI');
    const avant = gestionnaire.restaurer('fil');
    await assert.rejects(() => page.evaluate(() => window.__terminalBanc('ouvrir', { cols: 80, rows: 24 })), /frame locale autorisée/);
    await frame.locator('.shell-surface:not([hidden]) .xterm-helper-textarea').pressSequentially(shell === 'PowerShell' ? 'Start-Sleep -Seconds 30' : 'sleep 30');
    await frame.locator('.shell-surface:not([hidden]) .xterm-helper-textarea').press('Enter');
    await page.waitForTimeout(200);
    await frame.locator('.shell-surface:not([hidden]) .xterm-helper-textarea').press('Control+c');
    await frameLocal.waitForFunction(() => { const b = window.__xtermBanc.buffer.active; return /[$>]\s*$/.test(b.getLine(b.baseY + b.cursorY)?.translateToString(true) || ''); });
    await frame.locator('.shell-surface:not([hidden]) .xterm-helper-textarea').pressSequentially(shell === 'PowerShell' ? "Write-Host 'CTRL_C_OK'" : "printf 'CTRL_C_OK\\n'");
    await frame.locator('.shell-surface:not([hidden]) .xterm-helper-textarea').press('Enter');
    await frameLocal.waitForFunction(() => { const b = window.__xtermBanc.buffer.active; return Array.from({ length: b.length }, (_, i) => b.getLine(i)?.translateToString(true) || '').some(s => s.trim() === 'CTRL_C_OK'); }).catch(e => { console.log(JSON.stringify({ replay: gestionnaire.restaurer('fil')?.replay?.slice(-2500) })); throw e; });
    await page.getByRole('button', { name: 'Fermer le terminal', exact: true }).click();
    await host.waitFor({ state: 'hidden' });
    assert.equal(gestionnaire.restaurer('fil').id, avant.id);
    assert.ok(gestionnaire.restaurer('fil').actif);
    await page.getByRole('button', { name: 'Terminal du fil', exact: true }).click();
    await host.waitFor();
    assert.equal(execution, process.platform==='win32'?2:1);
    assert.equal(gestionnaire.restaurer('fil').id, avant.id);
    await page.setViewportSize({ width: 1500, height: 960 });
    await frameLocal.waitForFunction(() => window.__xtermBanc.cols > 10);
    // Entrée au clavier pendant le redimensionnement, sur le vrai PTY du fil.
    const clavier = frame.locator('.shell-surface:not([hidden]) .xterm-helper-textarea');
    for (const [i, largeur] of [1210, 1520, 1330].entries()) {
        const repere = 'TAILLE_CLAVIER_' + i;
        const lignesAvant = gestionnaire.restaurer('fil').rows;
        const ligne = shell === 'PowerShell' ? `Write-Host ('TAILLE_' + 'CLAVIER_${i}')` : `printf 'TAILLE_%s\\n' CLAVIER_${i}`;
        await clavier.pressSequentially(ligne.slice(0, 2));
        await page.setViewportSize({ width: largeur, height: 740 + 70 * i });
        await clavier.pressSequentially(ligne.slice(2));
        await clavier.press('Enter');
        await frameLocal.waitForFunction(texte => {
            const b = window.__xtermBanc.buffer.active;
            return Array.from({ length: b.length }, (_, n) => b.getLine(n)?.translateToString(true).trim()).includes(texte);
        }, repere, { timeout: 5000 });
        assert.notEqual(gestionnaire.restaurer('fil').rows, lignesAvant, 'le PTY a réellement changé de taille');
    }
    const avantTheme = gestionnaire.restaurer('fil');
    const bufferAvant = await frameLocal.evaluate(() => {
        const b = window.__xtermBanc.buffer.active;
        return Array.from({length:b.length}, (_, i) => b.getLine(i)?.translateToString(true));
    });
    await frameLocal.evaluate(() => window.__terminalRecevoir('theme', 'clair'));
    await frameLocal.waitForFunction(() => document.documentElement.dataset.theme === 'clair');
    assert.equal(await frameLocal.evaluate(() => window.__xtermBanc.options.theme.background), '#fafafa');
    assert.equal(await frameLocal.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(250, 250, 250)');
    assert.equal(gestionnaire.restaurer('fil').id, avantTheme.id);
    assert.deepEqual(await frameLocal.evaluate(() => {
        const b = window.__xtermBanc.buffer.active;
        return Array.from({length:b.length}, (_, i) => b.getLine(i)?.translateToString(true));
    }), bufferAvant);
    await frameLocal.evaluate(() => window.__terminalRecevoir('theme', 'graphite'));
    assert.equal(await frameLocal.evaluate(() => window.__xtermBanc.options.theme.background), '#17191c');
    if (process.platform === 'win32') {
        await frame.locator(`[data-shell-id="${premiere.id}"]`).click();
        await frame.getByRole('button', {name:'Nouveau terminal', exact:true}).waitFor();
        await frameLocal.waitForFunction(() => window.__xtermBanc?.element?.parentElement?.hidden === false);
        const entree = frame.locator('.shell-surface:not([hidden]) .xterm-helper-textarea');
        await entree.focus();
        await entree.pressSequentially('Clear-Host; Get-Location', {delay:12});
        await entree.press('Enter');
        await frameLocal.waitForFunction(() => {
            const b = window.__xtermBanc.buffer.active;
            return Array.from({length:b.length}, (_, i) => b.getLine(i)?.translateToString(true) || '').some(s => s.trim() === 'Path');
        });
        assert.equal(await frameLocal.evaluate(() => window.__xtermBanc.options.theme.background), '#17191c');
        assert.equal(await frame.locator('#shell-arreter').textContent(), 'Arrêter');
    }
    const capture = process.env.CAPTURE_TERMINAL;
    if(capture){ await mkdir(resolve(capture,'..'),{recursive:true}); await page.screenshot({path:capture}); }
    if(process.platform==='win32'){await frame.locator(`[data-shell-id="${avant.id}"]`).click();await frame.getByRole('button',{name:'Arrêter le shell',exact:true}).waitFor();}
    await frame.getByRole('button', { name: 'Arrêter le shell', exact: true }).click();
    await frameLocal.waitForFunction(() => document.getElementById('shell-etat').textContent === 'Terminal arrêté');
    assert.equal(gestionnaire.restaurer('fil').actif, false);
    assert.deepEqual(erreurs, []);
    if(process.platform==='win32'){await frame.locator(`[data-shell-fermer="${avant.id}"]`).click();await frame.locator('[data-shell-id]').nth(1).waitFor({state:'hidden'});assert.equal(gestionnaire.lister('fil').length,1);assert.equal(gestionnaire.restaurer('fil').id,premiere.id);assert.ok(gestionnaire.restaurer('fil').actif);}
    assert.ok(evenements > 0);
    console.log(JSON.stringify({ ok: true, shell, session: avant.id, ouvertures: execution, evenements, couleur, themes: ['graphite', 'clair'], capture }));
}
catch (e) { console.log(JSON.stringify({replay:gestionnaire.restaurer('fil')?.replay?.slice(-2000), buffer:await frameLocal?.evaluate(()=>{const b=window.__xtermBanc?.buffer.active;return b && {cursor:b.cursorY,base:b.baseY,lines:Array.from({length:b.length},(_,i)=>b.getLine(i)?.translateToString(true))};}).catch(()=>null)})); throw e; }
finally {
    await gestionnaire.fermer();
    await browser.close();
    await rm(dossier, { recursive: true, force: true });
}
