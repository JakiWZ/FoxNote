#!/usr/bin/env bash
# Installs the package just built on this Windows or Linux CI machine, asks the
# bundled AI a question through the app's own engine guard, and takes a picture
# of the open window. Meant for CI: it installs software.
set -euo pipefail

BUNDLE="$(cd "$(dirname "$0")/.." && pwd)/src-tauri/target/release/bundle"
OUT="${1:?output folder}"
mkdir -p "$OUT"
WORK="$(mktemp -d)"
PORT=18099
KEY=smoke-test-key

# The "light" model of the catalog in src-tauri/src/models.rs.
MODEL="$WORK/model.gguf"
curl -fsSL -o "$MODEL" https://huggingface.co/ggml-org/gemma-4-E2B-it-GGUF/resolve/main/gemma-4-E2B-it-Q4_0.gguf
echo "8e30dff3ac4c8434c49a7036fa15564bdbb6044e42bf04550bf1a096ad7e6a52  $MODEL" | sha256sum -c -
printf %s "$KEY" > "$WORK/key"

if [ "$RUNNER_OS" = Windows ]; then
  MSYS2_ARG_CONV_EXCL='*' "$(ls "$BUNDLE"/nsis/*-setup.exe)" /S
  APP="$(cygpath -u "$LOCALAPPDATA")/FoxNote/foxnote-app.exe"
  for _ in $(seq 30); do [ -f "$APP" ] && break; sleep 1; done
  MODEL="$(cygpath -w "$MODEL")" KEY_FILE="$(cygpath -w "$WORK/key")"
else
  sudo apt-get install -y "$BUNDLE"/deb/*.deb xvfb imagemagick
  APP=/usr/bin/foxnote-app KEY_FILE="$WORK/key"
fi
ls -l "$(dirname "$APP")" | grep -iE "foxnote|llama"

# Exactly what `engine::args` builds, or the guard refuses to start.
mkfifo "$WORK/stdin"
"$APP" --engine-guard -m "$MODEL" -c 16384 -ngl 99 -np 1 -cram 0 -fa on \
  -ctk q8_0 -ctv q8_0 --host 127.0.0.1 --port "$PORT" --api-key-file "$KEY_FILE" \
  --sleep-idle-seconds 300 --no-webui < "$WORK/stdin" &
exec 9> "$WORK/stdin"
health() { curl -fs -m 2 -H "Authorization: Bearer $KEY" "http://127.0.0.1:$PORT/health"; }
for _ in $(seq 120); do health && break; sleep 1; done
health
curl -fs -m 300 -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  "http://127.0.0.1:$PORT/v1/chat/completions" \
  -d '{"messages":[{"role":"user","content":"Rispondi solo con il numero: quanto fa 2+3?"}],"max_tokens":20,"chat_template_kwargs":{"enable_thinking":false}}' |
  tee "$OUT/reply.json"
grep -q 5 <(jq -r '.choices[0].message.content' "$OUT/reply.json")

# The app going away closes the guard's stdin: no engine may be left running.
exec 9>&-
sleep 5
if health; then echo "engine still running after the app closed" >&2; exit 1; fi

if [ "$RUNNER_OS" = Windows ]; then
  "$APP" &
  sleep 20
  powershell -NoProfile -Command "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; \$b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; \$i=New-Object Drawing.Bitmap \$b.Width,\$b.Height; [Drawing.Graphics]::FromImage(\$i).CopyFromScreen(0,0,0,0,\$i.Size); \$i.Save('$(cygpath -w "$OUT/window.png")')"
else
  # The AppImage, so both Linux packages get tried.
  chmod +x "$BUNDLE"/appimage/*.AppImage
  Xvfb :99 -screen 0 1280x820x24 &
  sleep 2
  DISPLAY=:99 APPIMAGE_EXTRACT_AND_RUN=1 "$(ls "$BUNDLE"/appimage/*.AppImage)" &
  sleep 20
  DISPLAY=:99 import -window root "$OUT/window.png"
fi
kill -0 $! || { echo "the app closed by itself" >&2; exit 1; }
kill $! || true
