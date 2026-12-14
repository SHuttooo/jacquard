// Statut honnête de fin de tour (audit du 29/11/2026) : à partir du dernier message de l'agent, dit si le tour est
// « Terminé », « Interrompu » (délai maximum, arrêt), « Pas fini » (bilan « Statut : PAS FINI », tests toujours rouges,
// lot 1 du 29/11) ou en « Échec », et si une suite automatique est déjà partie (rien à annoncer alors : le travail
// continue). Avant, un tour coupé à 20 min était annoncé « ✓ Terminé ».
/**
 * Ce qui reste à faire, lu dans le bilan d'un tour « pas fini » (01/12, « Pas fini » seul ne disait rien) :
 * { rien: true } si le bilan dit « Fait : rien », { reste: 'conversion en PDF' } si « Reste à faire : … », sinon {}.
 */
export function resteAFaire(contenu) {
  const c = String(contenu || '');
  const rien = /^\s*[-*]?\s*(?:\*\*)?fait(?:\*\*)?\s*:\s*rien\b/im.test(c);
  const m = /^\s*[-*]?\s*(?:\*\*)?reste(?:\s+à\s+faire)?(?:\*\*)?\s*:\s*(.+)$/im.exec(c);
  let reste = m ? m[1].replace(/\s*\([^)]*\)/g, '').replace(/[*_`]/g, '').replace(/[.;]\s*$/, '').trim() : '';
  if (/^(tout|rien|-)$/i.test(reste)) reste = '';
  if (reste.length > 60) reste = reste.slice(0, 59).replace(/\s+\S*$/, '') + '…';
  return { ...(rien ? { rien: true } : {}), ...(reste ? { reste } : {}) };
}

export function statutFinTour(der) {
  let meta = {};
  try { meta = typeof der?.meta === 'string' ? JSON.parse(der.meta || '{}') || {} : der?.meta || {}; } catch {}
  const contenu = String(der?.content || '');
  // Compatibilité avec les erreurs fournisseur enregistrées sans meta.echec.
  const echec = !!meta.echec || /^⚠️ (?:Erreur \(|Aucun modèle)/m.test(contenu);
  const coupe = meta.interrompu || (/⏹ (Interrompu|Arrêté)/.test(contenu) ? 'arret' : null);
  const pasFini = !echec && !coupe && (meta.fin?.statut === 'pas_fini' || !!meta.preuve?.impossible || !!meta.preuve?.en_cours);
  const lignes = contenu.split('\n').map(l => l.trim()).filter(l => l && !/^⚠️ Aucun modèle/.test(l));
  const ligne = (coupe ? lignes.filter(l => /^(⏹|⏸)/.test(l)).join(' ') : pasFini ? lignes.filter(l => /^(>\s*)?(⚠|⏸)/.test(l)).join(' ') : '') || lignes[0] || (echec ? 'Aucun modèle n’a pu répondre.' : 'Le travail est fini.');
  return {
    suite: !!meta.suite_auto || !!meta.fin?.suite,
    statut: echec ? 'echec' : coupe ? 'interrompu' : pasFini ? 'pas_fini' : 'termine',
    titre: echec ? 'Échec' : coupe ? 'Interrompu' : pasFini ? 'Pas fini' : 'Terminé',
    prefixe: echec ? '⚠️ Échec' : coupe ? '⏸ Interrompu (pas fini)' : pasFini ? '⏸ Pas fini' : '✓ Terminé',
    ligne,
  };
}
