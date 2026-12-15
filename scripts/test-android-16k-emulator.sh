#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

page_size=$(adb shell getconf PAGE_SIZE | tr -d '\r')
if [[ "$page_size" != 16384 ]]; then
    echo "The Android emulator reports a page size of $page_size bytes. Use a 16 KiB system image." >&2
    exit 1
fi

apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest
reports=apps/android/app/build/reports/androidTests/connected
mkdir -p target/android-test-results/standard
cp -R "$reports/." target/android-test-results/standard/

original_font_scale=$(adb shell settings get system font_scale | tr -d '\r')
restore_display() {
    adb shell wm size reset
    adb shell wm density reset
    if [[ "$original_font_scale" == null ]]; then
        adb shell settings delete system font_scale
    else
        adb shell settings put system font_scale "$original_font_scale"
    fi
}
trap restore_display EXIT
adb shell wm size 1600x2000
adb shell wm density 220
adb shell settings put system font_scale 2.0
apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest \
    '-Pandroid.testInstrumentationRunnerArguments.class=tw.elisewait.app.SortingAccessibilityTest,tw.elisewait.app.PlacesAccessibilityTest' \
    -Pandroid.testInstrumentationRunnerArguments.eliseRequireSinglePane=true
