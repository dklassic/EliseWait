# EliseWait native build and release

**Build, test, sign and submit iOS and Android apps on the release operator’s computer.** GitHub Actions validates the web app, shared Rust and data contracts, and publishes the website and edition data. Keep mobile signing keys and store credentials on the local machine. The platform scripts reject CI runs.

The Apple and Android applications use the same reviewed inputs as the web app. Their bundled sorting data works offline. An installed data edition adds downloadable regional directories, while map tiles and fleet observations use their own network services.

## Local setup

Use Rust 1.95.0, Node 24, Python 3.12, UniFFI 0.29.5, the locked wasm-bindgen CLI for the website, full Xcode with an Apple Silicon iOS simulator runtime, XcodeGen, jq, JDK 17, Android SDK platform 36, build tools 36.0.0, and NDK 28.2.13676358. The Android wrapper pins Gradle 8.11.1 and the application pins Android Gradle Plugin 8.9.2.

```sh
cargo install --locked wasm-bindgen-cli --version "$(python3 scripts/wasm-bindgen-version.py)"
npm ci
npm run build:cloudflare
scripts/check-native-contracts.sh
npm run test:cloudflare
```

To reuse the same compiled release across both native builds, set `ELISE_RELEASE_DIR` to the absolute path of the generated site. Without it, the build uses `scripts/build-release-data.sh` to run the data stage with no browser compilation. Both builds read the matching search index, guide payload and municipal overlays. Generated output stays under `target`, `apps/ios/Generated`, and Gradle build folders.

### iPhone and iPad

Run the [local iOS suite](../scripts/test-ios-local.sh) on Apple Silicon after building the edition. It generates the Xcode project, checks the Swift bindings and creates a disposable simulator for each family. It runs the bundled-data tests, 12 offline regional tests, two maximum-text tests and a retired-stop check. Results stay in a new `target/ios-tests.XXXXXXXX/` directory. Pass `iPhone` or `iPad` to test just one family.

```sh
scripts/test-ios-local.sh
```

For an interactive debug build on a simulator you manage, use these commands.

```sh
ELISE_RELEASE_DIR="$PWD/dist" scripts/build-ios.sh
xcrun simctl list devices available
xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath target/ios-debug \
  CODE_SIGNING_ALLOWED=NO build
xcrun simctl install booted target/ios-debug/Build/Products/Debug-iphonesimulator/EliseWait.app
xcrun simctl launch booted tw.elisewait.app
xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait \
  -destination 'platform=iOS Simulator,id=SIMULATOR_UDID' CODE_SIGNING_ALLOWED=NO test
```

`scripts/test-swift-binding.sh target/native-contract-sorting` exercises the same generated Swift bindings on macOS. Device, Simulator, and host tests are different targets. A development-provisioned device build with `ELISE_APNS_ENVIRONMENT=development` uses the sandbox provider. A distribution archive uses the production provider. The app supports iOS and iPadOS 17 or later.

The regional UI journeys use reviewed sorting data and local Taipei and New Taipei timetable fixtures. They cover route navigation, saved stops, and how the home preview follows the selected municipality. Run them on a dedicated booted simulator with no installed data edition. The staging script refuses to replace a regular edition.

```sh
device=SIMULATOR_UDID
xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait \
  -destination "platform=iOS Simulator,id=$device" -derivedDataPath target/ios-regional \
  CODE_SIGNING_ALLOWED=NO build-for-testing
node scripts/stage-ios-regional-fixture.mjs "$device" \
  target/ios-regional/Build/Products/Debug-iphonesimulator/EliseWait.app dist/editions
TEST_RUNNER_ELISE_REGIONAL_FIXTURE=1 xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait \
  -destination "platform=iOS Simulator,id=$device" -derivedDataPath target/ios-regional \
  -parallel-testing-enabled NO -only-testing:EliseWaitUITests/RegionalJourneyTests \
  CODE_SIGNING_ALLOWED=NO test-without-building
```

To replay retirement, run the regional test command with `TEST_RUNNER_ELISE_RETIRE_PHASE=save` and exclude `EliseWaitUITests/RegionalJourneyTests/testRetiredStopRemainsIdentifiableAndRemovable` using `-skip-testing:`. This leaves the address-only fixture stop saved through an app relaunch. Run the staging command again with `--retired`, then run only `EliseWaitUITests/RegionalJourneyTests/testRetiredStopRemainsIdentifiableAndRemovable` with `TEST_RUNNER_ELISE_RETIRE_PHASE=check`. The two manifests share a source revision and differ in their validated edition IDs.

