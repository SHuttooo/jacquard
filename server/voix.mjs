// Voix de Jacquard (01/12/2026, audit NotebookLM) : résumé audio à deux voix, lecture à voix haute, narration des vidéos.
// La synthèse est faite par l'atelier « voix » (Piper, sur le NAS, sans Internet : deploy/atelier-voix) ; l'assemblage
// (silences, volume normalisé, chapitres, mp3) par FFmpeg dans le conteneur de Jacquard. Rien ne sort du NAS.
//
// Formats de travail (écrits par l'agent) :
//   - « nom.podcast.md » : dialogue, une réplique par ligne « A: … » / « B: … » ; « ## Titre » = chapitre ; en-tête YAML
//     facultatif : titre, voix_a / voix_b (« upmc:1 » Pierre, « upmc:0 » Jessica, « tom », « siwis »), vitesse.
//   - tout autre « .md » : lu par une seule voix (titres, listes et paragraphes ; code, tableaux et images sautés).
//   - « nom.diapos.yaml » / « .diapos.md » vers mp4 : chaque diapo rendue en image, ses notes lues, le tout monté (video.mjs).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import YAML from 'yaml';

export const URL_VOIX = () => (process.env.JACQUARD_VOIX_URL || 'http://atelier-voix:7801').replace(/\/+$/, '');
export const VOIX_DEFAUT = { A: { voix: 'upmc', locuteur: 1 }, B: { voix: 'upmc', locuteur: 0 }, seule: { voix: 'upmc', locuteur: 1 } };
const MAX_REPLIQUES = 400, MAX_CARACTERES = 60000;

export async function santeVoix() {
  try { const r = await fetch(`${URL_VOIX()}/sante`, { signal: AbortSignal.timeout(4000) }); const j = await r.json(); return { ok: !!j.ok, voix: j.voix || {} }; }
  catch (e) { return { ok: false, erreur: e.message }; }
}

/** « upmc:1 » → { voix, locuteur }. */
export function lireVoix(v, defaut) {
  const m = String(v ?? '').trim().toLowerCase().match(/^(upmc|siwis|tom)(?::([01]))?$/);
  return m ? { voix: m[1], locuteur: Number(m[2] || 0) } : defaut;
}

