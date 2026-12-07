// Annuaire des personnes (#60, 30/11) : fiches tirées de la messagerie unifiée, dédoublonnage (même mail / numéro = même
// personne ; doute = fusion PROPOSÉE, jamais faite seule), historique des échanges, N3 masqué, gestes de l’utilisateur, routes
// réservées au compte principal. Boîte de test isolée (dossier temporaire), aucun réseau.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerBoite } from '../server/messages-boite.mjs';
import { creerAnnuaire, normTel, normMail, identifiantsExpediteur } from '../server/annuaire.mjs';
import { createRoutesPersonnes } from '../server/personnes-routes.mjs';

let ok = 0, ko = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, JSON.stringify(info)?.slice(0, 600)); } };

// 1. Normalisation.
check('numéro français 06… → +336…', normTel('06 12 34 56 78') === '+33612345678' && normTel('+33 6 12 34 56 78') === '+33612345678' && normTel('0033612345678') === '+33612345678');
check('un nom ou une date ne sont pas des numéros', normTel('Paul') === null && normTel('2026') === null);
check('mail : casse et « Nom <adresse> »', normMail('Paul Dupont <Paul.Dupont@Exemple.FR>') === 'paul.dupont@exemple.fr' && normMail('pas un mail') === null);
check('identifiants d’un expéditeur WhatsApp avec numéro : tel fort + nom faible', (l => l.some(i => i.type === 'tel' && i.fort) && l.some(i => i.type === 'whatsapp' && !i.fort))(identifiantsExpediteur('whatsapp', 'Paul', '+33612345678')));
check('Gmail : l’adresse suffit (pas de nom faible)', (l => l.length === 1 && l[0].type === 'mail')(identifiantsExpediteur('gmail', 'Paul Dupont', 'paul@exemple.fr')));

// 2. Boîte de test.
const dir = mkdtempSync(join(tmpdir(), 'jacquard-annuaire-'));
const boite = creerBoite({ archive: join(dir, 'archive'), index: join(dir, 'boite.db'), cles: join(dir, 'cles') });
const il = h => new Date(Date.parse('2026-11-30T12:00:00Z') - h * 3600e3).toISOString();
boite.ajouter([
  { reseau: 'gmail', compte: 'perso', conversation: 'fil-paul', conversation_titre: 'Match de dimanche', de: { nom: 'Paul Dupont', id: 'paul@exemple.fr' }, date: il(50), texte: 'Tu viens au match ?' },
  { reseau: 'gmail', compte: 'perso', conversation: 'fil-paul', conversation_titre: 'Match de dimanche', de: { nom: 'Moi', id: 'proprio@exemple.fr' }, moi: true, date: il(49), texte: 'Oui !' },
  { reseau: 'outlook', compte: 'ecole', conversation: 'fil-paul-2', conversation_titre: 'Projet robot', de: { nom: 'P. Dupont', id: 'PAUL@exemple.fr' }, date: il(30), texte: 'Le rapport est prêt.' },
  { reseau: 'sms', compte: 'tel', conversation: '+33612345678', conversation_titre: 'Paul', de: { nom: 'Paul', id: '06 12 34 56 78' }, date: il(10), texte: 'J’arrive dans 5 min' },
  { reseau: 'whatsapp', compte: 'tel', conversation: 'paul-wa', conversation_titre: 'Paul', de: { nom: 'Paul', id: '+33 6 12 34 56 78' }, date: il(5), texte: 'Photo du match' },
  { reseau: 'whatsapp', compte: 'tel', conversation: 'famille', conversation_titre: 'Famille', de: { nom: 'Maman' }, date: il(20), texte: 'Tu viens dimanche ?' },
  { reseau: 'whatsapp', compte: 'tel', conversation: 'famille', conversation_titre: 'Famille', de: { nom: 'Maman' }, date: il(19), texte: 'Apporte le pain.' },
  { reseau: 'signal', compte: 'tel', conversation: 'maman-signal', conversation_titre: 'Maman', de: { nom: 'Maman' }, date: il(18), texte: 'Bien arrivée.' },
  { reseau: 'telegram', compte: 'tel', conversation: 'medecin', conversation_titre: 'Dr Martin', de: { nom: 'Dr Martin', id: 'user77' }, date: il(40), texte: 'Résultats de votre analyse de sang : rendez-vous mardi.' },
  { reseau: 'discord', compte: 'bot', conversation: 'club', conversation_titre: 'Club robotique', de: { nom: 'Léa', id: '123456789' }, date: il(3), texte: 'Le servo chauffe.' },
  { reseau: 'discord', compte: 'bot', conversation: 'club', conversation_titre: 'Club robotique', de: { nom: 'Lea', id: '987654321' }, date: il(2), texte: 'Une autre Léa ?' },
], { origine: 'test' });
// La conversation du médecin est privée (N3), posée par l’utilisateur.
const convMedecin = boite.lister({ voirPrive: true }).find(c => c.titre === 'Dr Martin').conv;
boite.marquer(convMedecin, { niveau: 'N3' });

