#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
sorting=${1:?sorting asset directory required}
export ELISE_EDITION_DIR="${ELISE_EDITION_DIR:-$PWD/dist/editions}"

mkdir -p target
fixture=$(mktemp -d "$PWD/target/edition-storage.XXXXXX")
volume="$fixture/mount"
mounted=false
cleanup() {
  if "$mounted"; then
    diskutil eject "$volume" || return
  fi
  if [[ -f "$image" ]]; then unlink "$image"; fi
  if [[ -d "$volume" ]]; then rmdir "$volume"; fi
  rmdir "$fixture"
}
image="$fixture/volume.asif"
trap cleanup EXIT

if diskutil image create blank --help >/dev/null 2>&1; then
  diskutil image create blank --size 64m --fs APFS --volumeName EliseWaitStorageFixture "$image"
  diskutil image attach --nobrowse --mountPoint "$volume" "$image"
else
  image="$fixture/volume.dmg"
  mkdir "$volume"
  hdiutil create -size 64m -fs APFS -volname EliseWaitStorageFixture -type UDIF "$image"
  hdiutil attach -nobrowse -mountpoint "$volume" "$image"
fi
mounted=true
ELISE_STORAGE_TEST_VOLUME="$volume" scripts/test-swift-binding.sh "$sorting"
