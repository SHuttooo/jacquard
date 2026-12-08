// Rendu « comme l'appli » de la messagerie (v3, 06/12), SANS navigateur : fonctions pures de web/boite.js (séries,
// séparateurs, initiales) et rendu complet de chaque conversation d'exemple dans un faux DOM minimal (chaînes HTML).
// Données : la boîte d'exemple du serveur, par les vraies routes (scripts/apercu-messagerie.mjs), jamais de vraies données.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decouperFil, memeSerie, initiales, jourDe, teinte, renderBoite } from '../web/boite.js';
import { reponsesExemple, verifierExemple } from '../scripts/apercu-messagerie.mjs';

const T0 = new Date('2026-12-06T15:00:00Z');
const msg = (de, min, x = {}) => ({ de: { nom: de }, moi: de === 'Moi', date: new Date(T0.getTime() - min * 60e3).toISOString(), texte: 't', ...x });

test('séries : même auteur, même jour, ≤ 10 min ; début et fin de série', () => {
  const l = [msg('Papa', 30), msg('Papa', 29), msg('Papa', 10), msg('Moi', 9), msg('Moi', 8)];
  assert.equal(memeSerie(l[0], l[1]), true);
  assert.equal(memeSerie(l[1], l[2]), false); // 19 min d'écart
  const d = decouperFil(l, { maintenant: T0 }).filter(x => x.type === 'msg').map(x => `${x.debut ? 'D' : '-'}${x.fin ? 'F' : '-'}`);
  assert.deepEqual(d, ['D-', '-F', 'DF', 'D-', '-F']);
});

test('séparateurs : un par jour (« Aujourd’hui », « Hier ») ; Instagram : aussi après 1 h de silence', () => {
  const l = [msg('Inès', 26 * 60), msg('Inès', 90), msg('Moi', 10)];
  const j = decouperFil(l, { maintenant: T0 }).filter(x => x.type === 'jour').map(x => x.texte);
  assert.deepEqual(j, ['Hier', 'Aujourd’hui']);
  const i = decouperFil(l, { theme: 'instagram', maintenant: T0 }).filter(x => x.type === 'jour').map(x => x.texte);
  assert.equal(i.length, 3);
  assert.match(i[0], /^Hier \d\d:\d\d$/);
  assert.equal(jourDe('2026-11-20T10:00:00Z', T0), '20 novembre');
});

test('initiales et couleur d’auteur stables', () => {
  assert.equal(initiales('Club robotique #general'), 'CR');
  assert.equal(initiales('Thomas'), 'T');
  assert.equal(initiales('+33600000000'), '3');
  assert.equal(teinte('Léa'), teinte('Léa'));
});

// ---------- Faux DOM : assez pour exécuter renderBoite et lire le HTML produit ----------
function fauxDom() {
  const els = new Map();
  const el = sel => {
    if (!els.has(sel)) els.set(sel, new Proxy({ innerHTML: '', value: '', style: {}, dataset: {}, isConnected: true, scrollTop: 0, scrollHeight: 0, clientHeight: 0,
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {}, querySelector: s => el(`${sel} ${s}`), querySelectorAll: () => [], focus() {}, click() {}, requestSubmit() {} },
    { get: (o, k) => (k in o ? o[k] : undefined), set: (o, k, x) => { o[k] = x; return true; } }));
    return els.get(sel);
  };
  const v = el('vue');
  v.querySelector = s => el(s);
  return { v, html: s => el(s).innerHTML };
}
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.history ??= { state: null, replaceState() {} };
globalThis.document ??= { hidden: true };
globalThis.CSS ??= { escape: s => s };

let D;
const api = async chemin => {
  const u = new URL(chemin, 'http://x'), m = u.pathname.match(/^\/api\/boite\/conversation\/(\w+)$/);
  if (u.pathname === '/api/boite') return D.boite;
  if (m) { const c = D.conversations[m[1]]; return { ...c, brouillons: c.conversation.titre === 'Thomas' ? [{ id: 7, statut: 'en_attente', canal: 'whatsapp', destinataires: 'Thomas (WhatsApp)', texte: 'Oui, 14 h ça me va' }] : [] }; }
  throw new Error(`hors test : ${chemin}`);
};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function rendre(titre) {
  D ||= await reponsesExemple(T0);
  const c = D.boite.conversations.find(x => x.titre === titre);
  assert.ok(c, `conversation d'exemple « ${titre} »`);
  const { v, html } = fauxDom();
  await renderBoite(v, { api, esc, toast() {}, confirmer: async () => false, focus: c.conv, demanderAJacquard: async () => {} });
  v.isConnected = false; // arrête la minuterie de synchro de renderBoite (sinon le test ne se termine pas)
  return { fil: html('#bx-fil'), page: v.innerHTML, comptes: html('#bx-comptes') };
}

test('données d’exemple : rien que la boîte « exemple », publiables', async () => {
  D ||= await reponsesExemple(T0);
  assert.deepEqual(verifierExemple(D), []);
  for (const t of ['Famille', 'Thomas', 'Inès', 'Club robotique #general', 'Sortie de dimanche : covoiturage']) assert.ok(D.boite.conversations.some(c => c.titre === t), t);
});

