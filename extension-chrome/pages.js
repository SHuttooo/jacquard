// Fonctions exécutées DANS la page (chrome.scripting.executeScript, monde isolé de l'extension) : elles doivent se suffire
// à elles-mêmes (aucune variable extérieure). Le site ne les voit pas et ne peut pas les appeler.

/** Numérote les éléments utilisables (data-jacquard-n) et rend titre, adresse, texte visible et liste des éléments. */
export function numeroter() {
  const out = []; let n = 0;
  const vis = e => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none' && r.bottom > 0 && r.top < innerHeight * 3; };
  for (const e of document.querySelectorAll('[data-jacquard-n]')) e.removeAttribute('data-jacquard-n');
  for (const e of document.querySelectorAll('a[href],button,input:not([type=hidden]),textarea,select,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[contenteditable=true],[contenteditable=""]')) {
    if (!vis(e)) continue; n++; e.setAttribute('data-jacquard-n', String(n));
    const val = e.type !== 'password' && typeof e.value === 'string' ? e.value : '';
    const t = (e.innerText || val || e.getAttribute('aria-label') || e.placeholder || e.title || e.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    out.push(n + '. ' + e.tagName.toLowerCase() + (e.type ? '[' + e.type + ']' : '') + ' ' + t);
    if (n >= 200) break;
  }
  const texte = document.body ? document.body.innerText.replace(/\n{3,}/g, '\n\n').slice(0, 9000) : '';
  return { titre: document.title, url: location.href, texte, elements: out };
}

/** Ce qu'est VRAIMENT l'élément n° n (le serveur décide d'après ceci : secret, paiement, envoi). */
export function infosElement(n) {
  const e = document.querySelector('[data-jacquard-n="' + Number(n) + '"]');
  if (!e) return null;
  const f = e.closest('form');
  const type = (e.type || '').toLowerCase();
  return {
    url: location.href, tag: e.tagName.toLowerCase(), type, auto: (e.autocomplete || '').toLowerCase(), nom: ((e.name || '') + ' ' + (e.id || '')).toLowerCase(),
    texte: (e.innerText || (type !== 'password' && typeof e.value === 'string' ? e.value : '') || e.getAttribute('aria-label') || e.title || '').trim().replace(/\s+/g, ' ').slice(0, 120),
    soumet: type === 'submit' || (e.tagName === 'BUTTON' && !!f && (!e.getAttribute('type') || type === 'submit')) || (e.tagName === 'INPUT' && type === 'image'),
    formulaire: !!f,
  };
}

/** Fait le geste sur l'élément n° n, s'il est toujours celui attendu (même page, même texte). */
export function agirElement(g) {
  const e = document.querySelector('[data-jacquard-n="' + Number(g.n) + '"]');
  if (!e) return { erreur: 'élément introuvable : appelle navigateur_voir pour renuméroter la page' };
  if (g.attendu) {
    const texte = (e.innerText || (e.type !== 'password' && typeof e.value === 'string' ? e.value : '') || e.getAttribute('aria-label') || e.title || '').trim().replace(/\s+/g, ' ').slice(0, 120);
    if (g.attendu.url && g.attendu.url !== location.href) return { erreur: 'la page a changé : appelle navigateur_voir' };
    if (typeof g.attendu.texte === 'string' && g.attendu.texte !== texte) return { erreur: 'l’élément a changé : appelle navigateur_voir' };
  }
  e.scrollIntoView({ block: 'center' });
  const souris = () => {
    const r = e.getBoundingClientRect(); const o = { bubbles: true, cancelable: true, composed: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
    for (const t of ['pointerover', 'mouseover', 'pointerdown', 'mousedown']) e.dispatchEvent(new (t.startsWith('pointer') ? PointerEvent : MouseEvent)(t, o));
    try { e.focus({ preventScroll: true }); } catch {}
    for (const t of ['pointerup', 'mouseup']) e.dispatchEvent(new (t.startsWith('pointer') ? PointerEvent : MouseEvent)(t, o));
    e.click();
  };
  if (g.action === 'cliquer') souris();
  else if (g.action === 'taper') {
    const t = String(g.texte ?? '');
    try { e.focus(); } catch {}
    if (e.isContentEditable) { document.execCommand('selectAll', false); document.execCommand('insertText', false, t); }
    else if ('value' in e) {
      try { e.select?.(); } catch {}
      const ok = document.execCommand('insertText', false, t);
      if (!ok || e.value !== t) {
        const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : e.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(e, t);
        e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
      }
    } else return { erreur: 'cet élément ne se tape pas (ni champ ni zone de texte)' };
  } else if (g.action === 'touche') {
    const k = String(g.touche || '');
    const cible = document.activeElement && document.activeElement !== document.body ? document.activeElement : e;
    const o = { key: k, code: k, bubbles: true, cancelable: true };
    const pas = cible.dispatchEvent(new KeyboardEvent('keydown', o));
    if (k === 'Enter' && pas) { const f = cible.closest?.('form'); if (f) { if (f.requestSubmit) f.requestSubmit(); else f.submit(); } }
    cible.dispatchEvent(new KeyboardEvent('keyup', o));
  } else return { erreur: 'action inconnue' };
  return { ok: true };
}
