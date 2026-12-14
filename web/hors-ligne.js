import { ouvrirHorsLigne, retirerHorsLigne } from './lectures-locales.js';

const vue = document.querySelector('#hors-ligne');
const navigation = document.querySelector('nav');
const titreVue = document.querySelector('#titre-vue');
let generation = 0;
// L'adresse statique est aussi ouvrable en ligne. Un serveur joignable reprend la décision de session.
const serveurJoignable = fetch('/api/login/etat', { cache: 'no-store', signal: AbortSignal.timeout(2500) })
  .then(r => r.ok || r.status === 401 || r.status === 403).catch(() => false);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const enc = s => encodeURIComponent(s || '');
const lienFil = (pid, id) => `#/p/${enc(pid)}/t/${enc(id)}`;
const lienDossier = (lieu, chemin) => `#/fichiers/${enc(lieu)}${chemin ? '/' + enc(chemin) : ''}`;
const plier = s => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const etatVide = '<p>Aucune copie de cette vue sur cet appareil.</p>';

function destination() {
  try { return location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent); }
  catch { return []; }
}
function filsConnus(copies) {
  const fils = new Map();
  for (const { chemin, valeur } of copies) {
    if (chemin.startsWith('recents/')) for (const f of valeur) fils.set(f.id, f);
    if (chemin.startsWith('projet/')) {
      const pid = chemin.slice(7);
      for (const f of valeur.fils || []) fils.set(f.id, { ...f, pid, projet: valeur.nom });
    }
  }
  for (const { chemin, valeur } of copies) {
    if (!chemin.startsWith('fil/')) continue;
    const id = chemin.slice(4);
    fils.set(id, { ...fils.get(id), ...valeur, id });
  }
  return [...fils.values()];
}
function vueRecherche(copies) {
  titreVue.textContent = 'Recherche';
  vue.innerHTML = '<label for="recherche-locale">Chercher dans les copies de cet appareil</label><input id="recherche-locale" type="search" autocomplete="off"><div id="resultats-locaux"></div>';
  const champ = vue.querySelector('input'), resultats = vue.querySelector('#resultats-locaux');
  const fils = filsConnus(copies);
  const dessiner = () => {
    const q = plier(champ.value.trim());
    if (!q) { resultats.innerHTML = ''; return; }
    const l = fils.filter(f => q.split(/\s+/).every(m => plier([f.titre, f.projet, ...(f.messages || [])].join(' ')).includes(m)));
    resultats.innerHTML = l.length ? '<ul>' + l.map(f => `<li><a href="${lienFil(f.pid, f.id)}">${esc(f.titre)}</a></li>`).join('') + '</ul>'
      : '<p>Aucun résultat dans les copies de cet appareil.</p>';
  };
  champ.addEventListener('input', dessiner);
}

async function afficher() {
  const n = ++generation;
  const joignable = await serveurJoignable;
  if (n !== generation) return;
  if (joignable) { location.replace('/' + location.hash); return; }
  const cache = await ouvrirHorsLigne();
  const copies = cache ? await cache.lister() : [];
  if (n !== generation) return;
  if (!cache?.actif()) {
    navigation.hidden = true;
    titreVue.textContent = 'Jacquard est injoignable';
    vue.innerHTML = '<p>Connecte-toi au serveur pour autoriser les copies sur cet appareil.</p>';
    return;
  }
  navigation.hidden = false;
  const [route, a, type, id] = destination();
  if (route === 'recherche') { vueRecherche(copies); return; }
  if (route === 'p' && type === 't' && id) {
    const fil = copies.find(c => c.chemin === 'fil/' + id && c.valeur.pid === a);
    titreVue.textContent = fil?.valeur.titre || 'Conversation';
    vue.innerHTML = fil ? '<section aria-label="Messages de la conversation">' + fil.valeur.messages.map(m => `<p class="message-local">${esc(m)}</p>`).join('') + '</section>' : etatVide;
    return;
  }
  if (route === 'fichiers') {
    titreVue.textContent = 'Fichiers';
    const dossiers = copies.filter(c => c.chemin.startsWith('fichiers/')).map(c => c.valeur);
    const dossier = dossiers.find(d => d.lieu === a && d.chemin === (type || ''));
    vue.innerHTML = dossier ? `<p>${esc(dossier.chemin || dossier.lieu)}</p><ul>${dossier.items.map(i => {
      const chemin = [dossier.chemin, i.nom].filter(Boolean).join('/');
      return i.dossier && dossiers.some(d => d.lieu === a && d.chemin === chemin)
        ? `<li><a href="${lienDossier(a, chemin)}">${esc(i.nom)}/</a></li>`
        : `<li>${esc(i.nom)}${i.dossier ? '/' : ''}</li>`;
    }).join('')}</ul><p>Liste copiée. Ouvre les fichiers après reconnexion.</p>` : dossiers.length
      ? '<ul>' + dossiers.map(d => `<li><a href="${lienDossier(d.lieu, d.chemin)}">${esc(d.chemin || d.lieu)}</a></li>`).join('') + '</ul>' : etatVide;
    return;
  }
  titreVue.textContent = 'Récents';
  const fils = filsConnus(copies).sort((a, b) => String(b.activite || '').localeCompare(String(a.activite || '')));
  vue.innerHTML = fils.length ? '<ul>' + fils.map(f => `<li><a href="${lienFil(f.pid, f.id)}">${esc(f.titre)}</a>${f.projet ? ` <small>${esc(f.projet)}</small>` : ''}</li>`).join('') + '</ul>' : etatVide;
}

addEventListener('hashchange', afficher);
addEventListener('storage', () => { vue.replaceChildren(); void afficher(); });
// Ne pas recharger de force : une navigation choisie au même instant serait interrompue.
// Le retour réseau ne garantit pas non plus que le serveur ou la session soient disponibles.
addEventListener('online', () => {
  const etat = document.querySelector('#etat-reseau');
  if (etat) {
    etat.hidden = false;
    etat.textContent = 'Réseau disponible. Reviens en ligne pour vérifier la connexion au serveur.';
  }
  document.querySelector('#reessayer').textContent = 'Revenir en ligne';
});
addEventListener('offline', () => {
  const etat = document.querySelector('#etat-reseau');
  if (etat) etat.hidden = true;
  document.querySelector('#reessayer').textContent = 'Se reconnecter';
});
setInterval(async () => { if (!navigation.hidden && !await ouvrirHorsLigne()) void afficher(); }, 60000);
document.querySelector('#reessayer').onclick = () => location.reload();
document.querySelector('#verrouiller').onclick = async () => {
  const cache = await ouvrirHorsLigne();
  retirerHorsLigne();
  vue.replaceChildren();
  await cache?.vider();
  await afficher();
};
void afficher();
