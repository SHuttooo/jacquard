// Le contenu distant peut afficher le terminal local ; seul son renderer packagé écrit au PTY.
let X, panneau, courant = null, ouvert = false, generation = 0, erreur = '', charge = false, pc = null;
let onglet = 'commandes', selectionId = null, resize, raf, dernierBounds = '';
let placement = 0;
const commandes = new Map(), versions = new Map(), arrets = new Set();
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const actifs = new Set(['pret', 'en_cours']);
const identite = r => `${r.thread_id}\0${r.id}`;
const shellDisponible = () => !!(X?.bureau() && window.jacquardDesktop?.terminalLocal?.afficher);
const pont = () => window.jacquardDesktop?.terminalLocal;
export function liensLocaux(sortie) {
    const liens = new Set();
    for (const texte of String(sortie || '').match(/https?:\/\/[^\s<>"']+/g) || []) {
        try {
            const u = new URL(texte.replace(/[),.;]+$/, ''));
            if (['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) && u.port && !u.username && !u.password)
                liens.add(u.href);
        }
        catch { }
    }
    return [...liens];
}
export function statutTerminal(r) {
    return ({ analyse: 'À vérifier', analyse_en_cours: 'Vérification en cours', a_confirmer: 'À confirmer', pret: 'En attente du PC', en_cours: r.arret ? 'Arrêt en cours…' : 'En cours sur le PC', refuse: 'Refusée', expire: 'Expirée', annule: 'Annulée' })[r.statut]
        || (r.statut === 'fini' ? (r.code === 0 ? 'Terminée' : r.code == null ? 'Arrêtée' : `Erreur (code ${r.code})`) : String(r.statut || 'Inconnu'));
}
function ranger(r, evenement = false) {
    if (!r?.thread_id || r.id == null || r.thread_id !== X?.threadId())
        return;
    commandes.set(identite(r), { ...r });
    if (evenement)
        versions.set(r.thread_id, (versions.get(r.thread_id) || 0) + 1);
}
export function installerTerminalFil(ctx) {
    if (X)
        return;
    X = ctx;
    document.addEventListener('jacquard-ouvrir-terminal', e => ouvrirTerminalFil(e.detail));
    document.addEventListener('jacquard-commande-terminal', e => { const r = e.detail?.commande; ranger(r, true); if (r?.thread_id === courant && ouvert)
        rendreCommande(); });
    document.addEventListener('click', e => {
        if (e.target.closest?.('[data-terminal-ouvrir]'))
            ouvrirTerminalFil();
        if (e.target.closest?.('[data-act="toggle-right"], #nav-direct-btn') && ouvert)
            fermerTerminalFil();
    }, true);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && ouvert && !e.defaultPrevented && !document.querySelector('#cmd-modal')) {
        e.preventDefault();
        fermerTerminalFil();
    } });
    document.addEventListener('visibilitychange', () => { if (document.hidden)
        masquerShell();
    else if (ouvert) {
        recharger();
        placerShell();
    } });
    new MutationObserver(placerShell).observe(document.documentElement, {
        attributes: true, attributeFilter: ['data-ton', 'data-terminal-palette']
    });
    const replacer = () => { dernierBounds = ''; placerShell(); };
    addEventListener('resize', replacer);
    function suivreResolution() {
        window.matchMedia?.(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', () => {
            suivreResolution();
            replacer();
        }, { once: true });
    }
    suivreResolution();
    new MutationObserver(changements => { if (ouvert && onglet === 'shell' && changements.some(c => !c.target.closest?.('.terminal-shell')))
        placerShell(); }).observe(document.body, { childList: true, subtree: true });
    addEventListener('scroll', () => placerShell(), true);
    new MutationObserver(() => { if (ouvert && (document.body.classList.contains('sf-on') || document.body.classList.contains('bro-ouvert') || document.body.classList.contains('ap-on')))
        fermerTerminalFil(); }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    setInterval(() => { if (ouvert && !document.hidden)
        recharger(); }, 4000);
    synchroniserTerminalFil();
}
export function synchroniserTerminalFil() {
    if (!X)
        return;
    const tid = X.threadId() || null, b = document.querySelector('[data-terminal-ouvrir]');
    if (b) {
        b.hidden = !tid;
        b.setAttribute('aria-expanded', String(ouvert && !!tid));
    }
    if (tid === courant)
        return;
    masquerShell();
    courant = tid;
    commandes.clear();
    versions.clear();
    selectionId = null;
    generation++;
    charge = false;
    erreur = '';
    if (!tid) {
        fermerTerminalFil();
        return;
    }
    if (ouvert) {
        monter();
        recharger();
    }
}
export function ouvrirTerminalFil({ commande, id } = {}) {
    if (!X)
        return;
    synchroniserTerminalFil();
    if (!courant || (commande && commande.thread_id !== courant))
        return;
    if (commande)
        ranger(commande, true);
    if (document.body.classList.contains('nav-on'))
        document.querySelector('#nav-pane .np-cacher')?.click();
    X.fermerAutres?.();
    ouvert = true;
    onglet = !commande && id == null && shellDisponible() ? 'shell' : 'commandes';
    selectionId = commande?.id ?? id ?? selectionId;
    document.body.classList.add('terminal-on');
    monter();
    synchroniserTerminalFil();
    recharger();
}
function masquerShell() {
    placement++;
    dernierBounds = '';
    cancelAnimationFrame(raf);
    Promise.resolve(pont()?.masquer()).catch(() => {});
}
export function fermerTerminalFil() {
    ouvert = false;
    masquerShell();
    resize?.disconnect();
    document.body.classList.remove('terminal-on');
    panneau?.remove();
    panneau = null;
    document.querySelector('[data-terminal-ouvrir]')?.setAttribute('aria-expanded', 'false');
}
function placerShell() {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(async () => {
        const zone = panneau?.querySelector('.terminal-shell');
        if (document.querySelector('#cmd-modal, #modal:not([hidden])')) {
            masquerShell();
            return;
        }
        if (!ouvert || onglet !== 'shell' || !zone || document.hidden || !shellDisponible())
            return;
        const r = zone.getBoundingClientRect();
        const {terminalPalette, ton} = document.documentElement.dataset;
        const theme = terminalPalette === 'clair' || (terminalPalette !== 'graphite' && ton === 'clair') ? 'clair' : 'graphite';
        const bounds = { theme, fil: courant, x: r.x, y: r.y, width: r.width, height: r.height };
        const cle = JSON.stringify(bounds);
        if (cle === dernierBounds)
            return;
        const demande = ++placement;
        dernierBounds = '';
        let resultat;
        try { resultat = await pont().afficher(bounds); } catch {}
        if (demande !== placement || !zone.isConnected) return;
        if (resultat?.ok) {
            dernierBounds = cle;
            zone.textContent = '';
        } else if (resultat?.raison === 'trop-petit') {
            zone.textContent = 'Agrandis le panneau pour afficher le terminal';
        } else {
            masquerShell();
            zone.textContent = 'Terminal local indisponible — ';
            const bouton = document.createElement('button');
            bouton.type = 'button';
            bouton.textContent = 'Réessayer';
            bouton.onclick = placerShell;
            zone.append(bouton);
        }
    });
}
function monter() {
    masquerShell();
    resize?.disconnect();
    panneau?.remove();
    panneau = document.createElement('section');
    panneau.id = 'terminal-fil';
    panneau.setAttribute('aria-label', 'Terminal du fil');
    panneau.innerHTML = `<header class="terminal-h">
        <b>Terminal</b>
        <nav class="terminal-onglets" aria-label="Vue du terminal">${shellDisponible() ? '<button type="button" data-terminal-onglet="shell">Shell</button>' : ''}<button type="button" data-terminal-onglet="commandes">Commandes</button></nav>
        <span class="grow"></span><button type="button" class="icon-btn" data-terminal-fermer aria-label="Fermer le terminal" title="Fermer sans arrêter la session">×</button>
    </header>
    <div class="terminal-shell" hidden aria-label="Shell interactif local">Ouverture du shell local…</div>
    <div class="terminal-commandes">
        <div class="terminal-outils">
            <select aria-label="Commande du fil" data-terminal-selection></select>
            <button type="button" class="terminal-relancer" data-terminal-relancer title="Relancer après vérification et confirmation">↻</button>
            <button type="button" class="terminal-stop" data-terminal-stop aria-label="Arrêter la commande" title="Arrêter la commande">Arrêter</button>
            <button type="button" class="terminal-actualiser" data-terminal-refresh aria-label="Actualiser les commandes" title="Actualiser">⟳</button>
        </div>
        <div class="terminal-etat" role="status"></div>
        <pre class="terminal-console" tabindex="0" aria-label="Sortie de la commande"><span class="terminal-invite"></span><span class="terminal-sortie"></span></pre>
        <div class="terminal-liens"></div>
    </div>`;
    document.getElementById('app').append(panneau);
    panneau.querySelector('[data-terminal-fermer]').onclick = fermerTerminalFil;
    panneau.querySelector('[data-terminal-refresh]').onclick = () => recharger();
    panneau.querySelector('[data-terminal-selection]').onchange = e => { selectionId = e.target.value; rendreCommande(); };
    panneau.querySelector('[data-terminal-relancer]').onclick = () => { const r = selection(); if (r && pcPret())
        document.dispatchEvent(new CustomEvent('jacquard-proposer-commande', { detail: { commande: r.commande, langage: r.langage, thread_id: r.thread_id } })); };
    panneau.querySelector('[data-terminal-stop]').onclick = arreter;
    for (const b of panneau.querySelectorAll('[data-terminal-onglet]'))
        b.onclick = () => { onglet = b.dataset.terminalOnglet; appliquerOnglet(); };
    resize = new ResizeObserver(() => placerShell());
    resize.observe(panneau);
    resize.observe(panneau.querySelector('.terminal-shell'));
    appliquerOnglet();
    rendreCommande();
}
function appliquerOnglet() {
    if (!panneau)
        return;
    if (onglet === 'shell' && !shellDisponible())
        onglet = 'commandes';
    for (const b of panneau.querySelectorAll('[data-terminal-onglet]')) {
        const on = b.dataset.terminalOnglet === onglet;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
    }
    panneau.querySelector('.terminal-shell').hidden = onglet !== 'shell';
    panneau.querySelector('.terminal-commandes').hidden = onglet !== 'commandes';
    if (onglet === 'shell')
        placerShell();
    else {
        masquerShell();
        recharger();
    }
}
const selection = () => [...commandes.values()].find(r => r.thread_id === courant && String(r.id) === String(selectionId));
const pcPret = () => !!(pc?.associe && pc.en_ligne && ['analyse', 'langages', 'arret', 'partiel'].every(c => pc.capacites?.includes(c)));
async function arreter() {
    const r = selection();
    if (!r || r.thread_id !== X.threadId() || !actifs.has(r.statut) || r.arret || arrets.has(identite(r)))
        return;
    arrets.add(identite(r));
    rendreCommande();
    try {
        const retour = await X.api(`/api/pc/commande/${encodeURIComponent(r.id)}/arreter`, { method: 'POST', body: {} });
        document.dispatchEvent(new CustomEvent('jacquard-commande-terminal', { detail: { commande: retour } }));
    }
    catch (e) {
        X.toast(e.message, 'bad');
    }
    finally {
        arrets.delete(identite(r));
        rendreCommande();
    }
}
async function recharger() {
    if (!courant || !ouvert || onglet !== 'commandes' || charge)
        return;
    const tid = courant, g = generation, version = versions.get(tid) || 0;
    charge = true;
    try {
        const [liste, etatPC] = await Promise.all([X.api(`/api/pc/commandes?thread_id=${encodeURIComponent(tid)}`), X.api('/api/pc')]);
        if (g !== generation || tid !== courant)
            return;
        pc = etatPC;
        if ((versions.get(tid) || 0) === version)
            for (const r of liste)
                if (r.thread_id === tid)
                    ranger(r);
        erreur = '';
    }
    catch (e) {
        if (g === generation)
            erreur = e.message || 'Chargement impossible';
    }
    finally {
        if (g === generation) {
            charge = false;
            rendreCommande();
        }
    }
}
function rendreCommande() {
    if (!panneau || !ouvert)
        return;
    const liste = [...commandes.values()].filter(r => r.thread_id === courant).sort((a, b) => Number(b.id) - Number(a.id));
    if (!liste.some(r => String(r.id) === String(selectionId)))
        selectionId = liste[0]?.id ?? null;
    const select = panneau.querySelector('select'), html = liste.map(r => `<option value="${esc(r.id)}">#${esc(r.id)} · ${esc(String(r.commande).replace(/\s+/g, ' ').slice(0, 100))}</option>`).join('');
    if (select.innerHTML !== html)
        select.innerHTML = html;
    select.value = String(selectionId ?? '');
    select.disabled = !liste.length;
    const r = selection(), stop = panneau.querySelector('[data-terminal-stop]');
    stop.disabled = !r || !actifs.has(r.statut) || r.arret || arrets.has(identite(r));
    stop.setAttribute('aria-label', `Arrêter la commande ${r?.id ?? ''}`);
    panneau.querySelector('[data-terminal-relancer]').disabled = !r || !pcPret();
    panneau.querySelector('.terminal-etat').textContent = erreur || (r ? statutTerminal(r) : charge ? 'Chargement…' : 'Aucune commande. Utilise Exécuter sous une proposition du chat.');
    const pre = panneau.querySelector('.terminal-console'), invite = panneau.querySelector('.terminal-invite'), sortie = panneau.querySelector('.terminal-sortie');
    const texte = r?.sortie || '';
    const inviteShell = {powershell: 'PS>', cmd: '>', bash: '$'};
    const prompt = r ? `${inviteShell[r.langage] || '>'} ${r.commande}\r\n` : '';
    const s = window.getSelection();
    if (s && !s.isCollapsed && (pre.contains(s.anchorNode) || pre.contains(s.focusNode)))
        return;
    if (sortie.textContent !== texte || invite.textContent !== prompt) {
        const bas = pre.scrollHeight - pre.clientHeight - pre.scrollTop < 24, top = pre.scrollTop;
        invite.textContent = prompt;
        sortie.textContent = texte;
        pre.scrollTop = bas ? pre.scrollHeight : top;
    }
    panneau.querySelector('.terminal-liens').innerHTML = X.bureau() ? liensLocaux(texte).map(u => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u)}</a>`).join('') : '';
}
