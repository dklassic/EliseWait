#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# != 1 ]]; then
  echo "usage: $0 OUTPUT" >&2
  exit 2
fi
if [[ -z "${ELISE_RELEASE_DIR:-}" ]]; then
  mkdir -p target
  ELISE_RELEASE_DIR=$(mktemp -d target/native-release.XXXXXXXX)
  trap 'rm -rf "$ELISE_RELEASE_DIR"' EXIT
  ./scripts/build-release-data.sh "$ELISE_RELEASE_DIR"
fi
node --input-type=module -e 'import {stageSorting} from "./scripts/mobile-sorting.mjs"; await stageSorting(process.argv[1], process.argv[2]);' "${ELISE_RELEASE_DIR:-dist}" "$1"
