// Outils MCP de l'atelier médias (lots B, C, D du 30/11/2026). Un outil par geste, nommé comme l’utilisateur le dirait.
// Tous passent par la même action serveur (/api/agent/atelier, server/atelier-medias.mjs) : garde, entrées lues dans le projet,
// calcul dans les conteneurs de l'atelier (sans Internet), sorties écrites dans le projet et ouvertes dans l'aperçu.
// Différés par défaut (mcp-socle) : le socle de l'agent n'en garde qu'une ligne par capacité (catalogue du prompt).

const CHEMINS = { type: 'array', items: { type: 'string' }, description: 'fichiers d’entrée, chemins relatifs au dossier du projet (dans l’ordre voulu)' };
const COMMUNS = {
  dossier_sortie: { type: 'string', description: 'dossier du projet où écrire le résultat (défaut : à côté du premier fichier, sinon atelier/)' },
  afficher: { type: 'boolean', description: 'ouvrir le résultat dans l’aperçu de l’utilisateur (oui par défaut)' },
  travail: { type: 'string', description: 'id d’un travail long rendu plus tôt par cet outil : attend un peu et range son résultat (les autres paramètres sont ignorés)' },
};
const LONG = { nuit: { type: 'boolean', description: 'rendu long : le lancer la nuit (23 h – 7 h) ; le résultat est rangé seul dans le projet' } };
const QUALITE = { type: 'string', enum: ['legere', 'normale', 'haute'], description: 'legere = rapide et petit (essai), normale (défaut), haute' };

export const NOMS_OUTILS_ATELIER = ['pdf_operation', 'diagramme', 'video_monter', 'sous_titrer', 'image_traiter', 'animation_rendre', 'modele_3d'];

