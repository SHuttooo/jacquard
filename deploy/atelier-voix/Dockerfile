# Atelier « voix » de Jacquard (01/12/2026) : synthèse vocale locale Piper (licence MIT), voix françaises, processeur seul.
# Sert au résumé audio des carnets (dialogue à deux voix), à la lecture à voix haute et à la narration des vidéos.
# Aucun Internet en fonctionnement (réseau interne nas_bac), aucun dossier monté : texte en entrée, WAV en sortie.
# Les voix sont téléchargées UNE fois, à la construction, depuis le dépôt officiel des voix Piper (rhasspy/piper-voices).
FROM python:3.12-slim-bookworm

RUN apt-get update && apt-get install -y --no-install-recommends tini ca-certificates && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv /opt/piper && /opt/piper/bin/pip install --no-cache-dir "piper-tts==1.3.0"

# Voix françaises : upmc (deux locuteurs, Jessica et Pierre : le dialogue), siwis (femme), tom (homme).
RUN mkdir -p /voix && cd /voix && for v in fr_FR-upmc-medium fr_FR-siwis-medium fr_FR-tom-medium; do \
      /opt/piper/bin/python -m piper.download_voices --download-dir /voix "$v" || exit 1; done && ls -la /voix

COPY serveur.py /opt/voix/serveur.py
RUN useradd -u 1000 -m -d /home/voix voix
USER voix
ENV HOME=/tmp
EXPOSE 7801
ENTRYPOINT ["tini", "--"]
CMD ["/opt/piper/bin/python", "/opt/voix/serveur.py"]
