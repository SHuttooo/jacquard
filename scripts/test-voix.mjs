// Voix de Jacquard (01/12/2026) : résumé audio à deux voix, lecture à voix haute, résumé vidéo.
//   A. Lecture des formats (pur) : podcast (répliques, chapitres, voix, suites de ligne), texte, nettoyage.
//   B. Lecteur audio dans un message.
//   C. Atelier voix réel (s'il répond, JACQUARD_VOIX_URL) : podcast → mp3 avec chapitres ; .md → mp3 ; diapos → mp4.
import { mkdtempSync, writeFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { lirePodcast, lireTexte, nettoyer, lireVoix, santeVoix } from '../server/voix.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 400)}` : ''); } };
const titre = t => console.log(`\n== ${t}`);
const base = realpathSync(mkdtempSync(join(tmpdir(), 'jacquard-voix-')));

titre('A. Formats');
{
  const p = lirePodcast('---\ntitre: Chapitre 3\nvoix_a: tom\nvitesse: 1.2\n---\n## Introduction\nA: Bonjour, on parle **asservissement** [2].\nB: Oui, et du `PID`.\n   Avec une suite de ligne.\n## Conclusion\n**A** : Merci !\n');
  vrai(p.titre === 'Chapitre 3' && p.vitesse === 1.2 && p.repliques.length === 3, 'titre, vitesse, trois répliques', JSON.stringify(p));
  vrai(p.voix.A.voix === 'tom' && p.voix.B.voix === 'upmc' && p.voix.B.locuteur === 0, 'voix choisies et voix par défaut');
  vrai(p.repliques[0].chapitre === 'Introduction' && p.repliques[2].chapitre === 'Conclusion' && !p.repliques[1].chapitre, 'chapitres attachés à la bonne réplique');
  vrai(p.repliques[0].texte === 'Bonjour, on parle asservissement.' && p.repliques[1].texte === 'Oui, et du PID. Avec une suite de ligne.', 'texte dit : sans Markdown ni citation, suite de ligne recollée', JSON.stringify(p.repliques.map(r => r.texte)));
  let msg = ''; try { lirePodcast('rien ici'); } catch (e) { msg = e.message; } vrai(/aucune réplique/.test(msg), 'podcast vide : message clair');
  const l = lireTexte('---\ntitre: x\n---\n# Titre\n\nPremier paragraphe.\n\n```js\ncode()\n```\n\n| a | b |\n|---|---|\n\n![img](a.png)\n\nDernier.');
  vrai(l.repliques.map(r => r.texte).join('|') === 'Titre|Premier paragraphe.|Dernier.', 'lecture : titres et paragraphes, sans code, tableau ni image', l.repliques.map(r => r.texte).join('|'));
  vrai(nettoyer('Voir [le site](https://x.fr) et $E=mc^2$ [3, 4]') === 'Voir le site et E=mc^2', 'nettoyage : liens, formules, citations');
  vrai(lireVoix('upmc:1', null)?.locuteur === 1 && lireVoix('inconnue', 'd') === 'd', 'voix « upmc:1 » ; voix inconnue → défaut');
}

titre('B. Lecteur audio dans un message');
{
  const { miseEnPage } = await import('../web/md-mise-en-page.js');
  const blocs = []; miseEnPage('![Résumé audio](revision/ch3.podcast.mp3)', { pid: 'p', dossier: '' }, h => { blocs.push(h); return `§${blocs.length - 1}§`; });
  vrai(/<audio src="\/api\/projects\/p\/brut\?chemin=revision%2Fch3\.podcast\.mp3" controls/.test(blocs[0] || '') && /<figcaption>Résumé audio<\/figcaption>/.test(blocs[0]), 'mp3 : lecteur intégré avec sa légende', blocs[0]);
}

titre('C. Atelier voix (rendu réel)');
if (!(await santeVoix()).ok) console.log('  (atelier voix injoignable : partie sautée)');
else {
  const { convertirFichier, genreDe } = await import('../server/bureautique.mjs');
  vrai(genreDe('ch3.podcast.md') === 'podcast', '.podcast.md : genre podcast');
  writeFileSync(join(base, 'ch3.podcast.md'), '---\ntitre: Essai\n---\n## Partie 1\nA: Bonjour, voici un court résumé.\nB: Merci. De quoi parle le chapitre ?\n## Partie 2\nA: De la stabilité des systèmes asservis.\n');
  const a = await convertirFichier(join(base, 'ch3.podcast.md'), 'mp3', { racines: [base] });
  writeFileSync(join(base, 'a.mp3'), a.donnees);
  const info = spawnSync('ffprobe', ['-v', 'error', '-show_chapters', '-show_entries', 'format=duration', '-of', 'json', join(base, 'a.mp3')], { encoding: 'utf8' });
  const j = JSON.parse(info.stdout || '{}');
  vrai(a.genre === 'audio' && Number(j.format?.duration) > 3 && Math.abs(Number(j.format.duration) - a.duree) < 2, 'mp3 produit, durée cohérente', `${j.format?.duration} / ${a.duree}`);
  vrai((j.chapters || []).length === 2 && j.chapters[1].tags?.title === 'Partie 2', 'deux chapitres dans le mp3', JSON.stringify(j.chapters));
  writeFileSync(join(base, 'note.md'), '# Note\n\nCeci est une lecture à voix haute.');
  const l = await convertirFichier(join(base, 'note.md'), 'mp3', { racines: [base] });
  vrai(l.genre === 'audio' && l.duree > 1, '.md lu à voix haute');
  writeFileSync(join(base, 'cours.diapos.md'), '# Asservissement\n## Résumé\n\nNotes : Voici le résumé du chapitre.\n\n---\n\n# Stabilité\n- marge de phase\n\nNotes : La marge de phase mesure la robustesse.\n');
  try {
    const v = await convertirFichier(join(base, 'cours.diapos.md'), 'mp4', { racines: [base] });
    writeFileSync(join(base, 'v.mp4'), v.donnees);
    const vi = JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-show_streams', '-show_entries', 'format=duration', '-of', 'json', join(base, 'v.mp4')], { encoding: 'utf8' }).stdout || '{}');
    const types = (vi.streams || []).map(s => s.codec_type).sort().join(',');
    vrai(v.genre === 'video' && types === 'audio,subtitle,video' && Number(vi.format?.duration) > 3, 'résumé vidéo : image, voix et sous-titres', `${types} ${vi.format?.duration}`);
  } catch (e) { vrai(false, 'résumé vidéo', e.message); }
}

console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
