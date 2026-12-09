#!/usr/bin/env bash
# Tauri's vendored DMG bundler (bundle_dmg.sh, a create-dmg fork regenerated
# under src-tauri/target/*/bundle/dmg/ on every build) copies the app icon to
# .VolumeIcon.icns inside the mounted volume but never sets the Finder
# "invisible" attribute on it (it only sets the custom-icon type, SetFile -c
# icnC). Dotfiles are hidden by naming convention, but that convention is
# bypassed the moment "Show hidden files" is toggled on in Finder, so the
# file becomes visible. This script runs after `tauri build`, re-mounts each
# built DMG read-write, sets the invisible bit explicitly, and recompresses.
# Tauri has no setting for the volume icon, so the disk's own icon
# (src-tauri/icons/dmg-volume.icns) replaces the app icon here as well.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VOLUME_ICON="$REPO_ROOT/src-tauri/icons/dmg-volume.icns"
shopt -s nullglob
# target/release/bundle for a plain build, target/<triple>/release/bundle with --target.
DMGS=("$REPO_ROOT"/src-tauri/target/{,*/}release/bundle/dmg/*.dmg)
shopt -u nullglob

if [[ ${#DMGS[@]} -eq 0 ]]; then
  echo "fix-dmg-volicon: nessun .dmg trovato sotto src-tauri/target/, niente da fare."
  exit 0
fi

for dmg in "${DMGS[@]}"; do
  echo "fix-dmg-volicon: elaboro $dmg"
  work_dir="$(mktemp -d)"
  rw_dmg="$work_dir/rw.dmg"
  mount_point="$work_dir/mnt"

  hdiutil convert "$dmg" -format UDRW -o "$rw_dmg" -quiet
  mkdir -p "$mount_point"
  hdiutil attach "$rw_dmg" -mountpoint "$mount_point" -nobrowse -quiet -owners on

  if [[ -e "$mount_point/.VolumeIcon.icns" ]]; then
    cp "$VOLUME_ICON" "$mount_point/.VolumeIcon.icns"
    SetFile -c icnC "$mount_point/.VolumeIcon.icns"
    SetFile -a V "$mount_point/.VolumeIcon.icns"
  fi
  if [[ -d "$mount_point/.background" ]]; then
    SetFile -a V "$mount_point/.background"
    for bg in "$mount_point/.background"/*; do
      [[ -e "$bg" ]] && SetFile -a V "$bg"
    done
  fi

  hdiutil detach "$mount_point" -quiet
  rm -f "$dmg"
  hdiutil convert "$rw_dmg" -format UDZO -imagekey zlib-level=9 -o "$dmg" -quiet
  rm -rf "$work_dir"
  echo "fix-dmg-volicon: fatto $dmg"
done
