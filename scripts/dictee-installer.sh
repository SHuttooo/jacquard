#!/bin/sh
# Installe la dictée rapide : whisper.cpp compilé pour Vulkan (carte graphique AMD/Intel/NVIDIA) dans tools/whisper-vulkan/,
# et le modèle large-v3-turbo q8_0 dans tools/whisper/.
# Linux (Ubuntu) : ./scripts/dictee-installer.sh   (sudo pour les paquets de compilation)
# Windows        : scripts\dictee-installer.cmd    (passe par MSYS2, qui appelle ce même script)
set -e
cd "$(dirname "$0")/.."
VERSION=v1.9.6
SRC=tools/whisper-src
mkdir -p tools/whisper tools/whisper-vulkan
CXXFLAGS_EXTRA=""

case "$(uname -s)" in
  MINGW*|MSYS*)
    WINDOWS=1
    export PATH="/ucrt64/bin:$PATH"
    echo "Paquets MSYS2 (gcc, cmake, ninja, Vulkan, shaderc)…"
    pacman -S --noconfirm --needed git mingw-w64-ucrt-x86_64-gcc mingw-w64-ucrt-x86_64-cmake mingw-w64-ucrt-x86_64-ninja \
      mingw-w64-ucrt-x86_64-vulkan-devel mingw-w64-ucrt-x86_64-shaderc mingw-w64-ucrt-x86_64-spirv-headers
    # Les en-têtes Vulkan de MSYS2 peuvent être trop anciens pour ggml : on prend ceux de Khronos.
    [ -d tools/vulkan-headers ] || git clone --depth 1 https://github.com/KhronosGroup/Vulkan-Headers tools/vulkan-headers
    CXXFLAGS_EXTRA="-I$(pwd)/tools/vulkan-headers/include"
    GEN="-G Ninja"
    ;;
  *)
    WINDOWS=0
    if ! command -v glslc >/dev/null 2>&1 || ! command -v cmake >/dev/null 2>&1; then
      echo "Paquets de compilation (cmake, Vulkan, glslc)…"
      sudo apt-get update
      sudo apt-get install -y build-essential cmake git curl libvulkan-dev glslc mesa-vulkan-drivers vulkan-tools
    fi
    GEN=""
    ;;
esac

[ -d "$SRC" ] || git clone --depth 1 --branch "$VERSION" https://github.com/ggml-org/whisper.cpp "$SRC"
# shellcheck disable=SC2086
cmake -S "$SRC" -B "$SRC/build-vulkan" $GEN -DCMAKE_BUILD_TYPE=Release -DGGML_VULKAN=ON -DWHISPER_BUILD_TESTS=OFF \
  -DBUILD_SHARED_LIBS=OFF -DWHISPER_SDL2=OFF -DCMAKE_CXX_FLAGS="$CXXFLAGS_EXTRA"
cmake --build "$SRC/build-vulkan" -j "$(nproc)" --target whisper-server whisper-cli

if [ "$WINDOWS" = 1 ]; then
  cp "$SRC/build-vulkan/bin/whisper-server.exe" "$SRC/build-vulkan/bin/whisper-cli.exe" tools/whisper-vulkan/
  for d in libgcc_s_seh-1.dll libwinpthread-1.dll libstdc++-6.dll libgomp-1.dll; do cp "/ucrt64/bin/$d" tools/whisper-vulkan/; done
else
  cp "$SRC/build-vulkan/bin/whisper-server" "$SRC/build-vulkan/bin/whisper-cli" tools/whisper-vulkan/
fi

M=tools/whisper/ggml-large-v3-turbo-q8_0.bin
if [ ! -f "$M" ]; then
  echo "Modèle large-v3-turbo q8_0 (~830 Mo)…"
  curl -fL -o "$M.part" https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q8_0.bin && mv "$M.part" "$M"
fi
echo "Prêt. Lancer : scripts/dictee-serveur (.cmd sous Windows, .sh sous Linux)"