To replay official route geometry from an older cached timetable, stage the fixture with `--route-fallback` and run only `EliseWaitUITests/RegionalJourneyTests/testAddressOnlyStopOpensFromSearchAndSavedHome`. The active manifest supplies sorting. The cached Taipei manifest supplies the timetable and official geometry. Restage without the flag for the full regional suite.

### Android phone and tablet

```sh
sdkmanager 'platforms;android-36' 'build-tools;36.0.0' 'ndk;28.2.13676358'
ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:assembleDebug
ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest
adb install -r apps/android/app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n tw.elisewait.app/.MainActivity
```

The application ships arm64-v8a and x86_64 libraries. For cross-host development, export `ANDROID_HOME` and select a compatible JDK in `JAVA_HOME`. Use an arm64 emulator on Apple Silicon or an x86_64 emulator on an Intel or AMD Linux host. The minimum OS is Android 8.0. The compile and target SDK are 36, which meets the Google Play requirement for new apps and updates as of August 31, 2026. Review the requirement for the actual submission date. [Google Play target API requirements](https://support.google.com/googleplay/android-developer/answer/11926878)

For the 16 KiB check, boot a dedicated Pixel 5 emulator with the API 36 `google_apis_ps16k` image for the host architecture. Connect only that emulator and start with no EliseWait installation. The [local Android suite](../scripts/test-android-16k-emulator.sh) targets its serial, checks the page size, runs the instrumentation and large-font suites and restores the display settings.

```sh
export PATH="$ANDROID_HOME/platform-tools:$PATH"
ELISE_RELEASE_DIR="$PWD/dist" bash scripts/test-android-16k-emulator.sh
```

The standard report is in `target/android-test-results/standard/`. The large-text report is in `apps/android/app/build/reports/androidTests/connected/`.

When reviewing the release bundle, check that `bundletool dump config --bundle=apps/android/app/build/outputs/bundle/release/app-release.aab` reports `PAGE_ALIGNMENT_16K` and that each native library has ELF load segments aligned to 16 KiB or greater. [Android page size compatibility checks](https://developer.android.com/guide/practices/page-sizes)

## Edition publication and rollback

`npm run build:cloudflare` first builds and validates municipal inputs. It then emits browser assets, stop-based reminder indexes, and `dist/editions/`. Each manifest records the content-addressed sorting, reference, boundaries, municipality and separate street-shape packs. The reader caps the size of one pack at 25 MiB. The initial build puts the edition on the Worker asset origin for preview. Production retention uses an R2 bucket bound as `EDITIONS` to the same Worker. Add that binding to the deployment configuration after provisioning the bucket. The app updates only after the sorting and selected municipality packs pass validation, with earlier region packs retained for offline reading.

1. Preserve the tested edition artifact, including the manifest, packs, and reminder data. Record its source revision and the previous compatible pointer.
2. Deploy the backward-compatible Worker and the reviewed reminder lookup. Before switching a pointer, verify the new Worker still handles Web Push and earlier native clients. Retain the previous Worker and reminder lookup revisions for a coordinated rollback if timetable validation also needs to revert.
3. For local rehearsal run `node scripts/publish-mobile-edition.mjs dist/editions directory target/published-editions`. Run it with an earlier manifest ID and its staged packs to restore that edition.
4. On R2, serialize publishing and rollback. Fetch the previous pointer to a local file and pass its path in `ELISE_PRIOR_POINTER`. Use `node scripts/publish-mobile-edition.mjs dist/editions r2 BUCKET`. The script validates and publishes packs first, then the immutable manifest, then the mutable pointer. On first publication the prior pointer is absent. On rollback pass the retained stage and the desired edition ID. The pointer keeps up to five candidates. The bucket retains immutable objects independently of site deployment.
5. Run the following read-only check with the expected current and previous edition IDs from the tested upload. On first publication, omit the previous ID. During rollback, pass the restored ID first and the replaced ID second. The check fetches the pointer, all advertised immutable manifests and their packs over HTTPS, then verifies caching headers and the published lengths and SHA-256 digests. Confirm the published timetable selected by an earlier app version, then run the cutoff and interruption fixtures.

   ```sh
   node scripts/verify-mobile-publication.mjs https://elise-wait.chosenconcept.workers.dev \
     "$ELISE_CURRENT_EDITION_ID" "$ELISE_PREVIOUS_EDITION_ID"
   ```

The current pointer uses `Cache-Control: no-store` and has its own schema version. Keep the pointer readable by earlier clients when publishing a newer manifest. Packs and manifests are immutable. Publish the generated manifest bytes without reformatting. Native clients verify the manifest ID against the compact JSON body before the final `id` field, then verify every downloaded pack against its manifest digest. Readers skip manifests with an unsupported schema or capability and try the next listed edition. An already installed app keeps local sorting if an update fails.

When a newer manifest needs a newer client, set `ELISE_RETAINED_EDITIONS` to the ID of the edition verified with the oldest supported app before publishing the newer manifest. For multiple supported reader versions, pass up to four comma-separated IDs from the current pointer or the edition being published. The publisher carries those references forward within the five-entry limit. Later publishes inherit that list when the variable is unset. Replace it explicitly when reader support changes, or set it to an empty string to clear it. Clearing retention leaves the immutable edition available for explicit rollback.

Run the storage recovery fixtures against the reviewed build output. The Swift client uses a disposable APFS image on macOS. The Android fixture uses a 32 MiB volume inside a fresh API 35 test emulator that supports `adb root`. Both checks force the filesystem to return `ENOSPC` during pack installation and edition activation, then release the reserved space and retry the update.

```sh
ELISE_EDITION_DIR="$PWD/dist/editions" scripts/test-native-edition-storage.sh target/native-contract-sorting
ELISE_RELEASE_DIR="$PWD/dist" scripts/test-android-edition-storage.sh emulator-5554
```

## Publishing profiles

| Setting | Hosted Worker | Self-hosted server |
| --- | --- | --- |
| Public sorting and regions | Asset files plus optional retained R2 history | Static release generated with `npm run build:cloudflare` or files on a separate HTTPS origin |
| Web Push | Existing `VAPID` value and `REMINDERS` binding | Existing `TRASH_VAPID_KEY`, `TRASH_VAPID_SUBJECT`, `TRASH_REMINDER_DB` |
| Native push | `NATIVE_INSTALLATIONS` SQLite-backed object plus optional `NATIVE_APNS` and `NATIVE_FCM` secrets | Optional `NATIVE_APNS` and `NATIVE_FCM` environment values and SQLite tables in `TRASH_REMINDER_DB`. Run one scheduler process per database. Node 24 sends APNs through HTTP/2 and FCM through HTTPS. |
| Public API capabilities | `GET /api/native/v1/capabilities` | Same endpoint. Absent credentials disable the corresponding transport. |
| Geographic API | Apps query edition packs | The optional Axum `/api/stops`, `/api/facilities` and other geographic routes serve self-hosted users separately. |

Store APNs secrets as one JSON object with `environment`, `team_id`, `key_id`, `topic`, and PKCS#8 `private_key`. Use distinct deployment credentials for sandbox and production. `NATIVE_FCM` contains the Firebase service account `project_id`, `client_email` and PKCS#8 `private_key`. Grant send access in the intended Google project. A separate project supplies development app configuration. Android receives the public Firebase client values through `ELISE_FIREBASE_APP_ID`, `ELISE_FIREBASE_PROJECT_ID`, `ELISE_FIREBASE_SENDER_ID` and `ELISE_FIREBASE_API_KEY`. The Android and Apple builds accept an operator-selected HTTPS API origin through `ELISE_API_ORIGIN`.

Provider acceptance is observable as a successful authenticated send. Record physical-device receipt, tap routing, and permission behavior separately. Use a future verified visit in the active server timetable. Rotate a test device token, cancel a one-time occurrence, and verify a weekly occurrence skips a suspended date. To disable a failed transport, remove its configuration from the relevant environment and leave Web Push settings intact. Keep existing Durable Object migrations and self-hosted tables across rollbacks. SQLite leases protect native jobs against overlapping workers, while the legacy self-hosted Web Push queue still requires a single scheduler process per database. Stop the previous self-hosted scheduler during an upgrade or rollback. If both native transports are disabled, existing installations can still list and cancel jobs in the retained database. The native dispatcher resumes when a valid transport configuration returns and revalidates each due occurrence.

Filter Cloudflare Worker logs or self-hosted server stderr for `native_push_delivery`. Each event includes the provider, scheduler outcome and a fixed category. `accepted` records provider acceptance. `authorization`, `rate-limited`, `provider-error`, and `network` distinguish retry causes. On the self-hosted server, `runner-error` and `runner-timeout` identify failures invoking the sender. These events contain no installation IDs, token, destination, address, or provider response body. Use the capabilities endpoint to check which transports are configured.

## Domains, maps and fleet access

Apple bundle ID and Android package name are both `tw.elisewait.app`. Publish the association JSON at `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` from the app link host. Set `ELISE_APPLE_TEAM_IDS` to the approved Team IDs and `ELISE_ANDROID_FINGERPRINTS` to the approved SHA-256 signing fingerprints. For production Android links, take the distribution fingerprint from Play App Signing. Verify HTTPS returns status 200 at both well-known endpoints before testing links on installed devices.

| Fleet | Native initial decision | Publisher or operator evidence still required |
| --- | --- | --- |
| New Taipei | Official city tracker and static timetable | Confirm the native audience for the reviewed hosted relay. Use the same route allowlist, retention and five-minute municipal cache. |
| Chiayi City | Official city tracker and static timetable | Confirm native access to the exchange through the same shared relay and its current reuse scope. |
| Tainan | Official city tracker and static timetable | Verify that publisher access and load limits cover native direct HTTPS requests. Browser origin evidence applies to the web deployment. |
| Taichung | Official city tracker and static timetable | Verify native direct HTTPS access and the ten-minute update cadence. |
| Kaohsiung | Official city tracker and static timetable | Verify native access separately for GPS and city arrival estimates. Check timeout and freshness at midday and date rollover. |

The backend advertises its reviewed native fleet areas through `NATIVE_FLEET_AREAS`. Configure only areas with an approved native access decision and keep the per-source intervals in the reviewed edition. To suspend a feed, remove its entry from this setting and deploy the updated configuration. `kaohsiung-estimates` controls city estimates independently of `kaohsiung` vehicle positions. The clients reread the capability before each publisher request and clear the affected live display when the feed is unavailable. A user can reopen the map after access is restored. [Municipal feed evidence](municipal-feed-access.md)

MapKit supplies the iOS basemap. Android uses MapLibre Native 11.13.5. The default interactive street layer uses the same OpenStreetMap raster tiles as the web app, with visible attribution, application identification and MapLibre HTTP cache handling. Zoom-level prefetch is disabled. The timetable download contains no street tiles. Override the default with a reviewed HTTPS MapLibre style using `ELISE_MAP_STYLE_URL`. Both clients keep the timetable and place list available and show guidance when tiles may be unavailable. Android renders collection points on a neutral background when a style is missing or fails to load. MapTiler is a candidate for the operator's license review. Verify attribution and expected request volume with the selected account before enabling a distributed style. App requests need a plan suited to the distribution and its expected traffic. [MapTiler plan and license](https://www.maptiler.com/terms/cloud/) · [OpenStreetMap tile policy](https://operations.osmfoundation.org/policies/tiles/)

## Store packaging

Choose the next unused build number for the platform. Export the settings below from a local password manager or private shell session. Keep the original key files outside the checkout. Use `ELISE_RELEASE_DIR="$PWD/dist"` to package the reviewed edition. With that variable unset, each build regenerates its bundled data.

| Platform | Local signing and runtime settings | Additional credentials for internal submission |
| --- | --- | --- |
| iOS | `APPLE_TEAM_ID`, `APPLE_PROFILE_NAME`, `IOS_DISTRIBUTION_P12_B64`, `IOS_DISTRIBUTION_P12_PASSWORD`, `IOS_PROFILE_B64`. The App Store profile must cover the bundle, production push and associated domains. | `APPLE_CONNECT_KEY_ID`, `APPLE_CONNECT_ISSUER_ID`, `APPLE_CONNECT_KEY_BASE64` containing the base64-encoded App Store Connect team API key (.p8). |
| Android | `ELISE_ANDROID_KEYSTORE_BASE64`, `ELISE_ANDROID_KEYSTORE_PASSWORD`, `ELISE_ANDROID_KEY_ALIAS`, `ELISE_ANDROID_KEY_PASSWORD`. Set `ELISE_FIREBASE_APP_ID`, `ELISE_FIREBASE_PROJECT_ID`, `ELISE_FIREBASE_SENDER_ID`, `ELISE_FIREBASE_API_KEY` and the reviewed `ELISE_MAP_STYLE_URL` for production. | `ELISE_PLAY_SERVICE_ACCOUNT_BASE64` containing the base64-encoded Android Publisher service account JSON with Play testing track access. |

Both platforms accept an HTTPS `ELISE_API_ORIGIN` override. Run one package command at a time. These examples build and sign locally for inspection. Replace `42` with the chosen build number.

```sh
export ELISE_RELEASE_DIR="$PWD/dist"
scripts/package-ios-release.sh 42
scripts/package-android-release.sh 42
```

The iOS command regenerates the bindings and Xcode project, uses a temporary keychain, and verifies the entitlements, bundle ID and build number. The Android command verifies the signed bundle against the selected key alias. Find the IPA and archive under `target/ios-release/42/` and the AAB and certificate fingerprint under `target/android-release/42/`. Run `shasum -a 256 -c sha256.txt` inside either output directory to verify the package. Keep the artifacts and hashes with the release record. Repeating a build number can replace that local output.

For internal testing, first verify the compatible backend and edition service. Add `--submit-internal` to the selected package command only when ready to build and upload. For example, `scripts/package-ios-release.sh 43 --submit-internal` sends the new build to internal TestFlight. The same flag on `scripts/package-android-release.sh` sends the new bundle to Play’s internal track. The legacy `ELISE_SUBMIT_INTERNAL` variable cannot trigger an upload.

- **TestFlight.** Create the app in App Store Connect and configure an internal group. The optional upload uses Xcode's TestFlight Internal Only export with automatic build numbering disabled. Wait for processing, address any compliance prompts and confirm the build is assigned to the internal group. Group settings control automatic distribution. Keep the IPA and SHA-256 report with the beta evidence. [Apple distribution options](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases) · [Apple internal group setup](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers)
- **Play internal testing.** Create and seed the app in Play Console, then configure the internal tester list. The optional upload verifies Google's returned version code and SHA-256 for the signed bundle, sets a completed release on `internal` and commits the edit. The script stops if a review is already underway. If a commit response is lost, inspect the expected build number in Play Console before retrying. The artifact report includes the upload certificate fingerprint. Use the separate **Play App Signing** distribution fingerprint for App Links. [Play first-upload requirements](https://developers.google.com/android-publisher/edits) · [Play internal tracks](https://developers.google.com/android-publisher/tracks) · [Play commit review behavior](https://developers.google.com/android-publisher/api-ref/rest/v3/edits/commit)

Record the signed build number, artifact hash and actual visibility to a tester. Finish physical-device acceptance before preparing either public store release. Confirm ownership and distribution rights for the original project code, community data, imported data and bundled media. The repository currently documents the original project license as undecided. [Project coverage and terms](../README-full.md)

### Draft store metadata

| Field | Traditional Chinese | English |
| --- | --- | --- |
| Name | 愛麗絲，小等一下！ | Elise, Wait! |
| Subtitle | 台灣垃圾分類與收運日程 | Taiwan sorting and pickup schedules |
| Short description | 查詢各縣市的垃圾分類、收運日程、垃圾車站點及大型廢棄物預約。 | Find local disposal instructions, collection schedules, pickup stops and bulky-waste booking in Taiwan. |
| Search terms | 垃圾分類、垃圾車、資源回收、廚餘、收運 | Taiwan, waste sorting, recycling, food scraps, garbage pickup |

Use screenshots from the signed beta on an iPhone, iPad, Android phone, and Android tablet in both supported languages. The native app stores language, municipality, home coordinates and saved locations on the device. A user who explicitly searches an address sends that text to Photon. Foreground location is used to find the local municipality and nearby published places. Walking directions hand the published point or timetable address to Apple Maps on iOS or Google Maps on Android. The Android link can open in a browser. Map tiles use the configured map service and the visible map area. Notifications send an installation ID and provider token plus selected stop, collection time, notification language and lead time to the reminder service. The installation authorization credential is stored in platform-protected storage and transmitted only to the configured HTTPS service. Provider tokens and credentials stay out of links and application logs. Use these data flows to complete the live store forms for the chosen deployment and map provider.

### Device release gates

- Test English and Traditional Chinese on phone and tablet, with largest available text and VoiceOver or TalkBack. Confirm all data and actions visible in lists when maps are unavailable.
- Install offline and verify sorting. Download a municipality, switch to airplane mode and reopen a saved address-only stop. Update and roll back the edition with a known timetable change.
- Open a verified App Link or Universal Link cold and warm from a second app. Test rotation, state restoration, OS Back, an unknown item, and a removed stop.
- Check foreground location denied, approximate location near a municipal border, manual pin, external address lookup, and original publisher labels.
- Observe a real signed APNs and FCM delivery when the UI is backgrounded and closed. Verify tap, cancellation, token refresh and suspension. Record provider acceptance separately.
- Record the packaged size, regional pack bytes, cold offline launch, warm search, memory during indexing, and dense-area map timings on named hardware. Keep QA budgets separate from emulator and host measurements.

The local iPhone suite checks Guide and cached Places at standard and maximum text sizes. It enables Apple’s Dynamic Type and text-clipping diagnostics alongside element descriptions, hit regions and traits. The largest-size runs on iPhone and iPad also verify full-width navigation. To reproduce the iPhone checks, set `TEST_RUNNER_ELISE_AUDIT_TEXT_LAYOUT=1` and use the [accessibility test instructions](native-app-verification.md#ios-accessibility-and-large-text). Use a signed device for VoiceOver traversal, announcements and gesture acceptance. [Apple accessibility audits](https://developer.apple.com/documentation/accessibility/performing-accessibility-audits-for-your-app)

The local Android suite reruns sorting and cached Places at 200% font size on a wide emulator. The tests exercise the Search keyboard action, reachable results, single-pane Places navigation and the cached timetable in both supported locales. [Android font scaling](https://developer.android.com/about/versions/14/features#non-linear-font-scaling)

The iOS `EliseWaitPerformance` scheme measures the optimized app. Run the bundled launch and warm search cases on a dedicated simulator with no active edition. The staging command then installs the verified release sorting, Taipei and Taichung packs for cached launch, regional index and map bounds measurements. Keep the simulator model, runtime, release edition and display settings fixed when comparing runs.

```sh
ELISE_RELEASE_DIR="$PWD/dist" scripts/build-ios.sh
project=apps/ios/EliseWait.xcodeproj
derived=target/ios-performance
build_args=(-project "$project" -scheme EliseWaitPerformance -configuration Release
  -destination "platform=iOS Simulator,id=$IOS_SIMULATOR" -derivedDataPath "$derived"
  -parallel-testing-enabled NO CODE_SIGNING_ALLOWED=NO ONLY_ACTIVE_ARCH=YES)
xcodebuild "${build_args[@]}" build-for-testing
TEST_RUNNER_ELISE_MEASURE_PERFORMANCE=1 xcodebuild "${build_args[@]}" \
  -resultBundlePath target/ios-performance-bundled.xcresult \
  -only-testing:EliseWaitUITests/PerformanceTests/testColdHomeLaunch \
  -only-testing:EliseWaitUITests/PerformanceTests/testWarmSortingSearch test-without-building
node scripts/stage-ios-performance-fixture.mjs "$IOS_SIMULATOR" \
  "$derived/Build/Products/Release-iphonesimulator/EliseWait.app" dist/editions
TEST_RUNNER_ELISE_MEASURE_PERFORMANCE=1 xcodebuild "${build_args[@]}" \
  -resultBundlePath target/ios-performance-cached.xcresult \
  -only-testing:EliseWaitUITests/PerformanceTests/testColdHomeLaunch \
  -only-testing:EliseWaitUITests/PerformanceTests/testCachedRegionalIndex \
  -only-testing:EliseWaitUITests/PerformanceTests/testVisiblePlacesAfterMapPan test-without-building
xcrun xcresulttool get test-results metrics --path target/ios-performance-cached.xcresult
```

The sorting and bounds signposts measure data operations. Use Instruments on a signed physical device to measure MapKit presentation and tile delivery separately. For an offline release run, download Taipei and Taichung on the device first, enable airplane mode and confirm Wi-Fi is off. Use the signed `EliseWaitPerformance` scheme with the device destination and capture the same metrics. Repeat the bundled launch first on a fresh install.

On Android, install the build under test, turn off Wi-Fi and mobile data, and run the following once with the bundled sorting data and again after installing the test edition. The script force-stops the app for each launch and checks that Home offers its sorting shortcut after the system reports that the screen is fully drawn.

```sh
adb devices
python3 scripts/benchmark-android-startup.py --serial "$ANDROID_SERIAL" --samples 5
```

Run `adb shell atrace --async_start -a tw.elisewait.app -b 8192 view`, perform the representative search, regional open or map pan, then save the trace with `adb exec-out atrace --async_stop`. The `EliseWait.sortingSearch`, `EliseWait.regionIndex` and `EliseWait.visiblePlaces` sections use fixed labels. For the offline map, use the MapLibre surface’s presentation timestamps from `adb shell dumpsys SurfaceFlinger --latency` to measure frame spacing separately from the bounds query. [Android startup timing](https://developer.android.com/topic/performance/issues/launch-time) · [Android tracing](https://developer.android.com/reference/androidx/tracing/Trace)