const an = creerAnnuaire(boite);
const r1 = an.rafraichir();
check('rafraîchir : fiches créées depuis les messages', r1.crees >= 5, r1);
check('… deuxième passage : rien de nouveau (incrémental)', an.rafraichir().crees === 0);
const liste = an.lister();
const paul = liste.filter(p => p.identifiants.some(i => i.valeur === 'paul@exemple.fr'));
check('même adresse (Gmail + Outlook, casse différente) = une seule fiche', paul.length === 1 && paul[0].reseaux.includes('gmail') && paul[0].reseaux.includes('outlook'), paul);
const paulTel = liste.filter(p => p.identifiants.some(i => i.valeur === '+33612345678'));
check('même numéro (SMS « 06… » + WhatsApp « +33 6… ») = une seule fiche', paulTel.length === 1 && paulTel[0].reseaux.includes('sms') && paulTel[0].reseaux.includes('whatsapp'), paulTel);
check('Paul (mail) et Paul (numéro) : PAS fusionnés seuls (rien ne relie le mail au numéro)', paul[0].id !== paulTel[0].id);
const maman = liste.filter(p => p.nom === 'Maman');
check('Maman WhatsApp (2 messages) : une fiche ; Maman Signal : une autre (nom seul, autre réseau)', maman.length === 2 && maman.some(p => p.messages === 2), maman);
check('L’utilisateur lui-même n’a pas de fiche', !liste.some(p => p.identifiants.some(i => i.valeur === 'proprio@exemple.fr')));
const sugg = an.suggestions();
check('fusion PROPOSÉE pour les deux « Maman » (même nom)', sugg.some(s => s.a.nom === 'Maman' && s.b.nom === 'Maman' && /même nom/.test(s.raison)), sugg.map(s => [s.a.nom, s.b.nom, s.raison]));
check('Léa et Lea (deux id Discord différents) : deux fiches, fusion proposée (même nom sans accent)', liste.filter(p => /^L[ée]a$/.test(p.nom)).length === 2 && sugg.some(s => /^L[ée]a$/.test(s.a.nom) && /^L[ée]a$/.test(s.b.nom)));

check('fiche nommée par un numéro (WhatsApp sans nom) : prend le vrai nom vu ensuite', (() => { boite.ajouter([{ reseau: 'whatsapp', compte: 'tel', conversation: 'num', de: { nom: '+33 7 11 22 33 44' }, date: il(9), texte: 'Salut' }]); an.rafraichir(); boite.ajouter([{ reseau: 'sms', compte: 'tel', conversation: '+33711223344', de: { nom: 'Julie', id: '07 11 22 33 44' }, date: il(8), texte: 'C’est Julie' }]); an.rafraichir(); return an.lister().some(p => p.nom === 'Julie' && p.reseaux.length === 2); })());
// 3. Fiche et historique.
const f = an.fiche(paulTel[0].id);
check('fiche : historique des échanges (SMS + WhatsApp), du plus récent au plus ancien', f.messages.length === 2 && f.messages[0].reseau === 'whatsapp' && f.conversations.length === 2, f.messages);
const fm = an.fiche(paul[0].id);
check('fiche : les réponses de l’utilisateur dans ces conversations font partie de l’historique', fm.messages.some(m => m.moi && m.extrait === 'Oui !'), fm.messages);
const medecin = an.lister().find(p => p.identifiants.some(i => i.valeur === 'user77') || p.nom === '[personne privée]');
check('fiche dont tous les messages sont N3 : masquée dans la liste sans « voir le privé »', medecin && medecin.nom === '[personne privée]' && medecin.identifiants.length === 0, medecin);
check('… et dans la fiche (aucun message, aucune note)', (x => x.personne.prive_masque && x.messages.length === 0)(an.fiche(medecin.id)));
check('… une recherche par nom ne la révèle pas', an.lister({ q: 'Martin' }).length === 0);
check('… « voir le privé » : nom et messages visibles, et c’est journalisé', (x => x.personne.nom === 'Dr Martin' && /analyse/.test(x.messages[0]?.extrait || ''))(an.fiche(medecin.id, { voirPrive: true })) && boite.journal(5).some(j => j.action === 'voir_prive_personne'));
check('recherche par numéro ou nom', an.lister({ q: '0612' }).length === 0 && an.lister({ q: '+336123' }).some(p => p.id === paulTel[0].id) && an.lister({ q: 'dupont' }).some(p => p.id === paul[0].id));
check('lien depuis un message : expéditeur → fiche', an.deExpediteur('sms', 'Paul', '06 12 34 56 78') === paulTel[0].id && an.deExpediteur('gmail', 'Moi', 'proprio@exemple.fr') === null);

