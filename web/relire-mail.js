// La décision est liée à l'empreinte de cette même version par l'appelant.
export function relireMail(mail) {
  if (!mail?.empreinte || !mail.destinataires || !mail.texte) return Promise.resolve(false);
  const pieces = Array.isArray(mail.pieces_jointes) ? mail.pieces_jointes : JSON.parse(mail.pieces_jointes || '[]');
  const dialogue = document.createElement('dialog');
  dialogue.className = 'relecture-mail';
  dialogue.setAttribute('aria-label', 'Vérifier le mail');
  dialogue.innerHTML = '<form method="dialog"><h2>Vérifier le mail</h2><section><dl></dl><p></p></section><footer><button type="submit" class="btn" value="annuler" autofocus>Annuler</button><button type="submit" class="btn primary" value="valider">Valider l’envoi</button></footer></form>';
  const liste = dialogue.querySelector('dl');
  for (const [label, valeur] of [['De', mail.compte], ['À', mail.destinataires], ['Cc', mail.cc], ['Objet', mail.objet || '(sans objet)'], ['Pièces jointes', pieces.map(p => typeof p === 'string' ? p : p.chemin || p.nom).join('\n')]]) {
    if (!valeur) continue;
    const terme = document.createElement('dt'), detail = document.createElement('dd');
    terme.textContent = label;
    detail.textContent = valeur;
    liste.append(terme, detail);
  }
  dialogue.querySelector('p').textContent = mail.texte;
  document.body.append(dialogue);
  return new Promise(resolve => {
    dialogue.addEventListener('close', () => {
      dialogue.remove();
      resolve(dialogue.returnValue === 'valider');
    }, { once: true });
    dialogue.showModal();
  });
}
