// Fenêtre de l'extension : relier par code, interrupteur, état. Rien d'autre.
const $ = s => document.querySelector(s);
const envoyer = m => new Promise(r => chrome.runtime.sendMessage(m, r));
async function afficher() {
  const e = await envoyer({ type: 'etat' });
  $('#relie').hidden = !e.relie; $('#nonrelie').hidden = !!e.relie;
  if (e.relie) {
    $('#actif').checked = !!e.actif;
    $('#etat').textContent = !e.actif ? 'Coupé : les agents ne touchent pas à ce Chrome.' : e.erreur ? `⚠ ${e.erreur}` : `Relié à ${new URL(e.serveur).hostname}${e.vu ? ` · contact ${new Date(e.vu).toLocaleTimeString('fr-FR')}` : ''} · ${e.onglets} onglet(s) dans le groupe Jacquard.`;
  } else { const { serveur } = await chrome.storage.local.get({ serveur: '' }); if (serveur) $('#serveur').value = serveur; }
}
$('#actif').addEventListener('change', async ev => { await chrome.storage.local.set({ actif: ev.target.checked }); setTimeout(afficher, 300); });
$('#delier').addEventListener('click', async () => { await chrome.storage.local.set({ jeton: '', actif: false }); afficher(); });
$('#relier').addEventListener('click', async () => {
  $('#err').textContent = '';
  const r = await envoyer({ type: 'relier', serveur: $('#serveur').value, code: $('#code').value });
  if (r?.erreur) $('#err').textContent = r.erreur; else afficher();
});
afficher(); setInterval(afficher, 3000);