// 4. Gestes de l’utilisateur.
let e1 = null; try { an.ajouterIdentifiant(paul[0].id, { type: 'tel', valeur: '06 12 34 56 78' }); } catch (e) { e1 = e; }
check('ajouter à une fiche un numéro déjà sur une autre : refusé + fusion proposée (jamais automatique)', e1?.code === 'doublon' && an.suggestions().some(s => [s.a.id, s.b.id].includes(paul[0].id) && [s.a.id, s.b.id].includes(paulTel[0].id)), e1?.message);
const garde = an.fusionner(paul[0].id, paulTel[0].id);
const pf = an.fiche(garde);
check('fusion par l’utilisateur : une fiche, tous les identifiants et tout l’historique', pf.personne.identifiants.some(i => i.valeur === '+33612345678') && pf.personne.identifiants.some(i => i.valeur === 'paul@exemple.fr') && pf.messages.filter(m => !m.moi).length === 4 && an.fiche(paulTel[0].id) === null, pf.personne);
check('… les nouveaux messages de ce numéro vont sur la fiche gardée', (() => { boite.ajouter([{ reseau: 'sms', compte: 'tel', conversation: '+33612345678', de: { nom: 'Paul', id: '0612345678' }, date: il(1), texte: 'Nouveau numéro de Paul ?' }]); return an.deExpediteur('sms', 'Paul', '0612345678') === garde; })());
const [m1, m2] = an.lister().filter(p => p.nom === 'Maman');
an.ecarter(m1.id, m2.id);
check('« ce ne sont pas les mêmes » : proposition retirée et pas reproposée', !an.suggestions().some(s => s.a.nom === 'Maman' && s.b.nom === 'Maman') && (an.rafraichir(), !an.suggestions().some(s => s.a.nom === 'Maman' && s.b.nom === 'Maman')));
an.modifier(garde, { notes: 'Ami du club, joue au foot le dimanche.', projets: ['cours-robotique'], nom: 'Paul Dupont' });
check('notes, projets liés et nom modifiables', (x => x.notes === 'Ami du club, joue au foot le dimanche.' && x.projets[0] === 'cours-robotique' && x.nom === 'Paul Dupont')(an.fiche(garde).personne));
let e2 = null; try { an.modifier(garde, { notes: 'son mot de passe : sk\u002dant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }); } catch (e) { e2 = e; }
check('jamais de secret dans les notes : refusé', e2?.code === 'secret', e2?.message);
const nv = an.creer({ nom: 'Plombier' });
an.ajouterIdentifiant(nv, { type: 'mail', valeur: 'Contact@Plomberie.fr' });
check('fiche créée à la main + identifiant normalisé', an.fiche(nv).personne.identifiants[0].valeur === 'contact@plomberie.fr');
an.modifier(nv, { niveau: 'N3' });
check('niveau N3 posé à la main : fiche masquée', an.lister().find(p => p.id === nv).prive_masque === true);

// 5. Routes : compte principal seulement, écritures par la route.
const sortie = {};
const json = (res, code, o) => { sortie.code = code; sortie.o = o; };
const routes = createRoutesPersonnes({ boite: () => boite, json, readBody: async r => r.body || {} });
const appel = async (method, chemin, U = { id: 'proprio' }, body) => { await routes({ method, body, headers: {} }, {}, new URL('http://x' + chemin), U); return { ...sortie }; };
check('route : refusée à un autre compte', (await appel('GET', '/api/personnes', { id: 'autre' })).code === 403);
check('route : refusée sans session (agent)', (await appel('GET', '/api/personnes', null)).code === 403);
const lr = await appel('GET', '/api/personnes');
check('route : liste + nombre de propositions', lr.code === 200 && lr.o.personnes.length >= 5 && typeof lr.o.suggestions === 'number', lr.o);
check('route : fiche', (await appel('GET', `/api/personnes/${garde}`)).o.personne.nom === 'Paul Dupont');
check('route : lien expéditeur', (await appel('GET', `/api/personnes/de?reseau=gmail&nom=${encodeURIComponent('Paul Dupont')}&id=paul%40exemple.fr`)).o.id === garde);
check('route : doublon → 409', (await appel('POST', `/api/personnes/${nv}/identifiants`, { id: 'proprio' }, { type: 'mail', valeur: 'paul@exemple.fr' })).code === 409);
check('route : fiche inconnue → 404', (await appel('GET', '/api/personnes/99999')).code === 404);

console.log(`\n${ok} OK, ${ko} échec(s)`);
boite.fermer();
process.exit(ko ? 1 : 0);
