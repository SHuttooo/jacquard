// « Coller » du menu contextuel (30/11, capture de l’utilisateur : « Le navigateur refuse de coller depuis un menu »).
// Cause : le menu lisait navigator.clipboard.readText(), refusé dans l'appli de bureau (Electron n'accordait que « media »)
// et sur http (pas de navigator.clipboard) ; document.execCommand('paste') est refusé aussi. Et même quand la lecture
// marchait, seul le texte passait : les images et fichiers n'arrivaient pas.
// Maintenant : un seul chemin, celui de Ctrl+V.
//  1. Appli de bureau : webContents.paste() (preload : jacquardDesktop.coller) lance un vrai collage dans la page.
//  2. Navigateur : lecture du presse-papiers (texte, images), puis évènement « paste » fabriqué avec ce contenu, que
//     l'écouteur de app.js traite comme un Ctrl+V (pièces jointes comprises). Sans écouteur qui le prenne, le texte
//     est inséré dans le champ.
export async function lireContenu(nav) {
  const cb = nav?.clipboard; if (!cb) return { texte: '', fichiers: [] };
  const fichiers = []; let texte = '';
  if (typeof cb.read === 'function') {
    try {
      for (const it of await cb.read()) {
        for (const type of it.types) {
          if (type === 'text/plain' && !texte) texte = await (await it.getType(type)).text();
          else if (/^image\//.test(type) && !fichiers.length) { const b = await it.getType(type); fichiers.push(new File([b], `collage.${type.split('/')[1].replace('jpeg', 'jpg')}`, { type })); }
        }
      }
    } catch {}
  }
  if (!texte && !fichiers.length && typeof cb.readText === 'function') { try { texte = await cb.readText(); } catch {} }
  return { texte, fichiers };
}

// Rend true si quelque chose a été collé.
export async function collerDans(champ, { nav = navigator, bureau = globalThis.jacquardDesktop, inserer } = {}) {
  champ.focus();
  if (typeof bureau?.coller === 'function') { try { if (await bureau.coller()) return true; } catch {} }
  const { texte, fichiers } = await lireContenu(nav);
  if (!texte && !fichiers.length) return false;
  const dt = new DataTransfer();
  if (texte) dt.setData('text/plain', texte);
  for (const f of fichiers) dt.items.add(f);
  const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
  champ.dispatchEvent(ev);
  if (!ev.defaultPrevented && texte) inserer(champ, texte);
  return true;
}
