// Rendu en direct d'une réponse (02/12, « ça passe par une page blanche à chaque mise à jour ») : web/app.js remplaçait
// tout le HTML du message à chaque morceau de texte, et une page intégrée (iframe) était recréée, donc rechargée.
// Fusion d'un nouveau rendu dans l'ancien : un nœud dont le HTML d'origine (_src) n'a pas changé est GARDÉ tel quel
// (même transformé depuis : composant, graphe, cadre chargé) ; même balise → mise à jour sur place ; sinon remplacé.
// Un cadre (iframe) n'est jamais déplacé ni recréé si son adresse est la même (le déplacer le rechargerait).
export function fusionnerDom(ancien, nouveau) {
  const A = [...ancien.childNodes], N = [...nouveau.childNodes];
  for (let i = 0; i < N.length; i++) {
    const a = A[i], n = N[i];
    if (!a) { ancien.appendChild(n); if (n.nodeType === 1) n._src = n.outerHTML; continue; }
    if (n.nodeType !== 1 || a.nodeType !== 1) {
      if (n.nodeType === a.nodeType && n.nodeType === 3) { if (a.nodeValue !== n.nodeValue) a.nodeValue = n.nodeValue; }
      else a.replaceWith(n);
      continue;
    }
    const src = n.outerHTML;
    if (a._src === src) continue;
    if (a.tagName === 'IFRAME' && n.tagName === 'IFRAME' && a.getAttribute('src') === n.getAttribute('src')) { a._src = src; continue; }
    if (a.tagName === n.tagName && !a._src?.startsWith('<pre') && a.tagName !== 'PRE' && !a.classList.contains('cc') && !a.classList.contains('mermaid-rendu')) {
      for (const at of [...a.attributes]) if (!n.hasAttribute(at.name)) a.removeAttribute(at.name);
      for (const at of n.attributes) if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
      fusionnerDom(a, n); a._src = src; continue;
    }
    a.replaceWith(n); n._src = src;
  }
  for (let i = A.length - 1; i >= N.length; i--) A[i].remove();
}
