#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/require-local-native.sh

# Connected tests install and uninstall the app. Use one dedicated emulator
# and pin both adb and Gradle in case another device connects mid-run.
connected=$(adb devices | tr -d '\r' | awk 'NR > 1 && NF { print $1, $2 }')
serial=${connected%% *}
emulator_shell() { adb -s "$serial" shell "$@" | tr -d '\r'; }
if [[ ! "$serial" =~ ^emulator-[0-9]+$ || "$connected" != "$serial device" ||
      "${ANDROID_SERIAL:-$serial}" != "$serial" || "$(emulator_shell getprop ro.kernel.qemu)" != 1 ]]; then
    echo "Connect a single dedicated Android emulator and disconnect other devices." >&2
    exit 1
fi
installed=$(emulator_shell pm list packages tw.elisewait.app)
if [[ -n "$installed" ]]; then
    echo "Use a test emulator without an existing EliseWait installation." >&2
    exit 1
fi
page_size=$(emulator_shell getconf PAGE_SIZE)
if [[ "$page_size" != 16384 ]]; then
    echo "The Android emulator reports a page size of $page_size bytes. Use a 16 KiB system image." >&2
    exit 1
fi

# The standard suite also resizes the screen during rotation and fold tests.
original_size=$(emulator_shell wm size | sed -n 's/^Override size: //p')
original_density=$(emulator_shell wm density | sed -n 's/^Override density: //p')
original_font_scale=$(emulator_shell settings get system font_scale)
restore_display() {
    local status=$?
    emulator_shell wm size "${original_size:-reset}" || status=1
    emulator_shell wm density "${original_density:-reset}" || status=1
    if [[ "$original_font_scale" == null ]]; then
        emulator_shell settings delete system font_scale || status=1
    else
        emulator_shell settings put system font_scale "$original_font_scale" || status=1
    fi
    exit "$status"
}
trap restore_display EXIT

# AGP 8.9.2 throws when filtering with --serial. Its device provider
# also accepts ANDROID_SERIAL and applies it before test installation.
export ANDROID_SERIAL="$serial"
apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest
reports=apps/android/app/build/reports/androidTests/connected
mkdir -p target/android-test-results/standard
cp -R "$reports/." target/android-test-results/standard/

emulator_shell wm size 1600x2000
emulator_shell wm density 220
emulator_shell settings put system font_scale 2.0
apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest \
    '-Pandroid.testInstrumentationRunnerArguments.class=tw.elisewait.app.SortingAccessibilityTest,tw.elisewait.app.PlacesAccessibilityTest' \
    -Pandroid.testInstrumentationRunnerArguments.eliseRequireSinglePane=true
