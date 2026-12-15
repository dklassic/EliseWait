#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
test -f dist/editions/current.json
ELISE_RELEASE_DIR="$PWD/dist" ./scripts/build-mobile-sorting.sh target/native-contract-sorting
ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" ELISE_EDITION_DIR="$PWD/dist/editions" \
  cargo test --locked -p trash-mobile --tests -- --include-ignored
node --test tests/mobile-sorting.test.mjs tests/native-calendar.test.mjs cloudflare/editions.test.mjs cloudflare/native-reminders.test.mjs
