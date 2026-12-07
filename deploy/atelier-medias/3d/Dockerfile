# Atelier 3D : Blender 4.5 LTS sans écran (archive officielle épinglée), build123d, CadQuery, OpenSCAD. Ouvrier sans réseau sortant.
# build123d et CadQuery demandent des versions différentes d'OCP : un environnement Python chacun.
FROM python:3.12.16-slim-trixie
RUN apt-get update && apt-get install -y --no-install-recommends openscad curl xz-utils ca-certificates \
    libxi6 libxxf86vm1 libxfixes3 libxrender1 libxkbcommon0 libsm6 libgl1 libegl1 libglu1-mesa libxext6 libx11-6 libgomp1 \
 && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL https://download.blender.org/release/Blender4.5/blender-4.5.17-linux-x64.tar.xz | tar -xJ -C /opt \
 && ln -s /opt/blender-4.5.17-linux-x64/blender /usr/local/bin/blender
RUN python3 -m venv /opt/b123d && /opt/b123d/bin/pip install --no-cache-dir "build123d==0.13.0"
RUN python3 -m venv /opt/cq && /opt/cq/bin/pip install --no-cache-dir "cadquery==2.8.0"
RUN useradd -u 1000 -m atelier && mkdir -p /travail
COPY ouvrier.py cao.py apercu_stl.py blender_cadre.py /srv/
ENV OUVRIER_PERMIS=/opt/b123d/bin/python,/opt/cq/bin/python,blender,openscad
WORKDIR /travail
CMD ["python3", "/srv/ouvrier.py"]
