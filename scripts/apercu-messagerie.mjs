#!/usr/bin/env node
// Aperçu autonome de la page Messagerie (06/12), SANS serveur ni navigateur local : fabrique preview/messagerie-apercu/
// avec la vraie interface (web/boite.js, web/style.css, web/themes.css copiés tels quels) et une fausse API en mémoire
// nourrie par la boîte d'EXEMPLE du serveur (remplirDemo, « Voir un exemple ») : aucune donnée réelle, jamais.
// Les réponses sont produites par les vraies routes (createRoutesBoite, ?demo=1), donc au format exact de l'API.
//   node scripts/apercu-messagerie.mjs        → preview/messagerie-apercu/{index.html, boite.js, notifs-messages.js, style.css, themes.css, donnees.js}
// index.html est versionné ; les autres fichiers sont régénérés (et ignorés par git).
// Médias (07/12) : medias/ (photo, GIF animé, PDF d'exemple passés par la vraie route /api/boite/media).
// Notifications (07/12) : quelques nouveautés d'exemple déjà là (Instagram, récapitulatif des mails automatiques), puis
// « Simuler un nouveau mail » rejoue la vraie route /api/boite/notifs/simuler (boîte d'exemple) enregistrée ici.
import { mkdirSync, copyFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRoutesBoite } from '../server/messages-routes.mjs';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');
const SORTIE = join(RACINE, 'preview', 'messagerie-apercu');

export async function reponsesExemple(maintenant = new Date()) {
  const tmp = mkdtempSync(join(tmpdir(), 'jacquard-apercu-'));
  let dernier = null, corps = {};
  const routes = createRoutesBoite({ dossierArchive: join(tmp, 'archive'), fichierIndex: join(tmp, 'boite.db'), dossierCles: join(tmp, 'cles'),
    db: null, owns: () => true, readBody: async () => corps, json: (res, code, obj) => { dernier = { code, obj }; }, maintenant: () => maintenant, discordActif: () => false });
  const appeler = async (chemin, method = 'GET', body = {}) => { dernier = null; corps = body; await routes({ method, headers: {} }, {}, new URL(`http://apercu${chemin}`), { id: 'proprio' }); if (!dernier || dernier.code !== 200) throw new Error(`${chemin} : ${dernier?.code} ${JSON.stringify(dernier?.obj)}`); return dernier.obj; };
  const lire = chemin => appeler(chemin);
  // Nouveautés déjà là avant le clic (le fil « Quoi de neuf » n'est pas vide à l'ouverture).
  await appeler('/api/boite/notifs/simuler', 'POST', { genre: 'instagram' });
  await appeler('/api/boite/notifs/simuler', 'POST', { genre: 'auto' });
  const notifs = await lire('/api/boite/notifs?demo=1');
  const boite = await lire('/api/boite?demo=1&limite=500');
  const conversations = {};
  for (const c of boite.conversations) conversations[c.conv] = await lire(`/api/boite/conversation/${c.conv}?demo=1`);
  const lectures = await lire('/api/boite/lectures-ia?demo=1').catch(() => ({ acces: [], lectures: [], niveaux: {} }));
  // Médias (07/12) : chaque pièce jointe affichable passe par la VRAIE route /api/boite/media (type vérifié sur les octets) ;
  // ce qu'elle refuse (l'« exécutable » d'exemple) n'est pas copié du tout.
  const medias = {}, fichiers = {};
  const EXT = { 'image/png': 'png', 'image/gif': 'gif', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/webm': 'webm', 'application/pdf': 'pdf' };
  for (const c of Object.values(conversations)) for (const m of c.messages) for (const p of m.pieces_jointes || []) {
    if (!p.sha256 || medias[p.sha256]) continue;
    const res = { writeHead(code, h) { this.code = code; this.h = h; }, end(o) { this.o = o; } };
    dernier = null; await routes({ method: 'GET', headers: {} }, res, new URL(`http://apercu/api/boite/media/${p.sha256}?demo=1`), { id: 'proprio' });
    if (res.code !== 200 || !EXT[res.h?.['content-type']]) continue;
    const chemin = `medias/${p.sha256.slice(0, 16)}.${EXT[res.h['content-type']]}`;
    medias[p.sha256] = chemin; fichiers[chemin] = Buffer.from(res.o);
  }
  const gifs = (await lire('/api/boite/gifs?demo=1')).gifs.filter(g => medias[g.id.slice(2)]);
  // « Simuler un nouveau mail » : la notification créée, la ligne de la liste et la conversation à ouvrir.
  const sim = await appeler('/api/boite/notifs/simuler', 'POST', { genre: 'mail' });
  const notif = (sim.notifs || [])[0];
  if (!notif?.conv) throw new Error('simulation du mail : aucune notification créée');
  const apres = await lire('/api/boite?demo=1&limite=500');
  const simulation = { notif, ligne: apres.conversations.find(c => c.conv === notif.conv), conversation: await lire(`/api/boite/conversation/${notif.conv}?demo=1`) };
  try { routes.fermer?.(); } catch {}
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  return { genere_le: maintenant.toISOString(), boite, conversations, lectures, notifs, simulation, medias, gifs, fichiers };
}

// Garde-fou avant publication : uniquement la boîte d'exemple (compte « exemple »), aucun jeton, aucune adresse réelle.
export function verifierExemple(d) {
  const ennuis = [];
  for (const c of d.boite.conversations) if (c.compte !== 'exemple') ennuis.push(`conversation hors exemple : ${c.titre}`);
  if ((d.boite.comptes_gmail || []).length || (d.boite.comptes_mail || []).length || (d.boite.imports || []).length) ennuis.push('comptes ou imports réels présents');
  const texte = JSON.stringify(d);
  for (const [nom, re] of [['adresse gmail', /@gmail\.com/i], ['jeton', /\b(?:ya29\.|EAA[A-Za-z0-9]{20}|xox[bp]-|gh\u0070_)[\w.-]+/], ['nom de famille', /nom-de-famille/i]])
    if (re.test(texte)) ennuis.push(`${nom} trouvé dans les données`);
  return ennuis;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { fichiers, ...d } = await reponsesExemple();
  const ennuis = verifierExemple(d);
  if (ennuis.length) { console.error('Refus : ' + ennuis.join(' ; ')); process.exit(1); }
  mkdirSync(SORTIE, { recursive: true });
  for (const f of ['boite.js', 'relire-mail.js', 'notifs-messages.js', 'style.css', 'themes.css']) copyFileSync(join(RACINE, 'web', f), join(SORTIE, f));
  // Médias d'exemple (fabriqués, aucun vrai fichier). Le PDF s'ouvre dans la visionneuse du navigateur (Jacquard : pdf.js).
  mkdirSync(join(SORTIE, 'medias'), { recursive: true });
  for (const [chemin, o] of Object.entries(fichiers)) writeFileSync(join(SORTIE, chemin), o);
  writeFileSync(join(SORTIE, 'donnees.js'), `// Généré par scripts/apercu-messagerie.mjs : boîte d'EXEMPLE seulement.\nexport const DONNEES = ${JSON.stringify(d)};\n`);
  console.log(`Aperçu prêt : ${SORTIE} (${d.boite.conversations.length} conversations d'exemple)`);
}
