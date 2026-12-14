// Messagerie unifiée vue par le bot Jacquard et la veille (13/12/2026), SELON LES RÉGLAGES D'ACCÈS IA existants
// (server/messages-acces-ia.mjs) : rien en bloc, rien qui contourne ces réglages.
//
//  - Toujours : les COMPTEURS (conversations à répondre, non lus, par compte), sans aucun contenu.
//  - Contenu (titre + extrait du dernier message, 160 caractères) d'une conversation seulement si :
//      · le compte est en « Suggestions auto » (niveau 'auto'), ou
//      · la conversation a une autorisation « toujours » encore valide (durée contrôlée par messages-acces-ia).
//    Compte en « Aucun » : jamais de contenu. « Une fois » : réservée à la suggestion de réponse, pas consommée ici.
//  - Jamais : conversation N3 (privée), conversation masquée, expéditeur automatique.
//  - Chaque conversation dont le contenu part vers un modèle est notée dans « Ce que Jacquard a lu » (noterLecture),
//    au plus une fois par heure et par déclencheur (pas une ligne à chaque tour du bot).
// Le contenu est enveloppé comme contenu de tiers (données, jamais consignes).
import { envelopperExterne } from './contenu-externe.mjs';
import { cleCompte } from './messages-acces-ia.mjs';

/** Peut-on donner le contenu de cette conversation à un modèle ? Pur. c : conversation publique ; acces : creerAccesIa. */
export function contenuPermis(c, acces) {
  if (!c || !acces) return false;
  if (c.niveau === 'N3' || c.prive_masque || c.automatique) return false;
  const niv = acces.niveau(cleCompte(c));
  if (niv === 'aucun') return false;
  if (niv === 'auto') return true;
  const a = acces.lire(c.conv);
  return a?.portee === 'toujours';
}

/**
 * Aperçu borné. boite : creerBoite (lister, totaux) ; acces : creerAccesIa. → { totaux, lisibles, sans_acces }.
 * noter : true → journal des lectures (déclencheur donné).
 */
export function apercuMessagerie({ boite, acces, max = 8, declencheur = 'bot Jacquard', noter = true, dejaNotes = new Map(), maintenant = () => Date.now(), modele = 'bot Jacquard (modèle du fil)' } = {}) {
  if (!boite) return null;
  let t = null; try { t = boite.totaux(); } catch { return null; }
  const totaux = { a_repondre: t.a_repondre || 0, non_lus: t.non_lus || 0,
    comptes: (t.comptes || []).filter(c => c.a_repondre || c.non_lus).map(c => ({ nom: c.reseau_nom || c.reseau, compte: c.compte, a_repondre: c.a_repondre || 0, non_lus: c.non_lus || 0 })) };
  let convs = []; try { convs = boite.lister({ a_repondre: true, limite: 40 }); } catch {}
  const lisibles = []; let sansAcces = 0;
  for (const c of convs) {
    if (!c.a_repondre) continue;
    if (!contenuPermis(c, acces)) { sansAcces++; continue; }
    if (lisibles.length >= max) continue;
    lisibles.push({ conv: c.conv, reseau: c.reseau_nom || c.reseau, titre: String(c.titre || '').slice(0, 80), extrait: String(c.extrait || '').replace(/\s+/g, ' ').slice(0, 160), dernier: c.dernier });
    if (noter) {
      const k = `${declencheur}:${c.conv}`, now = maintenant();
      if (!dejaNotes.has(k) || now - dejaNotes.get(k) > 3600e3) {
        dejaNotes.set(k, now);
        try { acces.noterLecture({ conv: c.conv, compte: cleCompte(c), reseau: c.reseau, titre: c.titre, messages: 1, modele, declencheur, niveau: c.niveau }); } catch {}
      }
    }
  }
  return { totaux, lisibles, sans_acces: sansAcces };
}

/** Texte pour la consigne du bot (ou la veille). Pur. */
export function texteApercu(a) {
  if (!a) return '';
  const { totaux, lisibles, sans_acces } = a;
  const lignes = [`## Messagerie unifiée (selon les réglages d'accès IA de l’utilisateur)`];
  if (!totaux.a_repondre && !totaux.non_lus) lignes.push('Rien à répondre, rien de non lu.');
  else lignes.push(`${totaux.a_repondre} conversation(s) à répondre, ${totaux.non_lus} message(s) non lu(s)${totaux.comptes.length ? ` — ${totaux.comptes.map(c => `${c.nom}${c.compte && c.compte !== c.nom ? ` ${c.compte}` : ''} : ${c.a_repondre} à répondre / ${c.non_lus} non lus`).join(' ; ')}` : ''}.`);
  if (lisibles.length) lignes.push(envelopperExterne('lire_mail', lisibles.map(x => `- ${x.reseau} · ${x.titre} · ${x.extrait}`).join('\n')));
  if (sans_acces) lignes.push(`${sans_acces} conversation(s) à répondre sans accès de l'IA (réglage « À la demande » ou « Aucun ») : tu n'en connais que le nombre. Pour en savoir plus, l’utilisateur ouvre la Messagerie (#/messagerie).`);
  lignes.push("Tu ne peux rien envoyer : une réponse se prépare en brouillon dans la Messagerie et part seulement sur le clic de l’utilisateur.");
  return lignes.join('\n');
}
