// Liste filtrée des commandes « / » au-dessus de la saisie (comme Claude Code).
// Haut/Bas pour choisir, Tab ou Entrée pour compléter, Échap pour fermer. Rien n'est envoyé par la liste.
export const COMMANDES = [
  { nom: 'oublie', aide: 'Oublier un souvenir de la mémoire', arg: '<texte>' },
  { nom: 'compact', aide: 'Résumer le contexte du fil', arg: '[consigne]' },
  { nom: 'rewind', aide: 'Revenir en arrière de n messages', arg: '[n]' },
  { nom: 'passation', aide: 'Écrire une fiche de passation' },
  { nom: 'budget', aide: 'Voir ou régler le budget du fil', arg: '[+X]' },
  { nom: 'objectif', aide: 'Suivre un objectif (plan en préparation)', arg: '<objectif>' },
  { nom: 'side', aide: 'Question à côté, en lecture seule', arg: '<question>' },
  { nom: 'handoff', aide: 'Nouveau fil propre avec brouillon de reprise', arg: '[objectif]' },
];

// Commandes dont le mot (sans « / ») commence par la saisie ; null si la saisie n'est pas « /mot » seul.
export function filtrerCommandes(valeur, liste = COMMANDES) {
  const m = /^\/([a-zé]*)$/i.exec(valeur || '');
  if (!m) return null;
  const q = m[1].toLowerCase();
  const r = liste.filter(c => c.nom.startsWith(q));
  return r.length ? r : null;
}

export function brancherCommandes(input, { grow } = {}) {
  if (!input || input._cmdSlash) return;
  input._cmdSlash = true;
  if (!document.getElementById('cmd-slash-css')) {
    const st = document.createElement('style'); st.id = 'cmd-slash-css';
    st.textContent = '#cmd-slash{position:absolute;left:0;right:0;bottom:100%;margin-bottom:6px;max-height:240px;overflow:auto;background:var(--panel,#1e1e22);border:1px solid var(--border,#444);border-radius:10px;box-shadow:0 6px 24px #0006;z-index:50;padding:4px}'
      + '#cmd-slash [role=option]{display:flex;gap:10px;align-items:baseline;padding:8px 10px;border-radius:7px;cursor:pointer;min-height:36px}'
      + '#cmd-slash [aria-selected=true]{background:var(--accent-bg,#3b82f633)}#cmd-slash b{font-family:monospace}#cmd-slash small{opacity:.7}';
    document.head.appendChild(st);
  }
  const hote = input.closest('#composer') || input.parentElement;
  if (getComputedStyle(hote).position === 'static') hote.style.position = 'relative';
  const boite = document.createElement('div');
  boite.id = 'cmd-slash'; boite.setAttribute('role', 'listbox'); boite.hidden = true;
  hote.appendChild(boite);
  let items = [], sel = 0;
  const fermer = () => { boite.hidden = true; items = []; };
  const dessiner = () => {
    boite.innerHTML = '';
    items.forEach((c, i) => {
      const o = document.createElement('div');
      o.setAttribute('role', 'option'); o.setAttribute('aria-selected', String(i === sel));
      const b = document.createElement('b'); b.textContent = '/' + c.nom;
      const s = document.createElement('small'); s.textContent = (c.arg ? c.arg + ' · ' : '') + c.aide;
      o.append(b, s);
      o.onmousedown = e => { e.preventDefault(); choisir(i); };
      boite.appendChild(o);
    });
    boite.hidden = !items.length;
  };
  const choisir = i => {
    const c = items[i]; if (!c) return;
    input.value = '/' + c.nom + (c.arg ? ' ' : ''); fermer(); input.focus();
    if (grow) grow();
  };
  const maj = () => { items = filtrerCommandes(input.value) || []; sel = 0; dessiner(); };
  input.addEventListener('input', maj);
  input.addEventListener('blur', () => setTimeout(fermer, 120));
  input.addEventListener('keydown', e => {
    if (boite.hidden || !items.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = (sel + 1) % items.length; dessiner(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = (sel - 1 + items.length) % items.length; dessiner(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fermer(); }
    else if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.isComposing && input.value !== '/' + items[sel].nom)) {
      e.preventDefault(); e.stopImmediatePropagation(); choisir(sel);
    }
  }, true);
}
