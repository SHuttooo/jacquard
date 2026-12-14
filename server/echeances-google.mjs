// Échéance des jetons Google (#107, 30/11). Client Google en mode Test : l'accès d'un compte tombe 7 jours après la
// connexion. L'alerte ne reste pas cachée dans la page Connecteurs : 24 h avant, UNE entrée « Reconnecter le compte
// Google … avant <jour, heure> » dans « En attente de toi » (un geste, jamais un accord) avec sa notification ; échéance
// passée, UNE entrée « autorisation expirée ». Une seule fois PAR JETON : la clé de l'entrée porte le compte et la date
// de connexion. Si l’utilisateur l'efface, elle ne revient pas toutes les heures ; une reconnexion (nouveau jeton) repart à zéro.
// server/index.mjs fournit l'état des comptes et la file des demandes.

export const CONSEIL_GOOGLE = 'En mode Test, Google limite les jetons de rafraîchissement à 7 jours. Pour supprimer cette limite, ouvre Google Cloud Console › Écran de consentement OAuth › Publier l’application et passe en Production. Reconnecte ensuite les comptes concernés dans Réglages › Connecteurs.';
const PARIS = { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' };
const jeton = c => String(c.connecte_le || c.echeance?.expire_le || 'inconnu').replace(/[^0-9A-Za-z:.-]/g, '');

// Les cartes existantes conservent leur numéro et ne déclenchent aucune nouvelle notification.
export function actualiserCartesGoogle(comptes, db, cocher) {
  const cartes = db.prepare(`SELECT id, cle FROM demandes WHERE statut = 'ouverte'
    AND (cle LIKE 'google-echeance:%' OR cle LIKE 'google-expire:%')`).all();
  for (const d of cartes) {
    const compte = d.cle.split(':')[1], c = comptes.find(x => x.compte === compte);
    if (c?.connecte && !c.echeance && !c.expire) cocher(d.id);
    else if (c?.echeance) db.prepare(`UPDATE demandes SET detail = json_set(detail, '$.detail', ?)
      WHERE id = ? AND json_valid(detail) AND json_extract(detail, '$.detail') IS NOT ?`).run(CONSEIL_GOOGLE, d.id, CONSEIL_GOOGLE);
  }
}

/** Entrées à déposer pour l'état des comptes Google : [{ compte, sorte: 'alerte' | 'expire', cle, titre, detail, lien }]. */
export function entreesEcheances(comptes, { titreExpire = c => `Reconnecter le compte Google « ${c} » (autorisation expirée)` } = {}) {
  const out = [];
  for (const c of comptes || []) {
    if (!c?.connecte || !c.echeance) continue;
    if (c.echeance.alerte) {
      const quand = new Date(c.echeance.expire_le).toLocaleString('fr-FR', PARIS);
      out.push({ compte: c.compte, sorte: 'alerte', cle: `google-echeance:${c.compte}:${jeton(c)}`, lien: '#/messagerie',
        titre: `Reconnecter le compte Google « ${c.compte} » avant ${quand}`,
        detail: CONSEIL_GOOGLE });
    } else if (c.echeance.depasse) {
      out.push({ compte: c.compte, sorte: 'expire', cle: `google-expire:${c.compte}:${jeton(c)}`, lien: '#/reglages/messagerie',
        titre: titreExpire(c.compte),
        detail: CONSEIL_GOOGLE });
    }
  }
  return out;
}

/** Dépose les entrées (attente.deposer) ; rend le nombre de nouvelles (chacune notifiée une fois par deposer). */
export function deposerEcheances(comptes, { deposer, titreExpire } = {}) {
  let n = 0;
  for (const e of entreesEcheances(comptes, { titreExpire })) {
    try { const r = deposer({ carte_serveur: true, proprio: 'proprio', from: 'jacquard', th: null, type: 'geste', titre: e.titre, detail: e.detail, lien: e.lien, cle: e.cle }); if (r && !r.deja && !r.error) n++; } catch {}
  }
  return n;
}
