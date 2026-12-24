#!/usr/bin/env bash
# Builds a static llama-server and puts it where Tauri's externalBin expects it:
# src-tauri/binaries/llama-server-<target-triple>.
# Usage: scripts/build-llama-server.sh [target-triple]   (default: this machine)
# macOS uses the GPU (Metal); Windows and Linux use the CPU only: a GPU build
# would need drivers the user may not have, and would not start without them.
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
  x86_64-unknown-linux-gnu | aarch64-unknown-linux-gnu | x86_64-pc-windows-msvc) ARCHS=() ;;
  *) echo "unsupported target: $TARGET" >&2; exit 1 ;;
esac

if [ ! -d "$SRC/.git" ]; then
  git clone --depth 1 --branch "$TAG" https://github.com/ggml-org/llama.cpp "$SRC"
fi
if [[ "$(git -C "$SRC" rev-parse HEAD)" != "$COMMIT"* ]]; then
  echo "llama.cpp checkout is not $TAG ($COMMIT)" >&2
  exit 1
fi

mkdir -p "$OUT"

# Source paths end up in the binary's error messages: keep this machine's folders out.
# shortcut: not on Windows, MSVC has no documented flag for it; upgrade if it gets one.
MAP="-ffile-prefix-map=$SRC=llama.cpp"
case "$TARGET" in
  *windows*) FLAGS=() ;;
  *) FLAGS=("-DCMAKE_C_FLAGS=$MAP" "-DCMAKE_CXX_FLAGS=$MAP" "-DCMAKE_OBJC_FLAGS=$MAP" "-DCMAKE_ASM_FLAGS=$MAP") ;;
esac

if [ "${#ARCHS[@]}" -eq 0 ]; then
  build="$SRC/build-$TARGET"
  # No OpenMP and a static C runtime: nothing to install on the user's machine.
  cmake -S "$SRC" -B "$build" -DCMAKE_BUILD_TYPE=Release ${FLAGS[@]+"${FLAGS[@]}"} \
    -DCMAKE_POLICY_DEFAULT_CMP0091=NEW -DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded \
    -DBUILD_SHARED_LIBS=OFF -DGGML_OPENMP=OFF \
    -DGGML_NATIVE=OFF -DLLAMA_OPENSSL=OFF -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF
  cmake --build "$build" --config Release --target llama-server -j "${NUMBER_OF_PROCESSORS:-$(getconf _NPROCESSORS_ONLN)}"
  case "$TARGET" in
    *windows*) bin="$build/bin/Release/llama-server.exe" dest="$OUT/llama-server-$TARGET.exe" ;;
    *) bin="$build/bin/llama-server" dest="$OUT/llama-server-$TARGET" ;;
  esac
  cp "$bin" "$dest"
  "$dest" --version
  echo "built $dest"
  exit 0
fi

BINS=()
for arch in "${ARCHS[@]}"; do
  build="$SRC/build-$arch"
  # GGML_NATIVE=OFF: -mcpu=native breaks the x86_64 cross build and would make
  # the shipped binary depend on the build machine's CPU.
  cmake -S "$SRC" -B "$build" -DCMAKE_BUILD_TYPE=Release ${FLAGS[@]+"${FLAGS[@]}"} \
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
