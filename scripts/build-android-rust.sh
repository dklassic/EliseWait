#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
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
cargo build --locked --release -p trash-mobile --lib
cargo run --locked -p trash-mobile --features bindgen --bin mobile-bindgen -- generate \
  --library "target/release/$library" --language kotlin --no-format --out-dir "$output/kotlin"
rustup target add aarch64-linux-android x86_64-linux-android
for arch in aarch64 x86_64; do
  if [[ "$arch" == aarch64 ]]; then abi=arm64-v8a; else abi=x86_64; fi
  target="$arch-linux-android"
  linker="CARGO_TARGET_$(echo "$target" | tr '[:lower:]-' '[:upper:]_')_LINKER"
  env "$linker=$toolchain/${target}26-clang" cargo build --locked --release -p trash-mobile --lib --target "$target"
  mkdir -p "$output/jniLibs/$abi"
  cp "target/$target/release/libtrash_mobile.so" "$output/jniLibs/$abi/"
done