export function outilsAtelier(callLong) {
  const run = name => async a => { const r = await callLong('atelier', { ...a, outil: name }); if (r?.error) throw new Error(r.error + (r.journal ? `\nJournal de l'atelier :\n${r.journal}` : '')); return r; };
  return [
    {
      name: 'pdf_operation',
      description: "Opérations sur des PDF existants (Stirling-PDF et OCRmyPDF, sur le NAS) : fusionner, découper, extraire ou supprimer des pages, compresser, pivoter, filigrane, numéroter les pages, OCR (rendre un scan cherchable), PDF → images, images → PDF, infos. Le résultat est écrit dans le projet (jamais d'écrasement) et s'ouvre dans l'aperçu. Pour CRÉER un PDF à partir d'un texte, c'est convertir_document. Exemples : { action: 'fusionner', fichiers: ['cv.pdf', 'lettre.pdf'] } ; { action: 'ocr', fichiers: ['scan.pdf'] } ; { action: 'extraire_pages', fichiers: ['cours.pdf'], pages: '3-5,8' } ; { action: 'compresser', fichiers: ['rapport.pdf'], niveau: 4 }.",
      inputSchema: { type: 'object', properties: {
        action: { type: 'string', description: 'opération à faire', enum: ['fusionner', 'decouper', 'extraire_pages', 'supprimer_pages', 'compresser', 'pivoter', 'filigrane', 'numeroter', 'ocr', 'en_images', 'depuis_images', 'infos'] },
        fichiers: CHEMINS,
        pages: { type: 'string', description: "pages (1 = première) : « 3 », « 2-5 », « 1,4,7-9 » ; pour decouper : pages après lesquelles couper" },
        angle: { type: 'number', description: 'pivoter : 90, 180 ou 270' },
        texte: { type: 'string', description: 'filigrane : le texte' },
        niveau: { type: 'number', description: 'compresser : 1 (léger) à 9 (fort), défaut 3' },
        langues: { type: 'string', description: 'ocr : langues tesseract, défaut fra+eng' },
        dpi: { type: 'number', description: 'en_images : résolution, défaut 150' },
        ...COMMUNS,
      }, required: ['action'] },
      run: run('pdf_operation'),
    },
    {
      name: 'diagramme',
      description: "Dessine un diagramme écrit en texte (Kroki, sur le NAS) : Mermaid (flowchart, séquence, Gantt, classes, états, mindmap), D2, Graphviz, PlantUML, C4, BPMN, Excalidraw, Vega-Lite… Rend un SVG (pour les documents) et un PNG (pour l'aperçu), plus la source. Pour un schéma d'architecture, un organigramme, un planning, un graphe d'états de robot. Exemple : { langage: 'mermaid', nom: 'architecture', source: 'flowchart LR\\n  PC[PC] -->|SSH| NAS[(NAS)]\\n  NAS --> Jacquard' }. Erreur de syntaxe = message de Kroki : corrige la source et recommence.",
      inputSchema: { type: 'object', properties: {
        langage: { type: 'string', description: 'mermaid (défaut), d2, graphviz, plantuml, c4plantuml, bpmn, excalidraw, vegalite, nomnoml, erd, ditaa…' },
        source: { type: 'string', description: 'le texte du diagramme' },
        fichier: { type: 'string', description: 'ou un fichier du projet qui contient la source (.mmd, .d2, .dot, .puml…)' },
        nom: { type: 'string', description: 'nom des fichiers produits (défaut : diagramme)' },
        format: { type: 'string', enum: ['svg+png', 'svg', 'svg+pdf', 'svg+png+pdf'], description: 'défaut svg+png' },
        largeur: { type: 'number', description: 'largeur du PNG en pixels (défaut 1600)' },
        ...COMMUNS,
      } },
      run: run('diagramme'),
    },
    {
      name: 'video_monter',
      description: "Montage vidéo simple (FFmpeg avec accélération Quick Sync du NAS, auto-editor) : couper un passage, assembler plusieurs vidéos, convertir (mp4, webm, gif), redimensionner, compresser, normaliser le son, extraire l'audio (mp3), accélérer ou ralentir, enlever les silences, incruster un texte, ajouter une musique de fond, extraire une vignette, infos. Exemples : { action: 'couper', fichiers: ['cours.mp4'], debut: '00:01:10', fin: '00:03:00' } ; { action: 'assembler', fichiers: ['intro.mp4', 'demo.mp4'] } ; { action: 'enlever_silences', fichiers: ['oral.mp4'] } ; { action: 'convertir', fichiers: ['demo.mp4'], format: 'gif', largeur: 480 }. Pour des sous-titres : sous_titrer.",
      inputSchema: { type: 'object', properties: {
        action: { type: 'string', description: 'opération à faire', enum: ['couper', 'assembler', 'convertir', 'redimensionner', 'compresser', 'normaliser_son', 'extraire_audio', 'vitesse', 'enlever_silences', 'incruster_texte', 'ajouter_musique', 'vignette', 'infos'] },
        fichiers: CHEMINS,
        debut: { type: 'string', description: 'couper, vignette : secondes ou HH:MM:SS' },
        fin: { type: 'string', description: 'couper : secondes ou HH:MM:SS' },
        taille: { type: 'string', description: "redimensionner, assembler : LARGEURxHAUTEUR (ex. 1280x720 ; 1280x-1 garde les proportions)" },
        format: { type: 'string', enum: ['mp4', 'webm', 'gif'], description: 'convertir : format voulu' },
        largeur: { type: 'number', description: 'gif : largeur (défaut 480)' },
        facteur: { type: 'number', description: 'vitesse : 0.25 à 4 (2 = deux fois plus vite)' },
        texte: { type: 'string', description: 'incruster_texte : le texte (bandeau en bas)' },
        volume: { type: 'number', description: 'ajouter_musique : volume de la musique, 0 à 1 (défaut 0.25) ; fichiers = [vidéo, musique]' },
        marge: { type: 'string', description: "enlever_silences : marge gardée autour de la parole (défaut « 0.2s »)" },
        qualite: QUALITE,
        ...LONG, ...COMMUNS,
      }, required: ['action'] },
      run: run('video_monter'),
    },
    {
      name: 'sous_titrer',
      description: "Transcrit la parole d'une vidéo ou d'un audio (whisper.cpp, modèle small, sur le NAS, sans rien envoyer dehors) : fichiers .srt, .vtt et .txt ; avec incruster: true, rend aussi la vidéo avec les sous-titres gravés. Compter environ la durée de la vidéo pour la transcription. Exemple : { fichier: 'oral.mp4', langue: 'fr', incruster: true }. Vidéo de plus de 10 min : nuit: true ou attends avec travail.",
      inputSchema: { type: 'object', properties: {
        fichier: { type: 'string', description: 'la vidéo ou l’audio, chemin relatif au dossier du projet' },
        langue: { type: 'string', description: 'fr (défaut), en, es, de… ou auto' },
        incruster: { type: 'boolean', description: 'graver les sous-titres dans une copie de la vidéo' },
        qualite: QUALITE,
        ...LONG, ...COMMUNS,
      }, required: ['fichier'] },
      run: run('sous_titrer'),
    },
    {
      name: 'image_traiter',
      description: "Traitement d'images sur le NAS (libvips, ImageMagick, rembg) : retirer le fond (détourage automatique, PNG transparent), redimensionner, recadrer, convertir (png, jpg, webp, avif, tif, pdf), compresser, pivoter, filigrane texte, miniature (recadrage intelligent), mosaïque de plusieurs images, infos, ou options ImageMagick libres (magick). Pour CRÉER une image nouvelle, c'est generer_image. Exemples : { action: 'retirer_fond', fichiers: ['photo.jpg'] } ; { action: 'redimensionner', fichiers: ['logo.png'], largeur: 512 } ; { action: 'convertir', fichiers: ['schema.png'], format: 'webp' } ; { action: 'magick', fichiers: ['a.png'], options: ['-colorspace', 'Gray'] }.",
      inputSchema: { type: 'object', properties: {
        action: { type: 'string', description: 'opération à faire', enum: ['retirer_fond', 'redimensionner', 'recadrer', 'convertir', 'compresser', 'pivoter', 'filigrane', 'miniature', 'mosaique', 'infos', 'magick'] },
        fichiers: CHEMINS,
        largeur: { type: 'number', description: 'redimensionner, recadrer, miniature : largeur en pixels' }, hauteur: { type: 'number', description: 'redimensionner, recadrer : hauteur en pixels' }, x: { type: 'number', description: 'recadrer : bord gauche' }, y: { type: 'number', description: 'recadrer : bord haut' },
        format: { type: 'string', description: 'png, jpg, webp, avif, tif, pdf…' },
        qualite: { type: 'number', description: 'compresser : 1 à 100 (défaut 80)' },
        angle: { type: 'number', description: 'pivoter : degrés (90, 180, 270…)' }, texte: { type: 'string', description: 'filigrane : le texte' }, taille: { type: 'number', description: 'filigrane : taille du texte' },
        grille: { type: 'string', description: "mosaique : colonnes x lignes (ex. « 2x2 », « x1 » = une ligne)" },
        modele: { type: 'string', enum: ['u2net', 'isnet-general-use', 'u2net_human_seg'], description: 'retirer_fond : modèle (défaut u2net)' },
        options: { type: 'array', items: { type: 'string' }, description: 'magick : options ImageMagick, sans fichiers ni URL' },
        ...COMMUNS,
      }, required: ['action'] },
      run: run('image_traiter'),
    },
    {
      name: 'animation_rendre',
      description: "Motion design par le code, rendu en MP4, GIF ou WebM sur le NAS. moteur remotion (défaut) : sans code, un titre animé prêt à l'emploi (texte, sous_titre, couleurs, cadre 16:9, 9:16 ou 1:1, durée) ; avec code, ton composant React (export default, hooks remotion : useCurrentFrame, spring, interpolate, AbsoluteFill ; pas d'import réseau ni de fichier). moteur manim : animation explicative (maths, robotique, apprentissage par renforcement), code = une classe Scene Manim. Quelques secondes à quelques minutes de rendu ; essai en qualite legere d'abord, long → nuit: true. Exemples : { texte: 'Jacquard', sous_titre: 'Ton assistant', duree_s: 4 } ; { moteur: 'manim', code: 'from manim import *\\nclass Titre(Scene):\\n    def construct(self):\\n        self.play(Write(Text(\"PPO\")))' }.",
      inputSchema: { type: 'object', properties: {
        moteur: { type: 'string', enum: ['remotion', 'manim'], description: 'remotion (défaut : titres, animations React) ou manim (explications scientifiques)' },
        texte: { type: 'string', description: 'remotion sans code : le titre' },
        sous_titre: { type: 'string', description: 'remotion sans code : ligne sous le titre' },
        duree_s: { type: 'number', description: 'remotion : durée en secondes (défaut 4, max 120)' },
        cadre: { type: 'string', enum: ['16:9', '9:16', '1:1', '4:5'], description: 'format de l’image (16:9 défaut ; 9:16 téléphone)' },
        style: { type: 'string', enum: ['sombre', 'clair'], description: 'remotion sans code : fond sombre (défaut) ou clair' },
        couleur_fond: { type: 'string', description: 'couleur CSS du fond (#0f1420…)' }, couleur_texte: { type: 'string', description: 'couleur CSS du texte' }, couleur_accent: { type: 'string', description: 'couleur CSS de la barre d’accent (#3d7bfd…)' },
        code: { type: 'string', description: 'remotion : composant TSX (export default) qui reçoit les props ; manim : script Python avec une classe Scene' },
        fichier: { type: 'string', description: 'ou un fichier du projet (.tsx ou .py) qui contient ce code' },
        format: { type: 'string', enum: ['mp4', 'gif', 'webm'], description: 'format de sortie (mp4 défaut)' },
        qualite: QUALITE,
        nom: { type: 'string', description: 'nom du fichier produit (défaut : animation)' },
        ...LONG, ...COMMUNS,
      } },
      run: run('animation_rendre'),
    },
    {
      name: 'modele_3d',
      description: "3D et CAO par le code, sur le NAS : build123d (défaut) ou CadQuery (pièces mécaniques, supports, boîtiers : STL et STEP pour l'impression ou la CAO), OpenSCAD, ou Blender sans écran (scène Python bpy : modèle, matériaux, rendu ; export glb). Rend toujours un aperçu PNG (rendu Cycles sur processeur) en plus des fichiers 3D. Le script build123d/CadQuery doit définir une variable resultat (la pièce). Unités : mm. Exemples : { code: 'from build123d import *\\nresultat = Box(40, 30, 10) - Cylinder(5, 10)', nom: 'support' } ; { moteur: 'openscad', code: 'difference(){cube(20,center=true);sphere(12);}' } ; { moteur: 'blender', code: 'import bpy\\nbpy.ops.mesh.primitive_monkey_add()' }. Gros rendu : nuit: true, ou sur le PC (skill blender-3d).",
      inputSchema: { type: 'object', properties: {
        moteur: { type: 'string', enum: ['build123d', 'cadquery', 'openscad', 'blender'], description: 'build123d (défaut), cadquery, openscad ou blender' },
        code: { type: 'string', description: 'le script (Python pour build123d, CadQuery et Blender ; OpenSCAD)' },
        fichier: { type: 'string', description: 'ou un fichier du projet (.py, .scad) qui contient ce script' },
        nom: { type: 'string', description: 'nom des fichiers produits (défaut : modele)' },
        formats: { type: 'string', description: 'stl, step, glb, obj, 3mf, blend, séparés par des virgules (défaut stl,step,glb)' },
        apercu: { type: 'boolean', description: 'rendre une image d’aperçu (oui par défaut)' },
        echantillons: { type: 'number', description: 'blender : échantillons Cycles de l’aperçu (défaut 32)' },
        ...LONG, ...COMMUNS,
      } },
      run: run('modele_3d'),
    },
  ];
}
