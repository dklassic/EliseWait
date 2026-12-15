#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/require-local-native.sh

if [[ $# == 0 ]]; then
  set -- iPhone iPad
elif [[ $# != 1 || ( $1 != iPhone && $1 != iPad ) ]]; then
  echo "usage: $0 [iPhone|iPad]" >&2
  exit 2
fi

export ELISE_RELEASE_DIR="${ELISE_RELEASE_DIR:-$PWD/dist}"
editions="$ELISE_RELEASE_DIR/editions"
if [[ ! -f "$editions/current.json" ]]; then
  echo "Missing $editions/current.json. Run npm run build:cloudflare or set ELISE_RELEASE_DIR." >&2
  exit 1
fi

scripts/build-ios.sh
ELISE_EDITION_DIR="$editions" scripts/test-swift-binding.sh apps/ios/Generated/sorting
results=$(mktemp -d "$PWD/target/ios-tests.XXXXXXXX")
echo "iOS test results in $results"

test_family() (
  set -e
  family=$1
  # Prefer the newest compatible runtime and a regular-width iPad.
  pair=$(xcrun simctl list runtimes available -j | jq -er --arg family "$family" '
    [.runtimes[] | select(.isAvailable and (.name | startswith("iOS ")))
      | {runtime: .identifier, version: (.version | split(".") | map(tonumber)),
         models: [.supportedDeviceTypes[] | select(.productFamily == $family) | .identifier]}
      | select(.models | length > 0)]
    | max_by(.version, (.models | length)) // error("Install an iOS simulator runtime for " + $family)
    | [([.models[] | select(contains("iPad-Pro-11-inch"))][0] // .models[0]), .runtime] | @tsv')
  read -r model runtime <<< "$pair"
  echo "Testing $model on $runtime"
  device=$(xcrun simctl create "EliseWait tests $family" "$model" "$runtime")
  cleanup() {
    xcrun simctl shutdown "$device" >/dev/null 2>&1 || true
    xcrun simctl delete "$device"
  }
  trap cleanup EXIT
  xcrun simctl boot "$device"
  xcrun simctl bootstatus "$device" -b
  xcrun simctl ui "$device" content_size large

  language=zh-Hant-TW
  if [[ "$family" == iPhone ]]; then
    language=en
    export TEST_RUNNER_ELISE_AUDIT_TEXT_LAYOUT=1
  fi

  derived="$PWD/target/ios-local"
  run_tests() {
    local bundle="$results/$family-$1.xcresult"
    local assertion=$2
    shift 2
    xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait \
      -destination "platform=iOS Simulator,id=$device" -derivedDataPath "$derived" \
      -resultBundlePath "$bundle" -parallel-testing-enabled NO CODE_SIGNING_ALLOWED=NO "$@"
    xcrun xcresulttool get test-results summary --path "$bundle" --format json | jq -e "$assertion"
  }
  stage_fixture() {
    node scripts/stage-ios-regional-fixture.mjs "$device" \
      "$derived/Build/Products/Debug-iphonesimulator/EliseWait.app" "$editions" "$@"
  }

  TEST_RUNNER_ELISE_HOME_MAP_LANGUAGE="$language" run_tests smoke '.passedTests > 0' \
    -skip-testing:EliseWaitUITests/RegionalJourneyTests test

  # Home may have downloaded a live edition. Keep the clean fixture through retirement.
  xcrun simctl uninstall "$device" tw.elisewait.app
  stage_fixture
  export TEST_RUNNER_ELISE_REGIONAL_LANGUAGE="$language"
  TEST_RUNNER_ELISE_REGIONAL_FIXTURE=1 TEST_RUNNER_ELISE_RETIRE_PHASE=save \
    run_tests regional '.passedTests >= 12 and .skippedTests == 0' \
      -only-testing:EliseWaitUITests/RegionalJourneyTests \
      -skip-testing:EliseWaitUITests/RegionalJourneyTests/testRetiredStopRemainsIdentifiableAndRemovable \
      -skip-testing:EliseWaitUITests/RegionalJourneyTests/testPublicMinistryDirectoryOpensReviewedHsinchuStop \
      test-without-building

  xcrun simctl ui "$device" content_size accessibility-extra-extra-extra-large
  TEST_RUNNER_ELISE_AUDIT_FULL_WIDTH=1 TEST_RUNNER_ELISE_AUDIT_LANGUAGE="$language" \
    TEST_RUNNER_ELISE_REGIONAL_FIXTURE=1 run_tests accessibility '.passedTests == 2 and .skippedTests == 0' \
      -only-testing:EliseWaitUITests/SortingJourneyTests/testSortingAccessibility \
      -only-testing:EliseWaitUITests/RegionalJourneyTests/testCachedPlacesAccessibility \
      test-without-building

  xcrun simctl ui "$device" content_size large
  unset TEST_RUNNER_ELISE_AUDIT_TEXT_LAYOUT
  stage_fixture --retired
  TEST_RUNNER_ELISE_RETIRE_PHASE=check run_tests retired '.passedTests == 1 and .skippedTests == 0' \
    -only-testing:EliseWaitUITests/RegionalJourneyTests/testRetiredStopRemainsIdentifiableAndRemovable \
    test-without-building
)

# Each family runs in its own fail-fast subshell. Collect both outcomes.
status=0
set +e
for family in "$@"; do
  test_family "$family"
  result=$?
  if [[ "$result" != 0 ]]; then status=$result; fi
done
exit "$status"
