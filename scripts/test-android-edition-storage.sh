#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/require-local-native.sh
serial=${1:?supply an Android emulator serial}
adb_path="${ANDROID_HOME:?set ANDROID_HOME to the Android SDK}/platform-tools/adb"
device() { "$adb_path" -s "$serial" "$@"; }
app=tw.elisewait.app
runner="$app.test/androidx.test.runner.AndroidJUnitRunner"
volume="/data/user/0/$app/cache/elise-limited-volume"
if [[ "$serial" != emulator-* || "$(device shell getprop ro.kernel.qemu)" != 1 ]]; then
  printf '%s\n' "Use an Android emulator for this fixture."
  exit 1
fi
if device shell pm path "$app" >/dev/null || device shell pm path "$app.test" >/dev/null; then
  printf '%s\n' "Use a test emulator without an EliseWait installation."
  exit 1
fi
original_uid=$(device shell id -u)
apps/android/gradlew -p apps/android :app:assembleDebug :app:assembleDebugAndroidTest
mounted=false
installed_app=false
installed_test=false
cleanup() {
  if "$mounted"; then
    device shell am force-stop "$app" || true
    device shell umount "$volume" || return
  fi
  if "$installed_test"; then device uninstall "$app.test" || true; fi
  if "$installed_app"; then device uninstall "$app" || true; fi
  if [[ "$original_uid" != 0 ]]; then
    device unroot || true
    device wait-for-device
  fi
}
trap cleanup EXIT

device install --no-incremental apps/android/app/build/outputs/apk/debug/app-debug.apk
installed_app=true
device install --no-incremental apps/android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
installed_test=true
device root
device wait-for-device
device shell run-as "$app" mkdir -p cache/elise-limited-volume
app_uid=$(device shell cmd package list packages -U "$app" | awk -F'uid:' -v package="$app" '$1 == "package:" package " " {print $2}')
app_context=$(device shell ls -Zd "$volume" | awk '{print $1}')
test -n "$app_uid"
test -n "$app_context"
device shell mount -t tmpfs -o "size=32m,mode=0700,uid=$app_uid,gid=$app_uid" tmpfs "$volume"
mounted=true
device shell chcon "$app_context" "$volume"

mkdir -p target/native-verification
result=$(mktemp "$PWD/target/native-verification/android-edition-storage.XXXXXX")
device shell am instrument -w \
  -e class "$app.EditionRecoveryTest#editionDownloadFallsBackFromDamagedDataAndStopsOnCancellationOrStorageFailure" \
  -e eliseUseLimitedStorageVolume true "$runner" | tee "$result"
grep -q '^OK (1 test)' "$result"
device logcat -d -s 'EliseEditionFixture:I' '*:S'
