#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build --locked --release -p trash-web --target wasm32-unknown-unknown
mkdir -p target
scratch=$(mktemp -d "target/guide-web.XXXXXXXX")
trap 'rm -rf "$scratch"' EXIT
stage="$scratch/site"
mkdir -p "$stage/pkg" "$stage/data"
cargo run --quiet --locked -p trash-data -- validate "$stage/data/guide-bindings.json"
cp -R crates/trash-web/static/. "$stage/"
wasm-bindgen --target web --no-typescript --out-dir "$stage/pkg" target/wasm32-unknown-unknown/release/trash_web.wasm
cargo run --quiet --locked -p trash-data -- build-index "$stage/data/search.json"
cp -R data/items "$stage/data/"
python3 scripts/bundle.py "$stage"
