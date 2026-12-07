# Atelier « documents » de Jacquard (lot A, docs/bureautique.md) : Pandoc, Typst, LibreOffice sans écran, MarkItDown.
# Image officielle Pandoc épinglée (Debian 12) + Typst officiel copié depuis son image épinglée. Aucun accès Internet en
# fonctionnement (réseau interne nas_bac), aucun dossier monté : octets en entrée, octets en sortie (serveur.py).
FROM ghcr.io/typst/typst:0.15.1 AS typst
FROM pandoc/minimal:3.14.0.0-debian

# LibreOffice sans interface (Writer, Calc, Impress), polices métriquement compatibles avec Office (Carlito = Calibri,
# Caladea = Cambria, Liberation = Arial/Times/Courier), poppler (PDF → PNG pour la vérification), Python pour l'API.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui \
      fonts-crosextra-carlito fonts-crosextra-caladea fonts-liberation2 fonts-dejavu-core fonts-noto-core \
      poppler-utils python3 python3-venv ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*

COPY --from=typst /bin/typst /usr/local/bin/typst

# LaTeX (01/12/2026, demande de l’utilisateur) : TeX Live de Debian 12, sans Internet ni téléchargement de paquets à la volée.
# Base + recommandés (hyperref, geometry, booktabs, xcolor…), français (babel-french), sciences (siunitx…), TikZ.
# Compilation par latexmk, toujours avec -no-shell-escape (aucune commande système depuis un .tex).
RUN apt-get update \
 && apt-get install -y --no-install-recommends texlive-latex-base texlive-latex-recommended texlive-fonts-recommended \
      texlive-lang-french texlive-science texlive-pictures lmodern latexmk \
 && rm -rf /var/lib/apt/lists/*

# MarkItDown (Microsoft, MIT) : relire PDF / docx / pptx / xlsx en Markdown. Versions épinglées.
RUN python3 -m venv /opt/mid && /opt/mid/bin/pip install --no-cache-dir "markitdown[pdf,docx,pptx,xlsx]==0.1.9" && /opt/mid/bin/markitdown --help >/dev/null

# Modèles de référence sobres (les sorties docx / pptx en prennent la mise en forme).
RUN mkdir -p /modeles && pandoc -o /modeles/reference.docx --print-default-data-file reference.docx \
 && pandoc -o /modeles/reference.pptx --print-default-data-file reference.pptx
COPY modeles/ /modeles/
COPY serveur.py /opt/atelier/serveur.py

RUN useradd -u 1000 -m -d /home/atelier atelier
USER atelier
ENV HOME=/tmp LANG=C.UTF-8 TYPST_FONT_PATHS=/usr/share/fonts
EXPOSE 7800
ENTRYPOINT ["tini", "--"]
CMD ["python3", "/opt/atelier/serveur.py"]
