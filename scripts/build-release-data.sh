#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
stage=${1:?staging directory required}
mkdir -p "$stage/data"
cargo run --quiet --locked -p trash-data -- validate
cp -R data/items "$stage/data/"
cp crates/trash-web/static/{arrival-models,location-boundaries}.json "$stage/"
python3 scripts/bundle.py "$stage"
