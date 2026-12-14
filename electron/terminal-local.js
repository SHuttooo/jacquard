/* Renderer packagé local : unique origine autorisée à écrire sur le PTY. */
(() => {
    'use strict';
    const api = window.terminalPrive;
    const zone = document.getElementById('shell-terminal');
    const onglets = document.getElementById('shell-onglets');
    const profils = document.getElementById('shell-profils');
    const etat = document.getElementById('shell-etat');
    const ouvrir = document.getElementById('shell-ouvrir');
    const stop = document.getElementById('shell-arreter');
    const vide = document.getElementById('shell-vide');
    if (!api || !window.Terminal) {
        etat.textContent = 'Terminal local indisponible';
        ouvrir.disabled = true;
        return;
    }
    const palettes = {
        graphite: {
            background: '#17191c', foreground: '#d7dbe0', cursor: '#d7dbe0',
            cursorAccent: '#17191c', selectionBackground: '#414c5b',
            black: '#33383f', red: '#d58c8c', green: '#98b487', yellow: '#c7b184',
            blue: '#8caed0', magenta: '#b29acb', cyan: '#89b7b9', white: '#c3c9d1',
            brightBlack: '#818a96', brightRed: '#e5aaaa', brightGreen: '#b3c9a6',
            brightYellow: '#d8c8a9', brightBlue: '#adc6e1', brightMagenta: '#c8b7dc',
            brightCyan: '#aed0d1', brightWhite: '#edf0f4'
        },
        clair: {
            background: '#fafafa', foreground: '#252a31', cursor: '#252a31',
            cursorAccent: '#fafafa', selectionBackground: '#d6e0ed',
            black: '#252a31', red: '#a4474c', green: '#526e39', yellow: '#806326',
            blue: '#315f96', magenta: '#77528d', cyan: '#326f73', white: '#65707e',
            brightBlack: '#65707e', brightRed: '#963c42', brightGreen: '#44612d',
            brightYellow: '#745817', brightBlue: '#24548a', brightMagenta: '#68417f',
            brightCyan: '#235f64', brightWhite: '#363e48'
        }
    };
    let theme = 'graphite', revisionTheme = 0;
    const vues = new Map();
    const noms = new Map();
    let liste = [], selection = null, contexte = 0, occupation = false;
    let chargement = false, attente = [], erreur = '', resizeFrame;
    const mac = /Mac/.test(navigator.platform);
    const courante = () => vues.get(selection);
    const nom = s => {
        if (noms.has(s.id)) return noms.get(s.id);
        const similaires = liste.filter(x => x.shell === s.shell);
        const numero = similaires.findIndex(x => x.id === s.id) + 1;
        return (s.shell || 'Terminal') + (numero > 1 ? ` ${numero}` : '');
    };
    const message = e => {
        erreur = e?.message || String(e || 'Erreur du terminal');
        etat.textContent = erreur;
    };
    function afficherEtat() {
        const vue = courante();
        stop.disabled = occupation || !vue?.session.actif;
        ouvrir.disabled = occupation;
        vide.hidden = !!vue;
        for (const bouton of onglets.querySelectorAll?.('button') || []) bouton.disabled = occupation;
        etat.textContent = erreur || (vue?.session.actif
            ? 'En cours · Ctrl+C pour interrompre'
            : vue ? 'Terminal arrêté' : 'Aucun terminal ouvert');
    }
    function creerVue(snapshot) {
        const surface = document.createElement('div');
        surface.className = 'shell-surface';
        surface.hidden = true;
        zone.append(surface);
        const term = new Terminal({
            cursorBlink: true, cursorStyle: 'block', fontSize: 15,
            fontFamily: 'ui-monospace, Consolas, "Liberation Mono", monospace',
            lineHeight: 1.15, scrollback: 10000, allowProposedApi: false,
            theme: palettes[theme]
        });
        const fit = window.FitAddon?.FitAddon ? new FitAddon.FitAddon() : null;
        if (fit) term.loadAddon(fit);
        term.open(surface);
        const vue = { term, fit, surface, session: snapshot, sequence: 0 };
        vues.set(snapshot.id, vue);
        term.onData(texte => {
            if (vue.session.actif) {
                Promise.resolve(api.saisir({ id: vue.session.id, texte })).catch(message);
            }
        });
        term.attachCustomKeyEventHandler(e => {
            if (e.type !== 'keydown') return true;
            if ((mac && e.metaKey && e.code === 'KeyC' && term.hasSelection())
                || (e.ctrlKey && e.shiftKey && e.code === 'KeyC')) {
                copier(vue);
                return false;
            }
            if (e.ctrlKey && e.shiftKey && e.code === 'KeyV') {
                coller(vue);
                return false;
            }
            return true; // Cmd+V et Ctrl+V : collage natif xterm ; Ctrl+C : SIGINT.
        });
        surface.addEventListener('contextmenu', e => {
            e.preventDefault();
            if (term.hasSelection()) copier(vue); else coller(vue);
        });
        return vue;
    }
    function recevoir(type, ev) {
        if (chargement) {
            attente.push({ type, ev });
            return;
        }
        const vue = vues.get(ev.id);
        if (!vue) return; // Une sélection future récupère son replay complet.
        if (type === 'sortie') {
            if (!Number.isInteger(ev.sequence) || ev.sequence <= vue.sequence) return;
            vue.sequence = ev.sequence;
            vue.term.write(ev.texte || '');
        } else if (vue.session.actif) {
            vue.session.actif = false;
            vue.term.write(`\r\n\x1b[90m[Processus terminé${ev.code == null ? '' : ` · code ${ev.code}`}]\x1b[0m\r\n`);
            afficherEtat();
        }
    }
    function adopter(snapshot, version) {
        if (version !== contexte) return;
        selection = snapshot?.id || null;
        if (snapshot) {
            let vue = vues.get(snapshot.id);
            if (!vue) vue = creerVue(snapshot);
            if (snapshot.sequence > vue.sequence || !vue.initialisee) {
                vue.term.reset();
                if (snapshot.replay) vue.term.write(snapshot.replay);
                vue.sequence = snapshot.sequence || 0;
                vue.initialisee = true;
            }
            vue.session = snapshot;
        }
        chargement = false;
        const evenements = attente;
        attente = [];
        for (const { type, ev } of evenements) recevoir(type, ev);
        for (const [id, vue] of vues) vue.surface.hidden = id !== selection;
        afficherEtat();
        ajuster();
    }
    async function actualiserOnglets() {
        const version = contexte;
        const nouvelles = await api.lister();
        if (version !== contexte) return;
        liste = nouvelles;
        onglets.replaceChildren();
        for (const s of liste) {
            const item = document.createElement('div');
            item.className = 'shell-onglet' + (s.id === selection ? ' on' : '');
            const bouton = document.createElement('button');
            bouton.type = 'button';
            bouton.dataset.shellId = s.id;
            bouton.setAttribute('role', 'tab');
            bouton.setAttribute('aria-selected', String(s.id === selection));
            bouton.textContent = nom(s);
            bouton.title = `${nom(s)} · double-clic pour renommer`;
            bouton.onclick = () => {
                if (selection === s.id) courante()?.term.focus();
                else operation(() => api.choisir({ id: s.id }));
            };
            bouton.ondblclick = () => renommer(item, bouton, s);
            const fermer = document.createElement('button');
            fermer.type = 'button';
            fermer.dataset.shellFermer = s.id;
            fermer.textContent = '×';
            fermer.setAttribute('aria-label', `Fermer le terminal ${nom(s)}`);
            fermer.onclick = () => operation(async () => {
                const suivant = await api.fermerSession({ id: s.id });
                vues.get(s.id)?.term.dispose();
                vues.get(s.id)?.surface.remove();
                vues.delete(s.id);
                return suivant;
            });
            item.append(bouton, fermer);
            onglets.append(item);
        }
    }
    function renommer(item, bouton, s) {
        const input = document.createElement('input');
        input.className = 'shell-nom';
        input.setAttribute('aria-label', 'Nom du terminal');
        input.value = nom(s);
        bouton.replaceWith(input);
        let fini = false;
        const terminer = enregistrer => {
            if (fini) return;
            fini = true;
            if (enregistrer && input.value.trim()) noms.set(s.id, input.value.trim().slice(0, 60));
            actualiserOnglets().catch(message);
        };
        input.onblur = () => terminer(true);
        input.onkeydown = e => {
            if (e.key === 'Enter') terminer(true);
            if (e.key === 'Escape') terminer(false);
        };
        input.focus(); input.select();
    }
    async function operation(action) {
        if (occupation) return;
        erreur = ''; occupation = true; chargement = true; attente = [];
        afficherEtat();
        const version = contexte;
        try {
            const snapshot = await action();
            if (version !== contexte) return;
            adopter(snapshot, version);
            await actualiserOnglets();
            courante()?.term.focus();
        } catch (e) {
            if (version === contexte) {
                chargement = false;
                const evenements = attente; attente = [];
                for (const { type, ev } of evenements) recevoir(type, ev);
                message(e);
            }
        } finally {
            if (version === contexte) {
                occupation = false;
                afficherEtat();
            }
        }
    }
    function ajuster() {
        cancelAnimationFrame(resizeFrame);
        resizeFrame = requestAnimationFrame(() => {
            const vue = courante();
            if (!vue) return;
            try {
                vue.fit?.fit();
                if (vue.session.actif) {
                    Promise.resolve(api.redimensionner({
                        id: vue.session.id, cols: vue.term.cols, rows: vue.term.rows
                    })).catch(message);
                }
            } catch (e) { message(e); }
        });
    }
    async function copier(vue = courante()) {
        try {
            const texte = vue?.term.getSelection();
            if (texte) await navigator.clipboard.writeText(texte);
        } catch (e) { message(e); }
    }
    async function coller(vue = courante()) {
        try {
            if (vue?.session.actif) vue.term.paste(await navigator.clipboard.readText());
        } catch (e) { message(e); }
    }
    function appliquerTheme(valeur) {
        theme = valeur === 'clair' ? 'clair' : 'graphite';
        document.documentElement.dataset.theme = theme;
        for (const vue of vues.values()) vue.term.options.theme = palettes[theme];
    }
    api.onTheme?.(valeur => {
        revisionTheme++;
        appliquerTheme(valeur);
    });
    const revisionInitiale = revisionTheme;
    Promise.resolve(api.theme?.()).then(valeur => {
        if (revisionTheme === revisionInitiale) appliquerTheme(valeur);
    }).catch(message);
    async function restaurer() {
        contexte++; occupation = false;
        for (const vue of vues.values()) { vue.term.dispose(); vue.surface.remove(); }
        vues.clear(); selection = null;
        await operation(() => api.restaurer());
    }
    api.onContexte?.(restaurer);
    api.onSortie(ev => recevoir('sortie', ev));
    api.onFin(ev => recevoir('fin', ev));
    ouvrir.onclick = () => {
        const vue = courante();
        return operation(() => api.ouvrir({
            nouveau: true, profil: profils.value || undefined,
            cols: vue?.term.cols || 100, rows: vue?.term.rows || 30
        }));
    };
    stop.onclick = () => {
        const vue = courante();
        if (!vue?.session.actif) return;
        return operation(() => api.arreter({ id: vue.session.id }));
    };
    document.getElementById('shell-copier').onclick = () => copier();
    new ResizeObserver(ajuster).observe(zone);
    addEventListener('resize', ajuster);
    api.profils().then(listeProfils => {
        for (const p of listeProfils) {
            const option = document.createElement('option');
            option.value = p.id; option.textContent = p.nom;
            profils.append(option);
        }
    }).catch(message);
    // Restaurer ne crée jamais de shell. Seul le clic local + ouvre un PTY.
    restaurer();
})();