/** Markdown d'un podcast → { titre, vitesse, repliques: [{ qui: 'A'|'B', texte, chapitre? }] }. Pur. */
export function lirePodcast(md) {
  const t = String(md ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const m = t.match(/^---\n([\s\S]*?)\n---\n/);
  let meta = {}; try { meta = m ? YAML.parse(m[1]) || {} : {}; } catch {}
  const voix = { A: lireVoix(meta.voix_a, VOIX_DEFAUT.A), B: lireVoix(meta.voix_b, VOIX_DEFAUT.B) };
  const repliques = []; let chapitre = null;
  for (const l of (m ? t.slice(m[0].length) : t).split('\n')) {
    const h = l.match(/^#{1,3}\s+(.+)$/); if (h) { chapitre = h[1].trim(); continue; }
    const r = l.match(/^\s*\**\s*([AB])\s*\**\s*[:：]\s*(.+)$/i);
    if (r) { repliques.push({ qui: r[1].toUpperCase(), texte: nettoyer(r[2]), ...(chapitre ? { chapitre } : {}) }); chapitre = null; continue; }
    if (l.trim() && repliques.length) repliques.at(-1).texte += ` ${nettoyer(l)}`; // suite de la réplique sur la ligne suivante
  }
  if (!repliques.length) throw new Error('podcast : aucune réplique « A: … » ou « B: … »');
  if (repliques.length > MAX_REPLIQUES) throw new Error(`podcast : ${MAX_REPLIQUES} répliques au plus`);
  return { titre: String(meta.titre || meta.title || 'Résumé audio'), vitesse: Math.min(Math.max(Number(meta.vitesse) || 1, 0.7), 1.4), voix, repliques };
}

// Texte à dire : sans syntaxe Markdown, citations [n] retirées (elles se lisent mal), sigles gardés.
export function nettoyer(s) {
  return String(s ?? '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\[\d+(?:[,–-]\s*\d+)*\]/g, '')
    .replace(/`([^`]*)`/g, '$1').replace(/\*\*|__|\*|_|~~|#+\s*/g, '').replace(/\$([^$]+)\$/g, '$1').replace(/\s+/g, ' ').replace(/\s+([.,])/g, '$1').trim();
}

/** Markdown ordinaire → répliques d'une seule voix (une par paragraphe ou titre). Pur. */
export function lireTexte(md) {
  const t = String(md ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '').replace(/```[\s\S]*?```/g, '');
  const blocs = t.split(/\n\s*\n/).map(b => b.split('\n').filter(l => !/^\s*\|/.test(l) && !/^\s*!\[/.test(l)).join(' ')).map(nettoyer).filter(Boolean);
  if (!blocs.length) throw new Error('rien à lire');
  return { titre: 'Lecture', vitesse: 1, voix: { A: VOIX_DEFAUT.seule }, repliques: blocs.map(texte => ({ qui: 'A', texte })) };
}

async function parler(texte, v, vitesse) {
  const r = await fetch(`${URL_VOIX()}/parler?voix=${v.voix}&locuteur=${v.locuteur}&vitesse=${vitesse}`, { method: 'POST', body: texte, headers: { 'content-type': 'text/plain; charset=utf-8' }, signal: AbortSignal.timeout(180000) });
  if (!r.ok) { let m = ''; try { m = (await r.json()).erreur; } catch {} throw new Error(`voix : ${m || r.status}`); }
  return Buffer.from(await r.arrayBuffer());
}

// Texte long → morceaux de phrases (l'atelier accepte 6000 caractères par appel).
const morceaux = (t, max = 1500) => { const out = []; let cur = ''; for (const p of t.split(/(?<=[.!?…])\s+/)) { if ((cur + ' ' + p).length > max && cur) { out.push(cur); cur = p; } else cur = cur ? `${cur} ${p}` : p; } if (cur) out.push(cur); return out; };

const ffmpeg = (args, dossier) => { const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd: dossier, timeout: 600000 }); if (r.status !== 0) throw new Error(`FFmpeg : ${String(r.stderr || '').slice(-600)}`); };
const duree = f => { const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }); return Number(r.stdout) || 0; };

/**
 * Répliques → fichier audio (mp3 par défaut), avec un silence entre les répliques et des chapitres.
 * Rend { donnees, duree, chapitres: [{ titre, debut }], pistes: [{ fichier, duree }] } (pistes : pour la vidéo).
 */
export async function synthetiser(script, { format = 'mp3' } = {}) {
  const total = script.repliques.reduce((n, r) => n + r.texte.length, 0);
  if (total > MAX_CARACTERES) throw new Error(`texte trop long pour l'audio (${MAX_CARACTERES} caractères au plus, ${total} ici)`);
  if (!(await santeVoix()).ok) throw new Error('l’atelier voix (Piper) ne répond pas');
  const d = mkdtempSync(join(tmpdir(), 'jacquard-voix-'));
  try {
    const liste = [], chapitres = []; let t = 0, n = 0;
    ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=r=22050:cl=mono', '-t', '0.35', join(d, 'pause.wav')], d);
    for (const r of script.repliques) {
      const v = script.voix[r.qui] || script.voix.A;
      const parts = [];
      for (const m of morceaux(r.texte)) { const f = join(d, `r${String(++n).padStart(4, '0')}.wav`); writeFileSync(f, await parler(m, v, script.vitesse)); parts.push(f); }
      if (r.chapitre) chapitres.push({ titre: r.chapitre, debut: t });
      let dr = 0; for (const f of parts) { liste.push(`file '${f}'`); dr += duree(f); }
      liste.push(`file '${join(d, 'pause.wav')}'`); dr += 0.35;
      t += dr;
    }
    writeFileSync(join(d, 'liste.txt'), liste.join('\n'));
    ffmpeg(['-f', 'concat', '-safe', '0', '-i', 'liste.txt', '-c', 'copy', 'brut.wav'], d);
    const meta = [';FFMETADATA1', `title=${script.titre.replace(/[=;#\\\n]/g, ' ')}`, 'artist=Jacquard'];
    chapitres.forEach((c, i) => { const fin = chapitres[i + 1]?.debut ?? t; meta.push('[CHAPTER]', 'TIMEBASE=1/1000', `START=${Math.round(c.debut * 1000)}`, `END=${Math.round(fin * 1000)}`, `title=${c.titre.replace(/[=;#\\\n]/g, ' ')}`); });
    writeFileSync(join(d, 'meta.txt'), meta.join('\n'));
    const codec = format === 'wav' ? ['-c:a', 'pcm_s16le'] : format === 'm4a' ? ['-c:a', 'aac', '-b:a', '96k'] : ['-c:a', 'libmp3lame', '-b:a', '96k'];
    ffmpeg(['-i', 'brut.wav', '-i', 'meta.txt', '-map_metadata', '1', '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-ar', '44100', ...codec, `sortie.${format}`], d);
    return { donnees: readFileSync(join(d, `sortie.${format}`)), duree: t, chapitres };
  } finally { try { rmSync(d, { recursive: true, force: true }); } catch {} }
}

/**
 * Résumé vidéo : diapos (images PNG, dans l'ordre) + texte dit pour chacune → mp4 (H.264 + AAC), sous-titres intégrés
 * (piste mov_text, activable dans le lecteur). Une diapo sans texte reste 3 secondes à l'écran.
 */
export async function videoNarree(images, textes, { titre = 'Résumé vidéo', voix = VOIX_DEFAUT.seule, vitesse = 1 } = {}) {
  if (!images.length) throw new Error('vidéo : aucune diapo');
  const d = mkdtempSync(join(tmpdir(), 'jacquard-video-'));
  try {
    const segments = [], srt = []; let t = 0;
    for (let i = 0; i < images.length; i++) {
      const img = join(d, `d${i}.png`); writeFileSync(img, images[i]);
      const texte = nettoyer(textes[i] || '');
      const seg = join(d, `s${i}.mp4`);
      const filtre = ['-vf', 'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:white,format=yuv420p', '-r', '25'];
      let dur = 3;
      if (texte) {
        const a = await synthetiser({ titre, vitesse, voix: { A: voix }, repliques: [{ qui: 'A', texte }] }, { format: 'wav' });
        const wav = join(d, `a${i}.wav`); writeFileSync(wav, a.donnees); dur = a.duree + 0.6;
        ffmpeg(['-loop', '1', '-i', img, '-i', wav, '-t', dur.toFixed(2), ...filtre, '-c:v', 'libx264', '-tune', 'stillimage', '-preset', 'veryfast', '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '1', seg], d);
        const fmt = s => new Date(s * 1000).toISOString().slice(11, 23).replace('.', ',');
        srt.push(`${srt.length + 1}\n${fmt(t)} --> ${fmt(t + dur - 0.3)}\n${texte}\n`);
      } else {
        ffmpeg(['-loop', '1', '-i', img, '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', String(dur), ...filtre, '-c:v', 'libx264', '-tune', 'stillimage', '-preset', 'veryfast', '-c:a', 'aac', '-b:a', '128k', '-ac', '1', seg], d);
      }
      segments.push(`file '${seg}'`); t += dur;
    }
    writeFileSync(join(d, 'liste.txt'), segments.join('\n'));
    writeFileSync(join(d, 'sous-titres.srt'), srt.join('\n'));
    ffmpeg(['-f', 'concat', '-safe', '0', '-i', 'liste.txt', ...(srt.length ? ['-i', 'sous-titres.srt', '-map', '0', '-map', '1', '-c:s', 'mov_text', '-metadata:s:s:0', 'language=fra'] : []), '-c:v', 'copy', '-c:a', 'copy', '-metadata', `title=${titre.replace(/[\n]/g, ' ')}`, '-movflags', '+faststart', 'video.mp4'], d);
    return { donnees: readFileSync(join(d, 'video.mp4')), duree: t, diapos: images.length };
  } finally { try { rmSync(d, { recursive: true, force: true }); } catch {} }
}