test('WhatsApp groupe : en-tête avatar + « n participants », séparateurs, bulles à série, nom coloré, heure et coches', async (t) => {
  // Horloge figée à T0 (date des exemples) : « Hier » / « Aujourd’hui » ne dépendent plus de l’heure du banc.
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const { fil, page } = await rendre('Famille');
  assert.match(fil, /class="bx-conv bx-theme-whatsapp bx-chat bx-groupe"/);
  assert.match(fil, /bx-av bx-av-tete/);
  assert.match(fil, /4 participants/);
  // Les exemples sont datés par rapport à maintenant : selon l’heure du banc, le séparateur dit « Hier », « Aujourd’hui », un jour de la semaine ou une date.
  assert.match(fil, /class="bx-jour" role="separator"><span>[^<]+<\/span>/);
  assert.match(fil, /class="bx-msg bx-debut[^"]*"/);
  assert.match(fil, /<a class="bx-auteur" href="#\/personnes\/de\/whatsapp\//);
  assert.match(fil, /class="bx-coches"/);
  assert.match(fil, /placeholder="Écrire un message"/);
  assert.match(page, /class="ac-page bx-page bx3 ac-ouvert"/, 'conversation ouverte : colonne Comptes réduite (CSS .bx3.ac-ouvert)');
  assert.match(fil, /class="bx-jour" role="separator"><span>(Hier|Aujourd’hui)<\/span>/, 'horloge figée : libellés relatifs à T0');
});

test('outils de Jacquard dans le menu « ⋯ » de l’en-tête, plus de barre d’actions', async () => {
  const { fil } = await rendre('Famille');
  assert.doesNotMatch(fil, /bx-actions/);
  const menu = fil.match(/<details class="bx-menu bx-conv-menu"[\s\S]*?<\/details>/)?.[0] || '';
  for (const x of ['id="bx-niveau"', 'data-etat="ignore"', 'id="bx-moi"', 'Fiche de ']) assert.ok(menu.includes(x), x);
});

test('brouillon : bulle « brouillon » à moi en bas du fil, Copier / Décliner (pas d’Envoyer hors Gmail)', async () => {
  const { fil } = await rendre('Thomas');
  const b = fil.match(/<div class="bx-msg bx-moi bx-debut bx-fin bx-brouillon-l[\s\S]*?<\/div><\/div><\/div>/)?.[0] || '';
  assert.match(b, /ms-brouillon" data-env="7"/);
  assert.match(b, /à valider/);
  assert.match(b, /data-dec="copie"/);
  assert.doesNotMatch(b, /data-dec="envoyer"/);
  assert.ok(fil.indexOf('bx-brouillon-l') > fil.lastIndexOf('class="ms-corps"') - 400, 'après les messages');
});

test('ligne IA discrète au-dessus de la saisie, champ arrondi et bouton rond', async () => {
  const { fil } = await rendre('Thomas');
  assert.ok(fil.indexOf('id="bx-ia"') < fil.indexOf('id="bx-rep"'));
  assert.match(fil, /Jacquard ne lit pas cette conversation/);
  assert.match(fil, /data-jacquard/);
  assert.match(fil, /class="bx-saisie"><textarea id="bx-texte" rows="1"/);
  assert.match(fil, /class="bx-envoyer"[^>]*aria-label="Envoyer"/);
});

test('Instagram : thème, avatar à gauche de la dernière bulle d’une série, saisie « Votre message… »', async () => {
  const { fil } = await rendre('Inès');
  assert.match(fil, /bx-theme-instagram/);
  assert.match(fil, /<div class="bx-msg bx-debut"[^>]*><span class="bx-av-vide"/);
  assert.match(fil, /bx-fin"[^>]*><span class="bx-av"/);
  assert.match(fil, /placeholder="Votre message…"/);
});

test('Discord : « # salon », lignes groupées (avatar seulement en début de série), mention en surbrillance', async () => {
  const { fil } = await rendre('Club robotique #general');
  assert.match(fil, /<span class="bx-diese" aria-hidden="true">#<\/span>general/);
  assert.match(fil, /Club robotique/);
  assert.match(fil, /<span class="bx-mention">@Léa<\/span>/);
  assert.match(fil, /bx-heure-survol/);
  assert.match(fil, /placeholder="Envoyer un message dans #general"/);
});

test('Gmail : mise en page mail (en-tête expéditeur, date), saisie « Répondre à… » et « citer »', async () => {
  const { fil } = await rendre('Sortie de dimanche : covoiturage');
  assert.match(fil, /bx-theme-gmail bx-mail/);
  assert.match(fil, /class="bx-msg-tete"><b class="bx-auteur">Club de randonnée/);
  assert.match(fil, /id="bx-citer"/);
});

test('message piégé : texte échappé, lien désarmé, alerte dans la bulle', async () => {
  const { fil } = await rendre('Inconnu');
  assert.match(fil, /bx-theme-sms/);
  assert.match(fil, /class="bx-alerte-suspect"/);
  assert.match(fil, /<button type="button" class="bx-lien" data-lien="https:\/\/exemple-pirate\.invalid/);
  assert.doesNotMatch(fil, /<a [^>]*href="https?:/);
});

test('colonne Comptes : pastilles d’initiales pour la barre réduite, « Tout voir » et « + » gardés', async () => {
  const { comptes } = await rendre('Famille');
  assert.match(comptes, /class="bx-compte-ini" style="--c:#25d366"/);
  assert.match(comptes, /data-tout[^>]*><span class="bx-compte-ini" aria-hidden="true">≡/);
  assert.match(comptes, /data-ajouter[^>]*><span class="bx-compte-ini" aria-hidden="true">\+/);
});
