// Ce preload n'est chargé que par la WebContentsView locale, jamais par le serveur.
const { contextBridge, ipcRenderer } = require('electron');
const canal = nom => 'jacquard:terminal-prive:' + nom;
const ecouter = (nom, cb) => {
  if (typeof cb !== 'function') return () => {};
  const handler = (_e, valeur) => cb(valeur);
  ipcRenderer.on(canal(nom), handler);
  return () => ipcRenderer.removeListener(canal(nom), handler);
};
contextBridge.exposeInMainWorld('terminalPrive', {
  ouvrir: o => ipcRenderer.invoke(canal('ouvrir'), { cols: o?.cols, rows: o?.rows, nouveau: o?.nouveau, profil: o?.profil }),
  restaurer: () => ipcRenderer.invoke(canal('restaurer')),
  profils: () => ipcRenderer.invoke(canal('profils')),
  lister: () => ipcRenderer.invoke(canal('lister')),
  choisir: o => ipcRenderer.invoke(canal('choisir'), { id: o?.id }),
  fermerSession: o => ipcRenderer.invoke(canal('fermer-session'), { id: o?.id }),
  saisir: o => ipcRenderer.invoke(canal('saisir'), { id: o?.id, texte: o?.texte }),
  redimensionner: o => ipcRenderer.invoke(canal('redimensionner'), { id: o?.id, cols: o?.cols, rows: o?.rows }),
  arreter: o => ipcRenderer.invoke(canal('arreter'), { id: o?.id }),
  onSortie: cb => ecouter('sortie', cb),
  onFin: cb => ecouter('fin', cb),
  theme: () => ipcRenderer.invoke(canal('theme')),
  onTheme: cb => ecouter('theme', cb),
  onContexte: cb => ecouter('contexte', cb),
});
