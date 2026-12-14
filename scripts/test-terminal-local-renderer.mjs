import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Le premier chunk peut arriver avant la réponse IPC ouvrir/restaurer.
class Element {
    constructor() { this.children = []; this.dataset = {}; this.value = ''; }
    append(...items) { this.children.push(...items); }
    setAttribute() {}
    addEventListener() {}
    replaceChildren(...items) { this.children = items; }
    remove() {}
    focus() {}
}
const elements = new Map();
const element = id => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
};
const terminaux = [];
class Terminal {
    constructor(options) { this.options = options; this.cols = 80; this.rows = 24; this.sorties = ''; terminaux.push(this); }
    open() {}
    loadAddon() {}
    onData(fn) { this.saisir = fn; }
    attachCustomKeyEventHandler() {}
    reset() { this.sorties = ''; }
    write(texte) { this.sorties += texte; }
    focus() {}
    dispose() {}
}
const callbacks = {};
let terminerOuverture, preparerSnapshot, courant = null;
const sessions = new Map();
const api = {
    theme: async () => 'graphite',
    onTheme: fn => { callbacks.theme = fn; },
    profils: async () => [{ id: 'shell', nom: 'Shell de test' }],
    lister: async () => [...sessions.values()],
    restaurer: async () => courant,
    ouvrir: () => new Promise(resolve => {
        terminerOuverture = snapshot => {
            courant = snapshot; sessions.set(snapshot.id, snapshot); resolve(snapshot);
        };
    }),
    redimensionner: async () => true,
    saisir: async () => true,
    onContexte: fn => { callbacks.contexte = fn; },
    onSortie: fn => { callbacks.sortie = fn; },
    onFin: fn => { callbacks.fin = fn; }
};
const contexte = {
    window: { terminalPrive: api, Terminal }, Terminal,
    document: { documentElement: { dataset: {} }, getElementById: element, createElement: () => new Element() },
    navigator: { platform: 'Win32' },
    ResizeObserver: class { observe() {} },
    addEventListener() {},
    requestAnimationFrame: fn => { queueMicrotask(fn); return 1; },
    cancelAnimationFrame() {}
};
vm.runInNewContext(readFileSync(new URL('../electron/terminal-local.js', import.meta.url), 'utf8'), contexte);
const vider = () => new Promise(resolve => setImmediate(resolve));
await vider();
assert.equal(terminaux.length, 0, 'restaurer sans session ne crée pas de PTY');

// La réponse contient déjà le premier prompt : le chunk concurrent est éliminé.
const ouverture1 = element('shell-ouvrir').onclick();
callbacks.sortie({ id: 'un', sequence: 1, texte: 'PROMPT_1> ' });
terminerOuverture({ id: 'un', shell: 'Shell', actif: true, sequence: 1, replay: 'PROMPT_1> ' });
await ouverture1;
assert.equal(terminaux[0].sorties, 'PROMPT_1> ');
assert.equal(terminaux[0].options.theme.background, '#17191c');
callbacks.theme('clair');
assert.equal(terminaux[0].options.theme.background, '#fafafa');
assert.equal(terminaux[0].sorties, 'PROMPT_1> ', 'changer de thème garde le buffer');
assert.equal(contexte.document.documentElement.dataset.theme, 'clair');
callbacks.theme('graphite');

// Le snapshot précède le premier prompt : le chunk concurrent est conservé.
const ouverture2 = element('shell-ouvrir').onclick();
callbacks.sortie({ id: 'deux', sequence: 1, texte: 'PROMPT_2> ' });
terminerOuverture({ id: 'deux', shell: 'Shell', actif: true, sequence: 0, replay: '' });
await ouverture2;
assert.equal(terminaux[1].sorties, 'PROMPT_2> ');
callbacks.sortie({ id: 'deux', sequence: 1, texte: 'PROMPT_2> ' });
assert.equal(terminaux[1].sorties, 'PROMPT_2> ', 'un doublon de séquence est ignoré');
callbacks.sortie({ id: 'un', sequence: 2, texte: 'ARRIERE_PLAN' });
assert.equal(terminaux[0].sorties, 'PROMPT_1> ARRIERE_PLAN');
callbacks.sortie({ id: 'hors-fil', sequence: 1, texte: 'INTERDIT' });
assert.equal(terminaux.length, 2);

// Même règle lors d'une restauration de contexte.
api.restaurer = () => new Promise(resolve => { preparerSnapshot = resolve; });
const restauration = callbacks.contexte();
callbacks.sortie({ id: 'un', sequence: 3, texte: 'NOUVEAU' });
preparerSnapshot({ id: 'un', shell: 'Shell', actif: true, sequence: 3, replay: 'PROMPT_1> ARRIERE_PLANNOUVEAU' });
await restauration;
assert.equal(terminaux.at(-1).sorties, 'PROMPT_1> ARRIERE_PLANNOUVEAU');
console.log('Renderer : ouverture sans création automatique, prompt concurrent inclus/exclu du snapshot sans perte ni doublon, sortie arrière-plan, séquence dupliquée, restauration et session étrangère : OK.');
