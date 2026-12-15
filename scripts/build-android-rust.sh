#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/require-local-native.sh
output=${1:?output path required}
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
ndk=${ANDROID_NDK_HOME:-${sdk:?set ANDROID_HOME to the Android SDK}/ndk/28.2.13676358}
case "$(uname -s)" in
  Darwin) host=darwin-x86_64; library=libtrash_mobile.dylib ;;
  Linux) host=linux-x86_64; library=libtrash_mobile.so ;;
  *) echo "Unsupported Android build host" >&2; exit 2 ;;
esac
toolchain="$ndk/toolchains/llvm/prebuilt/$host/bin"
test -d "$toolchain"
mkdir -p "$output/kotlin"
# UniFFI reads the ELF symbol table. Keep it on the host binding input only.
CARGO_PROFILE_RELEASE_STRIP=none cargo build --locked --release -p trash-mobile --lib
bindings="$output/kotlin/tw/elisewait/core/trash_mobile.kt"
rm -f "$bindings"
cargo run --locked -p trash-mobile --features bindgen --bin mobile-bindgen -- generate \
  --library "target/release/$library" --language kotlin --no-format --out-dir "$output/kotlin"
if [[ ! -s "$bindings" ]]; then
  echo "UniFFI did not generate the Android Kotlin bindings at $bindings" >&2
  exit 1
fi
rustup target add aarch64-linux-android x86_64-linux-android
for arch in aarch64 x86_64; do
  if [[ "$arch" == aarch64 ]]; then abi=arm64-v8a; else abi=x86_64; fi
  target="$arch-linux-android"
  linker="CARGO_TARGET_$(echo "$target" | tr '[:lower:]-' '[:upper:]_')_LINKER"
  env "$linker=$toolchain/${target}26-clang" cargo build --locked --release -p trash-mobile --lib --target "$target"
  mkdir -p "$output/jniLibs/$abi"
  cp "target/$target/release/libtrash_mobile.so" "$output/jniLibs/$abi/"
done
