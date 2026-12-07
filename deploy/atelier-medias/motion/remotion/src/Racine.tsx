import React from 'react';
import { Composition } from 'remotion';
import Animation from './Composition';

// Taille, durée et images par seconde viennent des props (props.json écrit par la passerelle).
export const Racine: React.FC = () => (
  <Composition
    id="Animation"
    component={Animation as React.FC<Record<string, unknown>>}
    durationInFrames={120}
    fps={30}
    width={1920}
    height={1080}
    defaultProps={{ texte: 'Titre', duree_s: 4, largeur: 1920, hauteur: 1080, fps: 30 }}
    calculateMetadata={({ props }) => {
      const p = props as { duree_s?: number; largeur?: number; hauteur?: number; fps?: number };
      const fps = p.fps || 30;
      return { durationInFrames: Math.max(1, Math.round((p.duree_s || 4) * fps)), fps, width: p.largeur || 1920, height: p.hauteur || 1080 };
    }}
  />
);
