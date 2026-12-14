// Service worker : rend Jacquard installable (appli sur l'écran d'accueil), garde la coquille de l'appli et une page
// « hors ligne », et affiche les notifications. Réseau d'abord, jamais de cache pour l'API.
const CACHE = 'jacquard-v45';
const SHELL = ['/', '/style.css', '/app.js', '/relire-mail.js', '/lectures-locales.js', '/architecture-fil.js', '/fils-groupes.js', '/icones.js', '/barre-appli.js', '/commandes-pc.js', '/terminal-fil.js', '/separations-espace.js', '/terminal-fil.css', '/classement.js', '/en-cours.js', '/panneau-droit.js', '/statut-fil.js', '/arbre-fils.js', '/statut-projet.js', '/demandes-boite.js', '/attente-tri.js', '/panneau-droit.css', '/mode-acces.js', '/niveau-modele.js', '/mode-acces.css', '/recents.js', '/visionneuse.js', '/menu-contextuel.js', '/fichiers-glisser.js', '/coller.js', '/feedback-erreurs.js', '/barre-modifiable.js', '/tours.js', '/modifs-fil.js', '/plan-fil.js', '/plan-survol.js', '/tours.css', '/themes.css', '/themes.js', '/theme-init.js', '/teintes.js', '/couleurs.js', '/mermaid-rendu.js', '/composants-chat.js', '/fusion-dom.js', '/lignes-techniques.js', '/md-mise-en-page.js', '/tableaux-larges.js', '/icon.svg', '/icon-192.png', '/icon-512.png', '/offline.html', '/hors-ligne.js', '/manifest.webmanifest', '/brouillon-projet.js', '/brouillon-format.js', '/brouillon-projet.css', '/poignee-sep.js', '/sous-fil-panneau.js', '/zip-apercu.js', '/actions-fichier.js', '/fichiers.js', '/onglets-haut.js', '/fils-roles.js'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

// Notification : le contenu (titre du fil + une ligne + adresse) arrive chiffré. Sans contenu (ancien abonnement),
// on demande à Jacquard ce qui attend.
self.addEventListener('push', e => e.waitUntil((async () => {
  let n = null;
  try { n = e.data ? e.data.json() : null; } catch {}
  if (!n) {
    let ouvertes = [];
    try { ouvertes = (await (await fetch('/api/demandes', { credentials: 'same-origin' })).json()).filter(d => d.statut === 'ouverte'); } catch {}
    const d = ouvertes[0];
    n = d ? { type: 'attente', titre: 'Jacquard a besoin de toi', corps: `Q${d.id} : ${d.titre}`, url: `/#/attente/${d.id}`, tag: `q-${d.id}`, demande: d.id, refusable: ['permission', 'suppression', 'envoi'].includes(d.type) }
      : { type: 'info', titre: 'Jacquard', corps: 'Ouvre Jacquard pour voir ce qui a changé', url: '/', tag: 'jacquard' };
  }
  // Fil déjà ouvert et au premier plan : pas de notification pour « terminé » (L’utilisateur le voit déjà).
  const fenetres = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (n.type === 'fin' && fenetres.some(c => c.focused && c.visibilityState === 'visible' && new URL(c.url).hash === new URL(n.url, self.location.origin).hash)) return;
  return self.registration.showNotification(n.titre || 'Jacquard', {
    body: n.corps || '', tag: n.tag || 'jacquard', renotify: true, icon: '/icon-192.png', badge: '/badge-96.png', timestamp: Date.now(),
    requireInteraction: n.type === 'attente',
    data: { url: n.url || '/', demande: n.demande || null, notif: n.type === 'message' ? n.notif || null : null, conv: n.conv || null },
    // Jamais « Autoriser » ici : accepter se fait sur la carte complète. Refuser est sans risque.
    // Message reçu (06/12) : Ouvrir, Répondre (ouvre la zone de réponse), Plus tard. Rien n'agit sur le message lui-même.
    actions: n.type === 'message' ? [{ action: 'ouvrir', title: 'Ouvrir' }, ...(n.conv ? [{ action: 'repondre', title: 'Répondre' }] : []), { action: 'plus_tard', title: 'Plus tard' }]
      : n.refusable && n.demande ? [{ action: 'refuser', title: 'Refuser' }, { action: 'ouvrir', title: 'Ouvrir' }] : [],
  });
})()));

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const { url = '/', demande = null, notif = null, conv = null } = e.notification.data || {};
  e.waitUntil((async () => {
    if (notif) { // notification de message : « Plus tard » (revient dans 1 h) ou ouverte
      const etat = e.action === 'plus_tard' ? 'plus_tard' : 'ouverte';
      await fetch(`/api/boite/notifs/${notif}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify({ etat }) }).catch(() => null);
      if (etat === 'plus_tard') return;
      if (e.action === 'repondre' && conv) { const cible = new URL(`/#/messagerie/c/${conv}/r`, self.location.origin).href; const tous = await self.clients.matchAll({ type: 'window', includeUncontrolled: true }); const w = tous.find(c => new URL(c.url).origin === self.location.origin); if (w) { try { await w.focus(); } catch {} w.postMessage({ type: 'aller', url: cible }); return; } return self.clients.openWindow(cible); }
    }
    if (e.action === 'refuser' && demande) {
      const r = await fetch(`/api/demandes/${demande}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify({ decision: 'non' }) }).catch(() => null);
      if (r && r.ok) return self.registration.showNotification('Refusé', { body: `Demande Q${demande} refusée`, tag: e.notification.tag, icon: '/icon-192.png', silent: true });
      // Échec (session expirée, déjà traitée…) : on ouvre la carte.
    }
    const cible = new URL(url, self.location.origin).href;
    const tous = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const w = tous.find(c => new URL(c.url).origin === self.location.origin);
    if (w) {
      try { await w.focus(); } catch {}
      // Même appli déjà ouverte : on change seulement l'adresse (#…), sans recharger.
      w.postMessage({ type: 'aller', url: cible });
      return;
    }
    return self.clients.openWindow(cible);
  })());
});

// Partage Android (« Partager » → Jacquard) : texte, lien et fichiers gardés le temps que l’utilisateur choisisse le fil.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'POST' || url.origin !== self.location.origin || url.pathname !== '/partage') return;
  e.respondWith((async () => {
    try {
      const fd = await e.request.formData(), c = await caches.open('jacquard-partage');
      for (const k of await c.keys()) await c.delete(k);
      const fichiers = fd.getAll('fichiers').filter(x => x && typeof x === 'object' && x.size);
      await Promise.all(fichiers.map((x, i) => c.put(`/partage/f/${i}`, new Response(x, { headers: { 'content-type': x.type || 'application/octet-stream', 'x-nom': encodeURIComponent(x.name || `fichier-${i}`) } }))));
      await c.put('/partage/meta', new Response(JSON.stringify({ titre: fd.get('title') || '', texte: fd.get('text') || '', lien: fd.get('url') || '', n: fichiers.length, le: Date.now() }), { headers: { 'content-type': 'application/json' } }));
    } catch {}
    return Response.redirect('/#/partage', 303);
  })());
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate') {
    // Page : réseau d'abord ; hors ligne (NAS ou Tailscale injoignable) → page « hors ligne » qui réessaie.
    e.respondWith(fetch(e.request).catch(async () => (await caches.match('/offline.html')) || Response.error()));
    return;
  }
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); } return r; }).catch(() => caches.match(e.request)));
});