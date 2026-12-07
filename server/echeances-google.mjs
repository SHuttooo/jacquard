// Échéance des jetons Google (#107, 30/11). Client Google en mode Test : l'accès d'un compte tombe 7 jours après la
// connexion. L'alerte ne reste pas cachée dans la page Connecteurs : 24 h avant, UNE entrée « Reconnecter le compte
// Google … avant <jour, heure> » dans « En attente de toi » (un geste, jamais un accord) avec sa notification ; échéance
// passée, UNE entrée « autorisation expirée ». Une seule fois PAR JETON : la clé de l'entrée porte le compte et la date
// de connexion. Si l’utilisateur l'efface, elle ne revient pas toutes les heures ; une reconnexion (nouveau jeton) repart à zéro.
// Module pur : server/index.mjs fournit l'état des comptes (gmail.etat()) et attente.deposer.

const PARIS = { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' };
const jeton = c => String(c.connecte_le || c.echeance?.expire_le || 'inconnu').replace(/[^0-9A-Za-z:.-]/g, '');

/** Entrées à déposer pour l'état des comptes Google : [{ compte, sorte: 'alerte' | 'expire', cle, titre, detail, lien }]. */
export function entreesEcheances(comptes, { titreExpire = c => `Reconnecter le compte Google « ${c} » (autorisation expirée)` } = {}) {
  const out = [];
  for (const c of comptes || []) {
    if (!c?.connecte || !c.echeance) continue;
    if (c.echeance.alerte) {
      const quand = new Date(c.echeance.expire_le).toLocaleString('fr-FR', PARIS);
      out.push({ compte: c.compte, sorte: 'alerte', cle: `google-echeance:${c.compte}:${jeton(c)}`, lien: '#/messagerie',
        titre: `Reconnecter le compte Google « ${c.compte} » avant ${quand}`,
        detail: `Client Google en mode Test : l'autorisation du compte ${c.compte}${c.adresse ? ` (${c.adresse})` : ''} expire ${quand}. Messagerie › Reconnecter (ou Réglages › Connecteurs) : un clic, Google s'ouvre, tu acceptes.` });
    } else if (c.echeance.depasse) {
      out.push({ compte: c.compte, sorte: 'expire', cle: `google-expire:${c.compte}:${jeton(c)}`, lien: '#/reglages/messagerie',
        titre: titreExpire(c.compte),
        detail: `Réglages › Connecteurs › Comptes Google › Connecter (compte ${c.compte}) : Google s’ouvre, tu choisis le compte, tu acceptes. Une minute.` });
    }
  }
  return out;
}

/** Dépose les entrées (attente.deposer) ; rend le nombre de nouvelles (chacune notifiée une fois par deposer). */
export function deposerEcheances(comptes, { deposer, titreExpire } = {}) {
  let n = 0;
  for (const e of entreesEcheances(comptes, { titreExpire })) {
    try { const r = deposer({ proprio: 'proprio', from: 'jacquard', th: null, type: 'geste', titre: e.titre, detail: e.detail, lien: e.lien, cle: e.cle }); if (r && !r.deja && !r.error) n++; } catch {}
  }
  return n;
}
