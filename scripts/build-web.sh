#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build --locked --release -p trash-web --target wasm32-unknown-unknown
mkdir -p target
scratch=$(mktemp -d "target/guide-web.XXXXXXXX")
trap 'rm -rf "$scratch"' EXIT
stage="$scratch/site"
mkdir -p "$stage/pkg" "$stage/data"
cp -R crates/trash-web/static/. "$stage/"
wasm-bindgen --target web --no-typescript --out-dir "$stage/pkg" target/wasm32-unknown-unknown/release/trash_web.wasm
./scripts/build-release-data.sh "$stage"
if [[ "${1:-}" == "--cloudflare" ]]; then
  node cloudflare/build-index.mjs "$stage"
  node scripts/mobile-editions.mjs "$stage"
fi
python3 scripts/publish-web.py "$stage"
