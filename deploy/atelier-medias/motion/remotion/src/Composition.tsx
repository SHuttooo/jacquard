// Modèle par défaut « Titre animé » : lettres qui arrivent en ressort, barre d'accent, sous-titre en fondu, sortie douce.
// Props : texte, sous_titre, couleur_fond, couleur_texte, couleur_accent, style (« sombre » | « clair »).
import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';

type Props = { texte?: string; sous_titre?: string; couleur_fond?: string; couleur_texte?: string; couleur_accent?: string; style?: string };

const Titre: React.FC<Props> = ({ texte = 'Titre', sous_titre, couleur_fond, couleur_texte, couleur_accent, style }) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const clair = style === 'clair';
  const fond = couleur_fond || (clair ? '#f4f5f7' : '#0f1420');
  const encre = couleur_texte || (clair ? '#141821' : '#f2f4f8');
  const accent = couleur_accent || '#3d7bfd';
  const base = Math.min(width, height);
  const lettres = Array.from(texte);
  const sortie = interpolate(frame, [durationInFrames - Math.round(fps * 0.5), durationInFrames], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const barre = spring({ frame: frame - lettres.length * 2, fps, config: { damping: 200 } });
  const sous = interpolate(frame, [lettres.length * 2 + 8, lettres.length * 2 + 26], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const derive = interpolate(frame, [0, durationInFrames], [0, -base * 0.02]);
  return (
    <AbsoluteFill style={{ background: `radial-gradient(circle at 30% 20%, ${accent}33, transparent 55%), ${fond}`, justifyContent: 'center', alignItems: 'center', opacity: sortie, fontFamily: 'DejaVu Sans, sans-serif' }}>
      <div style={{ transform: `translateY(${derive}px)`, textAlign: 'center', padding: base * 0.06 }}>
        <div style={{ fontSize: base * (lettres.length > 24 ? 0.07 : 0.11), fontWeight: 800, color: encre, letterSpacing: -base * 0.002, lineHeight: 1.05 }}>
          {lettres.map((c, i) => {
            const s = spring({ frame: frame - i * 2, fps, config: { damping: 14, stiffness: 140 } });
            return <span key={i} style={{ display: 'inline-block', whiteSpace: 'pre', opacity: s, transform: `translateY(${(1 - s) * base * 0.08}px) scale(${0.7 + 0.3 * s})` }}>{c}</span>;
          })}
        </div>
        <div style={{ height: base * 0.012, width: `${barre * 60}%`, margin: `${base * 0.03}px auto`, background: accent, borderRadius: base }} />
        {sous_titre ? <div style={{ fontSize: base * 0.045, color: encre, opacity: sous * 0.85, transform: `translateY(${(1 - sous) * 20}px)` }}>{sous_titre}</div> : null}
      </div>
    </AbsoluteFill>
  );
};
export default Titre;
