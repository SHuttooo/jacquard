# Atelier médias de Jacquard : passerelle + FFmpeg (Quick Sync par VA-API), whisper.cpp, auto-editor, libvips, ImageMagick,
# rembg, OCRmyPDF. Versions épinglées ; modèles téléchargés à la construction (aucun accès réseau en fonctionnement).
FROM python:3.12.16-slim-trixie AS whisper
RUN apt-get update && apt-get install -y --no-install-recommends build-essential cmake git ca-certificates && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 --branch v1.9.6 https://github.com/ggml-org/whisper.cpp /w \
 && cmake -S /w -B /w/build -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=ON -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF \
 && cmake --build /w/build -j4 --config Release --target whisper-cli

FROM python:3.12.16-slim-trixie
RUN sed -i 's/^Components: main$/Components: main non-free non-free-firmware/' /etc/apt/sources.list.d/debian.sources \
 && apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg intel-media-va-driver-non-free vainfo libvips-tools imagemagick librsvg2-bin \
    ocrmypdf tesseract-ocr-fra tesseract-ocr-eng ghostscript fonts-dejavu-core fonts-noto-core curl ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && (command -v magick || ln -s /usr/bin/convert /usr/local/bin/magick)
COPY --from=whisper /w/build/bin/whisper-cli /usr/local/bin/whisper-cli
RUN pip install --no-cache-dir "rembg[cpu,cli]==2.0.88" "onnxruntime==1.32.0" "auto-editor==31.11.0"
RUN mkdir -p /modeles/rembg \
 && curl -fsSL -o /modeles/ggml-small-q5_1.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin \
 && curl -fsSL -o /modeles/rembg/u2net.onnx https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net.onnx \
 && chmod -R a+rX /modeles
RUN useradd -u 1000 -m atelier && mkdir -p /travail && chown atelier /travail
ENV U2NET_HOME=/modeles/rembg TZ=Europe/Paris PYTHONUNBUFFERED=1
COPY passerelle.py /srv/passerelle.py
USER atelier
EXPOSE 8790
HEALTHCHECK --interval=60s --timeout=5s CMD python3 -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8790/sante',timeout=4)"
CMD ["python3", "/srv/passerelle.py"]
