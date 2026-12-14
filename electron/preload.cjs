const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('jacquardDesktop', {
  onDictee(cb) {
    if (typeof cb !== 'function') return () => {};
    const handler = () => cb();
    ipcRenderer.on('jacquard:dictee', handler);
    return () => ipcRenderer.removeListener('jacquard:dictee', handler);
  },
  // Dictée transcrite sur ce PC (whisper lancé par l'appli), sans passer par le serveur.
  transcrire: (wav, contexte, partiel) => ipcRenderer.invoke('jacquard:transcrire', wav, contexte || '', !!partiel),
  dicteeEtat: () => ipcRenderer.invoke('jacquard:dictee-etat'),
  // Exécuteur PC : enregistre le jeton d'association (donné une fois par Jacquard) ; état de l'exécuteur.
  associerPC: jeton => ipcRenderer.invoke('jacquard:pc-associer', String(jeton || '')),
  etatPC: () => ipcRenderer.invoke('jacquard:pc-etat'),
  // Association automatique (30/11) : l'appli pose elle-même la question « Oui » sur ce PC ; le jeton ne quitte pas le PC.
  associerAuto: o => ipcRenderer.invoke('jacquard:pc-associer-auto', { demande: !!o?.demande }),
  // Nombre d'éléments dans « En attente de toi » : pastille sur l'icône de la barre des tâches et info-bulle.
  badge: n => ipcRenderer.send('jacquard:badge', Math.max(0, Number(n) || 0)),
  // Fichiers de la conversation = vrais fichiers (30/11) : (projet, chemin relatif au projet), jamais un chemin du PC.
  // preparerFichier : télécharge dans le dossier temporaire du PC (à l'arrivée de la souris sur la pastille) ;
  // glisserFichier : démarre le glisser natif (vers le bureau, l'Explorateur, WhatsApp, Discord…) ; copierFichier : met le
  // FICHIER dans le presse-papiers Windows (Ctrl+V).
  preparerFichier: (pid, rel) => ipcRenderer.invoke('jacquard:fichier-preparer', String(pid || ''), String(rel || '')),
  glisserFichier: (pid, rel) => ipcRenderer.send('jacquard:fichier-glisser', String(pid || ''), String(rel || '')),
  copierFichier: (pid, rel) => ipcRenderer.invoke('jacquard:fichier-copier', String(pid || ''), String(rel || '')),
  // « Ouvrir dans Chrome » : le fichier (projet, chemin relatif) est copié sur le PC puis ouvert dans Chrome.
  ouvrirDansChrome: (pid, rel) => ipcRenderer.invoke('jacquard:fichier-ouvrir-chrome', String(pid || ''), String(rel || '')),
  // « Coller » du menu contextuel : vrai collage dans la page (texte, image, fichier), comme Ctrl+V.
  coller: () => ipcRenderer.invoke('jacquard:coller'),
  // Mise à jour automatique de l'appli (03/12) : état, et avis quand une version est prête (appliquée à la prochaine ouverture).
  etatMajAppli: () => ipcRenderer.invoke('jacquard:maj-appli'),
  onMajAppli(cb) {
    if (typeof cb !== 'function') return () => {};
    const handler = (_e, etat) => cb(etat);
    ipcRenderer.on('jacquard:maj-appli', handler);
    return () => ipcRenderer.removeListener('jacquard:maj-appli', handler);
  },
  // Barre de titre de Jacquard (07/12) : la fenêtre est sans barre Windows ; la page dessine la sienne et donne ici les
  // couleurs du thème pour les boutons réduire / agrandir / fermer du système.
  barreTitre: c => ipcRenderer.send('jacquard:barre-titre', { couleur: String(c?.couleur || ''), symboles: String(c?.symboles || '') }),
  // La page distante peut placer la surface native locale, sans accéder au shell.
  terminalLocal: {
    afficher: o => ipcRenderer.invoke('jacquard:terminal-local:afficher', {
      theme: o?.theme, fil: o?.fil, x: o?.x, y: o?.y, width: o?.width, height: o?.height,
    }),
    masquer: () => ipcRenderer.invoke('jacquard:terminal-local:masquer'),
  },
  version: process.versions.electron,
});
