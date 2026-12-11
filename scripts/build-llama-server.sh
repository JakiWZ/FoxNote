#!/usr/bin/env bash
# Builds a static llama-server and puts it where Tauri's externalBin expects it:
# src-tauri/binaries/llama-server-<target-triple>.
# Usage: scripts/build-llama-server.sh [aarch64-apple-darwin|x86_64-apple-darwin|universal-apple-darwin]
set -euo pipefail

TAG=b13034
COMMIT=04a0341
TARGET="${1:-$(rustc --print host-tuple)}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/src-tauri/target/llama.cpp-$TAG"
OUT="$ROOT/src-tauri/binaries"

case "$TARGET" in
  aarch64-apple-darwin) ARCHS=(arm64) ;;
  x86_64-apple-darwin) ARCHS=(x86_64) ;;
  universal-apple-darwin) ARCHS=(arm64 x86_64) ;;
  *) echo "unsupported target: $TARGET" >&2; exit 1 ;;
esac

if [ ! -d "$SRC/.git" ]; then
  git clone --depth 1 --branch "$TAG" https://github.com/ggml-org/llama.cpp "$SRC"
fi
if [[ "$(git -C "$SRC" rev-parse HEAD)" != "$COMMIT"* ]]; then
  echo "llama.cpp checkout is not $TAG ($COMMIT)" >&2
  exit 1
fi

BINS=()
mkdir -p "$OUT"
for arch in "${ARCHS[@]}"; do
  build="$SRC/build-$arch"
  # GGML_NATIVE=OFF: -mcpu=native breaks the x86_64 cross build and would make
  # the shipped binary depend on the build machine's CPU.
  cmake -S "$SRC" -B "$build" -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_OSX_ARCHITECTURES="$arch" \
    -DBUILD_SHARED_LIBS=OFF -DGGML_METAL=ON -DGGML_METAL_EMBED_LIBRARY=ON \
    -DGGML_NATIVE=OFF -DLLAMA_OPENSSL=OFF -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF
  cmake --build "$build" --target llama-server -j "$(sysctl -n hw.ncpu)"
  BINS+=("$build/bin/llama-server")
  # Tauri's universal build also looks up one sidecar per architecture.
  case "$arch" in arm64) triple=aarch64-apple-darwin ;; *) triple=x86_64-apple-darwin ;; esac
  cp "$build/bin/llama-server" "$OUT/llama-server-$triple"
done

if [ "${#BINS[@]}" -gt 1 ]; then
  lipo -create "${BINS[@]}" -output "$OUT/llama-server-$TARGET"
fi
echo "built $OUT/llama-server-$TARGET"
