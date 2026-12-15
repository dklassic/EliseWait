#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/require-local-native.sh
generated=apps/ios/Generated
mkdir -p "$generated/Bindings" target
cargo build --locked --release -p trash-mobile --lib
cargo run --locked -p trash-mobile --features bindgen --bin mobile-bindgen -- generate \
  --library target/release/libtrash_mobile.dylib --language swift --no-format --out-dir "$generated/Bindings"
if [[ "${1:-}" == "--host-bindings" ]]; then
  exit
fi
xcodebuild -version
targets=(aarch64-apple-ios aarch64-apple-ios-sim)
rustup target add "${targets[@]}"
for platform in "${targets[@]}"; do
  cargo build --locked --release -p trash-mobile --lib --target "$platform"
done
scratch=$(mktemp -d "$PWD/target/swift-headers.XXXXXXXX")
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/headers"
cp "$generated/Bindings/TrashMobileFFI.h" "$scratch/headers/"
cp "$generated/Bindings/TrashMobileFFI.modulemap" "$scratch/headers/module.modulemap"
rm -f "$generated/Bindings/TrashMobileFFI.h" "$generated/Bindings/TrashMobileFFI.modulemap"
xcodebuild -create-xcframework \
  -library "$PWD/target/aarch64-apple-ios/release/libtrash_mobile.a" -headers "$scratch/headers" \
  -library "$PWD/target/aarch64-apple-ios-sim/release/libtrash_mobile.a" -headers "$scratch/headers" \
  -output "$scratch/TrashMobileFFI.xcframework"
rm -rf "$generated/TrashMobileFFI.xcframework" "$generated/sorting"
mv "$scratch/TrashMobileFFI.xcframework" "$generated/"
./scripts/build-mobile-sorting.sh "$generated/sorting"
xcodegen generate --spec apps/ios/project.yml
