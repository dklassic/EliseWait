#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
sorting=${1:?sorting asset directory required}
./scripts/build-ios.sh --host-bindings
output=target/swift-ffi
mkdir -p "$output"
cp apps/ios/Generated/Bindings/TrashMobileFFI.modulemap "$output/module.modulemap"
cp apps/ios/Generated/Bindings/TrashMobileFFI.h "$output/"
cp apps/ios/Tests/BindingSmoke.swift.txt "$output/main.swift"
swiftc -I "$output" -L target/release -ltrash_mobile -Xlinker -rpath -Xlinker "$PWD/target/release" \
  apps/ios/Generated/Bindings/TrashMobile.swift apps/ios/Sources/SortingStore.swift apps/ios/Sources/EditionClient.swift "$output/main.swift" -o "$output/smoke"
"$output/smoke" "$sorting"
