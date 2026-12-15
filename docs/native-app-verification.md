# Native app verification

Recorded on 8 December 2026 in Asia/Taipei. The working branch is `codex/native-apps`, based on `b1c172bed087cc256476ff1a2bda6d8bf674aa7a`. The implementation is in the working-tree diff. The supplied handoff remains in place. The local verification edition is `a13557b00689c0a3759b3700702ff810c62b247a6e2bc3cac1d22c11777c2079` with source revision `b1c172b+local`. This run used checked-in municipal inputs and included no deployment or store upload.

## Preflight

The surveyed Git revision matched the working revision. The web route inventory includes `home`, `guide`, `schedule`, `trucks`, `bins`, `clothing-bins`, `bulky`, `saved-stops`, `reminders`, `install`, and `sources`. Existing routes carry area and language plus journey-specific context such as district, village, item, condition, date, stream, pickup days, line, sequence, time and address. The native public destination adds an HTTPS entry point and retains the applicable context in the browser fallback.

| Baseline command | Result |
| --- | --- |
| `cargo test --locked --workspace --all-features` | Exit 0, 44 tests passed |
| `cargo run --locked -p trash-data -- validate` | Exit 0, 61 sources, 47 snapshots and 2,288 directory entries |
| `npm ci` | Exit 0 |
| `npm run build:cloudflare` | Exit 0 from the initial checkout and the archived reference rebuild |
| `node --test tests/*.test.mjs` | Exit 0, 213 browser and JavaScript tests passed |
| `npm run test:cloudflare` | Exit 0, Wrangler dry run and 11 tests passed |
| `target/native-python/bin/python -m unittest discover -s tests -p 'test_*.py'` | Exit 0, 166 tests passed. The first attempt with the host Python reported missing `lxml`. The rerun used CI-pinned Pillow and lxml in a virtual environment. |

Host hardware was an Apple M3 Max. Tool versions were Rust 1.95.0, wasm-bindgen CLI and runner 0.2.114, Node 24.22.3, Python 3.12.4, Chrome 158.0.8127.108, and UniFFI 0.29.5. Android used Homebrew OpenJDK 17.0.21.1, Gradle 8.11.1, AGP 8.9.2, SDK and build tools 35, NDK 28.2.13676358 and emulator 37.3.10.0. The emulator was Pixel 6 class, Android 15, arm64-v8a. XcodeGen 2.38.0 and Swift 6.4 Command Line Tools were present. Full Xcode and an iOS simulator runtime were unavailable during preflight.

Baseline bytes from the archived `b1c172b` release build were 136,288,602 for all web assets, 93,052,099 for `data/`, and 40,380,732 for `reminder-data/`. The search index was 569,267 bytes, the guide 6,087,854 bytes, WASM 1,426,697 bytes, its generated JavaScript 30,139 bytes, and the boundary payload 550,603 bytes.

The baseline timing audit used release WASM in headless Chrome with local release files and 4 December 2026 Taiwan civil time. Sampling started after loading asset bytes. Cold index parsing used five new indexes and warm search and nearby used 20 repetitions each. Raw timing precision was Chrome's reported `performance.now()` resolution.

| Baseline operation | Minimum | Median | Maximum |
| --- | ---: | ---: | ---: |
| Cold search-index construction | 23.1 ms | 24.0 ms | 24.7 ms |
| Warm exact search for 筍殼 | 0.2 ms | 0.3 ms | 0.6 ms |
| Warm phonetic search for 寶特貧 | 0.4 ms | 0.5 ms | 0.6 ms |
| Warm Taipei nearby query at 25.044, 121.517 within 400 m | 0.3 ms | 0.4 ms | 0.7 ms |

The Taipei nearby reference returned 17 visits. Captured sorting vectors use stable ranked IDs, suggestion flags, selected handoff, branch condition and source URL. They cover Taipei food scraps and New Taipei general waste for `bamboo-shoot-husk`, PET phonetics and Zhuyin, Taiwanese and Hakka forms of `guava`, Taipei T-shirt branches and a booked sofa.

## Milestone evidence

| Milestone | Implemented and exercised | Required evidence still open |
| --- | --- | --- |
| M1 offline sorting | Native projects and reproducible UniFFI generation. Android debug built both ABIs and launched on an offline arm64 API 35 emulator. Native Swift host and Kotlin instrumentation exercise bundled sorting. The iPhone and iPad simulators ran the bundled search and municipal handoff. Browser and Rust shared the fixed sorting vectors. | Repeat the UI journey on signed iPhone and iPad hardware. |
| M2 editions | Validated shared build, versioned pointer, immutable content-addressed packs, native verified storage and cached municipality recovery. The file-backed publication test interrupts upload and reverts the pointer. The Swift client on APFS and the Android client on an emulator both retained the cached timetable through real `ENOSPC` errors and adopted the revised time on retry. | Provision retained R2 storage and verify published HTTPS updates, full-device storage recovery and rollback on the oldest shipped app. |
| M3 guidance, agenda and location | Shared Rust resolution, next dates, calendar and locality. Web browser uses WASM for resolved verdicts, agenda and boundary lookup. The audited JS functions still supply hosted and self-hosted reminder schedule checks. Native screens include addresses, saved home, nearby visits, bulky guidance, source dates and photos. Browser audit matched 1,978 agenda and locality cases. All 22 native regional packs opened in the release fixture. | Pair manual denied/approximate location, booked item, saved stop and two-locale wide layout journeys on both platforms. Compare the complete item-specific and nearby behavior matrix on devices. |
| M4 places and links | MapKit and MapLibre render separately. Accessible lists include address-only entries and stay available through a tile outage. The Android emulator selected a stop marker after MapLibre rejected a configured style. Indexed bounds queries, clustered pins, stop and route filters, attribution and HTTPS fallback are implemented. Android cold and repeated warm links opened an address-only stop, and the saved state survived activity recreation. | Verify signed App Links and Universal Links against the published domain, tablet resizing, rotation and system Back, screen readers, tile outage, and map performance on physical hardware. Select and verify a distribution tile plan for Android. |
| M5 fleet | Five publisher formats exercise timestamp, freshness, ambiguity and empty-service fixtures. The clients can gate polling by foreground state, connectivity and publisher decision. Source-aware stop checks include New Taipei relay progress, Tainan assigned-trip progress, Chiayi crossing observations and Kaohsiung GPS-linked progress, city estimates and approved-model windows. Android instrumentation observed cancellation on map hide, app background and connectivity loss, along with fixture quota, timeout and empty-service states. | Verify each native source with publisher approval, then compare actual device observations and lifecycle request counts. Both apps ship the official tracker fallback while publisher decisions are pending. |
| M6 reminders | Versioned authenticated native APIs on Worker and Axum. Worker integration exercised a sandbox-shaped APNs request with temporary keys and a simulated provider. FCM HTTP v1 auth/payload is replayed against a simulated endpoint. Tests cover conflict, ownership, retry, invalid token, rotation, expiry, cancellations and legacy Web Push. Native clients implement permission, protected credentials, list/edit/cancel and public tap routing. The self-hosted queue replays the same suspended-week fixture as the Worker, and actual loopback API tests verify persistence and cancellation with APNs disabled. | Real APNs sandbox and FCM acceptance from the proposed runtime, configured self-hosted sends, and physical iOS/Android delivery and taps. Sandbox/prod credentials and Firebase projects are required. |
| M7 release | Native PR build and smoke workflow, independent signing jobs with optional internal-only upload, release instructions, draft store metadata, privacy manifest and app-association responses. Android release AAB generation exercised locally. The generated iOS scheme includes a native UI test for bundled search and a municipality switch. | Run the GitHub jobs, sign under the operator’s accounts, confirm original-project distribution rights, verify real-device acceptance and map credits, upload to TestFlight and Play internal tracks. |

## Acceptance matrix coverage

| Handoff journey | Local evidence | Release acceptance still open |
| --- | --- | --- |
| Search → guidance → pickup or booking | Browser and Rust fixture agreement for municipal verdicts, conditions, handoffs and phonetic, Zhuyin and regional aliases. Native binding and UI tests exercise Taipei and New Taipei sorting. | Complete the pickup and booking journeys in both locales on signed devices. |
| Home → agenda → saved stop | Fixed-date agenda and locality comparison, Taiwan-date agenda in a different local time zone, municipality switching, favorite persistence, and address-only and retired-stop navigation. | Compare saved and nearby visit ordering on each target device at the same civil date and edition. |
| Location, facilities, bulky pickup and sources | All 22 regional packs opened. Native location-denial and manual-coordinate journeys ran. Bilingual journeys opened address-only timed drop-offs, public bins and clothing bins from a cached region, with published contacts and permits where available. | Pair the district contacts, provenance and booked bulky-waste journeys on signed devices. |
| Truck map → route → selected stop | Source-format replays, native polling cancellation fixtures and stop selection with a missing Android map style. Both apps keep timetable access when observation data is absent or unverified. | Verify publisher-authorized feeds, live statuses and map response in dense areas. |
| Reminders → delivery → open details | Worker and self-hosted queue fixtures, native reminder recovery, cold and warm tap routing, and duplicate occurrence handling. | Record authenticated provider acceptance separately from delivery and taps on physical devices. |
| Edition change and recovery | Validated packs, interrupted publication and rollback, a readable pointer across manifest schema versions, and native tests for a changed or retired cached stop. | Exercise the deployed HTTPS publisher and retained R2 history with the oldest signed build. |
| Accessibility, lifecycle and offline | Bilingual iOS and Android simulator and emulator journeys, large text, compact and wide layouts, cached regions, deep links and recreation. Automated checks cover sorting and cached Places at the largest iOS Dynamic Type size and Android’s 200% font scale. | Exercise screen readers, system link verification, rotation, storage exhaustion and a live tile outage on physical devices. |

## Integrated checks

| Command | Observed result |
| --- | --- |
| `npm run build:cloudflare` | Exit 0. Published the verified local edition above, all 22 regional packs, and hosted reminder lookups. |
| `node --test --test-concurrency=2 tests/*.test.mjs` | Exit 0. 215 passed, 0 failed. One earlier high-concurrency rerun timed out on the home-point browser fixture. The isolated test and the lower-concurrency public suite passed. |
| `npm run test:cloudflare` | Exit 0. Wrangler dry run and 19 passed, 0 failed. The bundled native replay caught a Workerd redirect-option incompatibility that was fixed before the passing run. |
| `cargo test --locked --workspace --all-features` | Exit 0. 49 passed, 3 asset-driven cases ignored by the ordinary workspace command. |
| `CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUNNER=wasm-bindgen-test-runner cargo test --locked -p trash-core --target wasm32-unknown-unknown --tests` | Exit 0. 18 passed, including the shared public-destination and GPS fixtures. |
| `scripts/check-native-contracts.sh` | Exit 0. Four asset-aware Rust adapter tests and nine Node tests passed, including 1,978 agenda/locality cases. |
| `cargo run --locked -p trash-data -- validate` | Exit 0. 61 sources, 47 snapshots and 2,288 directory entries validated. |
| `target/native-python/bin/python scripts/weekly_update.py validate` | Exit 0. Local snapshot validation completed. |
| `target/native-python/bin/python scripts/audit_rule_scopes.py --check target/native-verification/rule-scopes.json` | Exit 0. Checked reviewed local rule scopes. |
| `scripts/test-swift-binding.sh target/native-contract-sorting` | Exit 0. macOS host Swift binding smoke passed. Apple Foundation data, transport and lookup sources typechecked on this host. |
| `scripts/build-ios.sh` | Exit 1. Host binding generation succeeded. The build stopped at `xcodebuild -version` because `/Library/Developer/CommandLineTools` is active and full Xcode is unavailable. |
| `apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0, 3 instrumentation cases passed, 0 failures. The release AAB was generated. A prior attempt hit a stale accessibility node during UI recomposition. The test now reacquires nodes and waits for the native card before switching cities. |

Requesting APNs sandbox and FCM HTTPS roots from the host reached HTTP/2 endpoints. APNs returned HTTP 405 with a stream protocol error for the HEAD probe, and FCM returned HTTP 404 for its root. These probes used no credentials or device tokens. The provider acceptance gates require actual authenticated sends.

## Android package and launch results

The debug APK was 58,212,220 bytes. The unsigned release AAB was 24,584,272 bytes with SHA-256 `c2a63b84bbbc093916e12e69a38457d56dee787e820a6a369a10912aba35a380`. `jarsigner -verify` reported an unsigned archive. A locally debug-key-signed release APK was 49,102,802 bytes. Its installation succeeded on the arm64 Android 15 emulator.

With Wi-Fi and mobile data disabled, five force-stop launches of the release APK all returned status `ok`. Android's `am start -W` reported `TotalTime` values of 355, 295, 531, 285 and 585 ms. Those process-cold first-frame samples had a 355 ms median. They used an installed package and a warm emulator filesystem. Data-ready timing, on-device memory and map gesture latency are pending on physical devices.

The Kotlin and UI instrumentation cases passed offline sorting and conditional clothing, a published-time update with damaged/incompatible rollback, and a cold English public item link followed by Chinese search and municipality switching. The Linux x86_64 emulator workflow and the Apple simulator workflow are configured for CI. The local runtime evidence is Android arm64.

## Native size and performance

Run the release-mode host benchmark with `cargo build --locked --release -p trash-mobile --example mobile_benchmark`, then `/usr/bin/time -l target/release/examples/mobile_benchmark dist/editions`. This measures parsed Rust operations on the Apple M3 Max with a warm filesystem. The cold samples create new handles. It excludes system map rendering and network transfer.

| Operation | Samples | Minimum | Median | Maximum |
| --- | ---: | ---: | ---: | ---: |
| Cold sorting edition open | 5 | 60.378 ms | 65.155 ms | 68.988 ms |
| Cold open plus first Taipei verdict | 5 | 63.814 ms | 65.382 ms | 69.591 ms |
| Warm exact search | 25 | 0.280 ms | 0.281 ms | 0.343 ms |
| Warm phonetic search | 25 | 0.344 ms | 0.347 ms | 0.382 ms |
| Cold Taichung region open and index | 5 | 79.314 ms | 80.218 ms | 81.895 ms |
| Warm Taichung bounds query | 25 | 0.310 ms | 0.313 ms | 0.675 ms |

Peak process RSS was 349,683,712 bytes including repeated cold samples. A preliminary eager rule expansion measured 616,120,320 bytes in the same benchmark process. Published pack sizes were 10,708,631 bytes for sorting, 550,602 for boundaries, 1,629,386 for Taipei, 7,823,464 for New Taipei and 16,171,724 for Taichung. Full pack byte lengths and SHA-256 digests are in the edition manifest. Host regression budgets for this dataset on the M3 Max are 100 ms median cold sorting plus verdict, 1 ms median warm search, 130 ms median cold Taichung indexing, and 2 ms median bounds query. Physical-device budgets need release builds measured on the target hardware.

Local raw logs and measurements are under `target/native-verification/`. The release workflow and operator steps are in the native runbook. [Native build and release](native-release.md)

### Android release timing on the emulator

This run used an Apple M3 Max host and the `sdk_gphone64_arm64` Android 15/API 35 emulator at `1080 × 2400`, density 420, font scale 1.0. The app was compiled in Release and signed with the local debug key for installation. The bundled run used the packaged sorting index. The cached run used local edition `579132fefde5d6c20bd4fb5a7c3638fb759f5d6e38eab99a715157b6da23e78c` with verified sorting, Taipei and Taichung pack bytes staged into its private store on the test emulator. Wi-Fi and mobile data were off for the measurements.

| Check | Observed result |
| --- | --- |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:assembleRelease :app:bundleRelease :app:connectedDebugAndroidTest` | Exit 0 in 49 seconds. 13 instrumentation tests passed, 0 failed, 0 skipped. Unsigned AAB 24,882,458 bytes, SHA-256 `c43a70ee2a706dd46c61325282ba9a16e1d293f47bc14c61bc791475121b3121`. The locally signed release APK was 49,825,597 bytes and `apksigner verify` exited 0. |
| `python3 scripts/benchmark-android-startup.py --adb target/android-sdk/platform-tools/adb --serial emulator-5554 --samples 5`, bundled sorting | Exit 0. Initial display took 353, 446, 405, 337 and 372 ms, median 372 ms. Full display took 525, 665, 667, 537 and 574 ms, median 574 ms. The sorting search field loaded on all five process-cold launches. |
| Same five-launch command with the cached edition active | Exit 0. Initial display took 284, 344, 461, 376 and 349 ms, median 349 ms. Full display took 480, 533, 701, 689 and 599 ms, median 599 ms. The sorting search field loaded on all five process-cold launches. Both sets of samples used a warm emulator filesystem. |
| Warm sorting query, five samples | The visible result for `bamboo` included 竹蓆 on every run. The final search slice in each trace took 3.119, 3.552, 2.965, 2.108 and 2.484 ms, median 2.965 ms. Each sample includes the binding and Rust lookup. |
| Cached Taichung regional index, one sample | The release app opened 軍功東街7號 from a public link. The region contains 38,268 source schedule records. The region load and index trace took 149.612 ms. The process reported `VmRSS` 201,216 KiB before opening the link and 288,300 KiB afterward. Its process-lifetime `VmHWM` rose from 211,408 to 306,280 KiB during the same interval, which included detail rendering. |
| Taipei offline map, five 445 px horizontal pans of 300 ms each | The Taipei pack contains 4,012 source schedule records. The camera-idle bounds-query slices were 1.348, 2.109, 1.955, 2.098 and 1.518 ms, median 1.955 ms. The MapLibre surface presented 38–39 frames per run. Per-run median presentation intervals ranged from 16.418 to 16.765 ms and the largest interval was 33.253 ms. This used the bundled neutral style and cached collection markers. |

Raw per-run traces and presentation timestamps are under `target/native-verification/android-performance/final/`. Use 1,000 ms median full display and 4 ms median bounds query as provisional regression thresholds on the same emulator and edition. Test the licensed tile provider and establish physical-device performance budgets on signed hardware. [Android release measurement commands](native-release.md#device-release-gates)

### iOS release timing on the simulator

This run used the Apple M3 Max host, Xcode 27.2 and the arm64 iPhone 15 Pro simulator on iOS 17.2 (21C62). The dedicated simulator ran the optimized Release app. Launch samples started new processes on a warm host filesystem. The bundled phase had no active edition. The cached phase used verified sorting, Taipei and Taichung packs from edition `579132fefde5d6c20bd4fb5a7c3638fb759f5d6e38eab99a715157b6da23e78c` on 8 December 2026 Taiwan civil time. Sorting and bounds measurements used local data. The simulator retained host network access.

| Measurement | Five samples | Median |
| --- | --- | ---: |
| Bundled launch to responsive first frame | 515.565, 508.905, 512.611, 517.250, 506.738 ms | 512.611 ms |
| Bundled sorting open | 52.919, 53.737, 55.894, 56.004, 52.355 ms | 53.737 ms |
| Warm search alternating `sofa` and `sof` | 0.402, 1.545, 0.399, 1.638, 0.396 ms | 0.402 ms |
| Cached launch to responsive first frame | 499.103, 505.982, 504.977, 502.730, 503.487 ms | 503.487 ms |
| Cached sorting open | 58.857, 59.750, 59.368, 59.078, 60.325 ms | 59.368 ms |
| Taichung cached region open and index | 84.638, 82.697, 83.427, 84.538, 82.203 ms | 83.427 ms |
| Peak physical app footprint while opening the Taichung region | 188.812, 189.107, 184.077, 182.619, 188.320 MB | 188.320 MB |
| Taipei bounds query after a horizontal map pan | 6.494, 6.534, 6.543, 6.357, 6.365 ms | 6.494 ms |

The release build for the iOS device destination exited 0. Its unsigned executable was 9,767,648 bytes, SHA-256 `e6b33e2360f5daafca3c9a5a4edf36cc0248e87d5c870c9413e03164cef77f8a`. The uncompressed app contained 21,089,247 bytes of files, including 11,259,179 bytes of bundled sorting resources. The optimized simulator `EliseWaitPerformance` build-for-testing exited 0. The bundled `test-without-building` invocation exited 0 with 2 passed, 0 failed, 0 skipped in 34.476 seconds. The cached invocation exited 0 with 3 passed, 0 failed, 0 skipped in 80.162 seconds. The raw bundles are `target/ios-performance-bundled-release.xcresult` and `target/ios-performance-cached-release.xcresult`. [iOS release timing commands](native-release.md#device-release-gates)

The Taichung pack was 16,171,724 bytes and contained 38,268 schedule records. The Taipei pack was 1,629,386 bytes and contained 4,012. Five alternating drags moved each pan across half the visible map width. The map metric covers the local bounds query after the camera changes. Rendering cadence and tile delivery remain physical-device checks. Provisional regression thresholds on this simulator and edition are 750 ms median responsive launch time, 85 ms median sorting open, 2 ms maximum warm search, 125 ms median Taichung indexing, 220 MB peak footprint and 10 ms median Taipei bounds query.

During the first dense-map run, XCTest took about 25 seconds per accessibility snapshot. A process sample found MapKit enumerating pin visibility through repeated main-thread hit testing. Places now exposes a localized accessibility summary for the map and uses the adjacent accessible list for stop selection with VoiceOver. Touch interaction with the map remains enabled. The `RegionalJourneyTests/testCachedTimetableOpensWithMapVisible` regression asserted the localized summary and opened the address-only stop from the list while the map was shown. It exited 0 with 1 passed, 0 failed, 0 skipped on each iOS 17.2 simulator. The iPhone 15 Pro English run took 14.553 seconds and the iPad Pro 11-inch Traditional Chinese run took 11.564 seconds.

## Next external check

Run the signed device journeys from the handoff with APNs sandbox, FCM test-project, and Android map-provider configuration. After device verification, an operator can run retained R2 publication and the store internal tracks. [Acceptance matrix](native-app-implementation-plan.md#acceptance-matrix)

## Fleet replay follow-up

New Taipei route `234078` replays two positions over December 4, 2026 schedule data. A current report can identify a route vehicle and a corroborated predecessor can establish passed, current and upcoming positions. The native route path uses the previous report from the shared relay. The browser can additionally compare consecutive reports retained within an open view. Tainan replays the two North District fixes from the browser test. Adjacent reviewed stops and the same vehicle establish forward progress. A missing report breaks continuity, and reviewed assignments can disable the stop count. Native history holds up to eight reports while the map is active. Neither replay reads a municipal endpoint. Kaohsiung edition packs carry the two browser-reviewed arrival routes, their supported materials and 14 narrower estimate scopes. The native estimate checks the exact municipality, run, material and published visit. The app clears expired windows and replays missing, duplicate, stale and wrong-weekday rows without a municipal request.

| Check | Result |
| --- | --- |
| `cargo test --locked -p trash-core -p trash-mobile --tests` | Exit 0. 25 passed, 0 failed, 3 release-data tests ignored under this invocation. The four mobile tests pass when separately run with the generated edition and sorting paths and `--include-ignored`. |
| `CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUNNER=wasm-bindgen-test-runner cargo test --locked -p trash-core --target wasm32-unknown-unknown --test stop_live` | Exit 0. 5 passed, 0 failed. |
| `node --test tests/new-taipei-{live,review}.test.mjs tests/tainan-live.test.mjs tests/gushan-live.test.mjs cloudflare/new-taipei.test.mjs` | Exit 0. 28 passed, 0 failed. This includes the restricted New Taipei relay's shared reads and quota behavior, and the existing Kaohsiung browser baseline. |
| `scripts/test-swift-binding.sh target/native-contract-sorting` | Exit 0. Swift host binding smoke passed. The fleet HTTP and UniFFI code typechecked on macOS with an isolated origin declaration. SwiftUI code parsed with the command-line compiler. |
| `apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0, 47 seconds. 3 passed, 0 failed, 0 skipped on the Android 15 arm64 emulator. These are the existing edition and navigation cases. The debug APK is 58,392,004 bytes and the unsigned AAB is 24,672,643 bytes, SHA-256 `6691a0535b189784a03b073deb8260118a9c6106e3bde5dcd83bf5b007d9d2b5`. |

The local follow-up edition is `af795d37c339c0d6aac52793177f48bec8d2d4672c9be64c7ae20d88060dedfa` and its Kaohsiung pack is 6,016,918 bytes. The Worker edition, native calendar and native sorting suites passed 5 tests with 0 failures.

Native foreground transitions, request counts, timeout and quota handling by source still need app-level tests. No native municipal access or physical-device results were inferred from relay fixtures. The native capabilities gate continues to require publisher decisions before enabling municipal reads.

## Fleet and iOS smoke follow-up

Native Kaohsiung playback now uses the same published Gushan position fixture as the browser. It distinguishes a location on the reviewed street, confirmed stop order, and an estimate based on a directly observed upstream dwell. An independently usable city estimate takes precedence. A native edition carries the browser model list with the route signature, stream, evidence dates and time bands used by the selection logic. The released list is empty. Only the replay fixture supplies a qualified model. The city feed index checks the date and age of a received HTTP response separately from vehicle GPS timestamps. Chiayi uses the same crossing coordinates, official source labels, plate and southbound evidence as the browser and withdraws a sighting after conflicting reports.

Both clients share the Rust per-URL cadence, which persists the minimum interval across map reopen, applies bounded exponential failure backoff and interprets numeric and date-form `Retry-After` values. Their mutable observation histories remain in memory. The synthetic Android transport exercised the Compose polling path under map visibility changes, lifecycle transitions and connectivity loss. Those cases use injected responses or suspended reads and require no municipal access.

| Check | Result |
| --- | --- |
| `ELISE_EDITION_DIR="$PWD/target/native-gushan-editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 62 passed, 0 failed, 0 ignored, with the three release-data tests enabled. |
| `npm run build:cloudflare` | Exit 0. Generated the web assets, Worker reminder index and locally verified edition from revision `b1c172b+local`. |
| `CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUNNER=wasm-bindgen-test-runner cargo test --locked -p trash-core --target wasm32-unknown-unknown --test stop_live --test fleet` | Exit 0. 12 passed, 0 failed. |
| `node --test tests/gushan-{live,in-service-positions}.test.mjs tests/new-taipei-{live,review}.test.mjs tests/{tainan,taichung,chiayi}-live.test.mjs tests/chiayi-corridor.test.mjs cloudflare/new-taipei.test.mjs` | Exit 0. 39 passed, 0 failed. |
| `npm run test:cloudflare` | Exit 0. Wrangler dry run built the Worker and 19 tests passed with 0 failures, including simulated native push and legacy Web Push. |
| `apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0, 53 seconds. 5 passed, 0 failed, 0 skipped on API 35 arm64. Debug APK 58,801,764 bytes. Unsigned release AAB 24,838,713 bytes, SHA-256 `e91de7d24891f6a9b4da4bd2e2ace68d709753b488926ea50dc865ee11e83bda`. |
| `scripts/test-swift-binding.sh target/native-contract-sorting` and Swift host fleet typecheck | Exit 0. The binding smoke and host typecheck passed. The changed SwiftUI and UI test files parsed successfully. |
| `xcodegen generate --spec apps/ios/project.yml` | Exit 0 after generation of the sorting bundle. The generated scheme lists `EliseWaitUITests.xctest`. `xcodebuild -version` exited 1 because the selected developer directory contains Command Line Tools only. The iOS UI test still needs a simulator run. |

The five Android instrumentation tests also passed with the emulator set to `America/Los_Angeles` while the local dates in Los Angeles and Taiwan differed. These tests cover edition recovery, native sorting, and fleet lifecycle, and leave the complete device agenda journey open. The emulator setting was restored to `Asia/Taipei`.

The local follow-up edition `579132fefde5d6c20bd4fb5a7c3638fb759f5d6e38eab99a715157b6da23e78c` opened all 22 regional packs. Its Kaohsiung pack is 6,016,938 bytes, SHA-256 `a7af4a8f102dcd233534e9589ffe9e07dc06ba9d5105abe01433437c5247dcdb`. Approval, real-device delivery and publisher-specific native network checks retain the requirements in the release runbook. [Release runbook](native-release.md#domains-maps-and-fleet-access)

## Reminder queue and native navigation follow-up

The Worker alarm and Axum SQLite queue validate the same dated weekly fixture through their respective timetable readers. Both send the first reminder, skip the suspended second week, and resume the third. A fixture also confirms that the same save request replays before timetable validation and that an edit against a changed published timetable returns `pickup_changed`. The loopback Axum API keeps authenticated list and cancellation available after the last provider is disabled. The SQLite queue uses a separate 45-second claim with a bounded timetable lookup and provider subprocess. One process can recover another process's abandoned claim, and edits or cancellation invalidate its right to update the job. This lease does not make provider sends exactly once when a process stops after provider acceptance. Retries preserve the occurrence identifier. Authentication tests used synthetic credentials and no live APNs or FCM sends.

Native reminder edits now keep the selected reminder's target when the page was opened from another stop. Unchanged input keeps the same mutation ID for a retry. Both views refresh the reminder list after a revision conflict. iOS reminder requests use a redirect-disabled session for authenticated traffic. Warm route and stop links are treated as new navigation events, including a second tap on the same link. Android instrumentation followed the same address-only stop link after leaving its detail, saved it, recreated the activity and found both the stop and saved state. This test delivered an explicit Android intent. Signed automatic link verification remains open.

| Check | Observed result |
| --- | --- |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 65 passed, 0 failed, 0 ignored, including 8 Axum tests. |
| `CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUNNER=wasm-bindgen-test-runner cargo test --locked -p trash-core --target wasm32-unknown-unknown --tests` | Exit 0. 28 passed, 0 failed. |
| `npm run build:cloudflare` and `npm run test:cloudflare` | Exit 0. 19 Worker tests passed, including shared weekly scheduling, provider simulations, and legacy Web Push. |
| `node --test tests/*.test.mjs` | Exit 0. 216 passed, 0 failed, 0 skipped. This includes the running Axum native API and legacy Web Push integration tests. |
| `apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0, 52 seconds. 6 passed, 0 failed, 0 skipped on the API 35 arm64 emulator. Debug APK 58,801,572 bytes. Unsigned release AAB 24,838,546 bytes, SHA-256 `5037e49e1348b07bc337501cbe050e1bbd58720cbb0a31c814724d88400bcbc2`. |
| `scripts/test-swift-binding.sh target/native-contract-sorting` and Swift source parsing | Exit 0. macOS binding smoke passed and all iOS application sources parsed. Full Xcode, iOS simulator execution and signed binaries remain unverified. |

## Internal release workflow and tablet-width follow-up

The native release workflow still defaults to packaging. The operator can request internal TestFlight upload or a Play internal-track edit independently for the selected platform. Play verifies the version and SHA-256 returned for the uploaded AAB before committing its internal track. Apple exports an internal-only candidate with the requested build number and checks the archive entitlement and IPA identity. A provider request was simulated for Play. Neither store received an upload in this run. [Store release instructions](native-release.md#store-packaging)

| Check | Observed result |
| --- | --- |
| `node --test tests/native-store-release.test.mjs` | Exit 0. 4 passed, 0 failed. A fixture verified the Google OAuth signature, internal track, version and hash checks, edit cleanup on rejection, and reconciliation after an ambiguous commit. Apple export and upload plist generation preserved the build number and restricted uploads to internal TestFlight. |
| `node --test tests/*.test.mjs` | Exit 0. 220 passed, 0 failed, 0 skipped. |
| `scripts/package-android-release.sh` with an isolated local keystore and build `42` | Exit 0. Gradle built the AAB and `jarsigner` verified it. The script matched the actual certificate against the requested alias. The local fixture certificate is self-signed and timestamp-free. `jarsigner` also reported that some entries differ between its archive and streaming readers. The 24,857,389-byte AAB SHA-256 is `3a45193d4374785511a02cabf4a961214873866d5f3c40c5da706d45e5b8c861`. The fixture is retained at `target/android-release-fixture/app-build-42-local-fixture.aab`. |
| Android API 35 arm64 instrumentation at `1600 × 2000`, density `220`, font scale `1.35` | 6 passed on rerun, 0 failed, 0 skipped. The first run had one test failure because it tried to use the compact-layout back button in a split view. The test now uses the already-visible search field on wide layouts. The emulator's original size, density and font settings were restored. |
| Xcode host | `xcodebuild -version` reports Xcode 27.2 (27B52). `xcodebuild -showsdks` and `xcrun simctl list runtimes` exit 69 pending the user's Xcode license review. Simulator and signed iOS build evidence remain pending. |

## Edition integrity and recovery follow-up

The fixture edition was `579132fefde5d6c20bd4fb5a7c3638fb759f5d6e38eab99a715157b6da23e78c` from `b1c172b+local`. Both clients now verify the raw manifest digest before installing a candidate. An invalid manifest or pack advances to the next published candidate. Cancellation and storage failures end the update. The shared store validates sorting and the requested region before switching the active pointer under an exclusive file lock. A fixture blocks the old region's metadata write and verifies that the previous pointer and timetable still open. The fixture simulates a failed write. A full-device storage exhaustion run is outstanding.

| Check | Observed result |
| --- | --- |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 66 passed, 0 failed, 0 ignored, including three edition tests. An earlier run exposed colliding Axum fixture directories. Temporary directories now include a process-local sequence. |
| `CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUNNER=wasm-bindgen-test-runner cargo test --locked -p trash-core --target wasm32-unknown-unknown --tests` | Exit 0. 28 passed, 0 failed, 0 ignored. |
| `node --test --test-concurrency=2 tests/*.test.mjs` | Exit 0. 220 passed, 0 failed, 0 skipped. |
| `npm run test:cloudflare` | Exit 0. Wrangler dry run and 20 Worker tests passed. Local Miniflare R2 retained both immutable objects across a Worker restart, served their cache headers, and restored the old pointer without deleting the newer object. Public HTTPS and production R2 still require operator verification. |
| `npm run build:cloudflare` | Exit 0. Rebuilt the same edition and all 22 regional packs after moving the shared coverage inputs into the standalone data build. |
| `scripts/check-native-contracts.sh` | Exit 0. 5 Rust adapter tests and 10 Node tests passed, including 1,978 browser/WASM agenda and locality comparisons. |
| `ELISE_EDITION_DIR="$PWD/target/native-m5-editions" cargo test --locked -p trash-mobile --test releases all_published_regions_are_readable_and_taipei_home_matches_browser_reference -- --include-ignored` | Exit 0, 1 passed, 0 failed. The current reader verified and opened all 22 packs from retained edition `af795d37c339c0d6aac52793177f48bec8d2d4672c9be64c7ae20d88060dedfa`. |
| `node scripts/publish-mobile-edition.mjs STAGE directory DESTINATION [EDITION_ID]` with the retained stage, current stage and retained ID in sequence | All three invocations exited 0. Verified pointer order before and after rollback and byte-compared both immutable manifests with their stage copies. Local result is under `target/native-retained-publish.1Baib3l4`. |
| `ELISE_EDITION_DIR="$PWD/dist/editions" scripts/test-swift-binding.sh target/native-contract-sorting` | Exit 0. macOS host binding smoke and Swift edition download fallback passed, including the tampered manifest and damaged pack. |
| `apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 1 minute 13 seconds. 7 passed, 0 failed, 0 skipped on API 35 arm64. The edition case covers fallback and cancellation. The debug APK was 58,806,572 bytes. The unsigned release AAB was 24,841,667 bytes, SHA-256 `128e34fff60862168f81127beb0e7548bdf2b30b7ac1f9b785c43918995c5c9f`. Earlier runs exposed an Android-incompatible standard-library lock and missing standalone data inputs. The rerun used an Android-compatible lock and staged both data inputs before bundling. |
| `apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest` with API 35 arm64 set to `1600 × 2000`, density `220`, font scale `1.35` | Exit 0 in 47 seconds. 7 passed, 0 failed, 0 skipped. Restored the previous size, density and font scale. |

## Full Xcode build and simulator checks

Xcode 27.2 (27B52) passed its first-launch check. The first XCFramework build passed a parent directory of the requested output as the headers input. Separating the headers from the output fixed packing. The first Swift app build found that a UniFFI-generated `Context` masked the SwiftUI representable context in `PickupMap`. Qualifying the SwiftUI type fixed both Apple targets. The iOS job now exercises iPhone and iPad simulators and uploads both result bundles.

| Command | Observed result |
| --- | --- |
| `ELISE_RELEASE_DIR="$PWD/dist" scripts/build-ios.sh` | Exit 0. Built the arm64 device and arm64 simulator Rust libraries, created the XCFramework and generated the Xcode project. Used the local edition recorded above. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. Unsigned arm64 iOS executable, 9,093,432 bytes, minimum OS 17.0, SDK 27.2. `codesign -dv` confirmed the bundle was unsigned. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination 'platform=iOS Simulator,id=5DA2342B-9794-457A-8526-A78879D025E8' -derivedDataPath target/ios-local -resultBundlePath target/ios-local-iphone-bilingual.xcresult -parallel-testing-enabled NO CODE_SIGNING_ALLOWED=NO test` | Exit 0 on the arm64 iPhone 15 Pro, iOS 17.2 (21C62). 2 passed, 0 failed, 0 skipped. Bundled data returned Taipei food scraps and New Taipei general waste. The native UI confirmed the New Taipei handoff in both English and Traditional Chinese. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination 'platform=iOS Simulator,id=B1235933-D51D-4121-A6CE-57A7DA801DEB' -derivedDataPath target/ios-local -resultBundlePath target/ios-local-ipad-bilingual.xcresult -parallel-testing-enabled NO CODE_SIGNING_ALLOWED=NO test-without-building` | Exit 0 on the arm64 iPad Pro 11-inch (4th generation), iOS 17.2 (21C62), at Accessibility Medium text size. 2 passed, 0 failed, 0 skipped. The split view passed the same bilingual handoff. The original text size was restored. |

## iOS directory, route and saved-stop navigation

The directory, map and incoming destinations now share stop selection. Compact layouts open a selected stop directly. “Show this route” clears the stop search and returns to the route list. The fixture uses the released sorting pack and a separately staged two-stop timetable with address-only records. The first UI attempt confirmed the saved ID on disk after termination, but tried to locate a Home row before scrolling it into view. The corrected test scrolls to the saved row by stable ID and opens it from Home.

| Check | Observed result |
| --- | --- |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination 'platform=iOS Simulator,id=5DA2342B-9794-457A-8526-A78879D025E8' -derivedDataPath target/ios-regional -parallel-testing-enabled NO CODE_SIGNING_ALLOWED=NO build-for-testing` | Exit 0, including the new regional UI test target code. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. Updated arm64 iOS executable was 9,102,720 bytes. The app bundle is unsigned. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination "platform=iOS Simulator,id=$device" -derivedDataPath target/ios-regional -resultBundlePath "target/ios-regional-$family-bundled.xcresult" -parallel-testing-enabled NO -skip-testing:EliseWaitUITests/RegionalJourneyTests CODE_SIGNING_ALLOWED=NO test-without-building` with the regional fixture deactivated | iPhone 15 Pro and iPad Pro 11-inch, arm64 iOS 17.2. Both exited 0 with 2 passed, 0 failed, 0 skipped. |
| `node scripts/stage-ios-regional-fixture.mjs "$device" target/ios-regional/Build/Products/Debug-iphonesimulator/EliseWait.app dist/editions`, then `TEST_RUNNER_ELISE_REGIONAL_FIXTURE=1 TEST_RUNNER_ELISE_REGIONAL_LANGUAGE="$language" xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination "platform=iOS Simulator,id=$device" -derivedDataPath target/ios-regional -resultBundlePath "target/ios-regional-$family-verified.xcresult" -parallel-testing-enabled NO -only-testing:EliseWaitUITests/RegionalJourneyTests CODE_SIGNING_ALLOWED=NO test-without-building` | Both exited 0 with 1 passed, 0 failed, 0 skipped. English on iPhone 15 Pro took 30.817 seconds. Traditional Chinese on iPad Pro 11-inch took 28.552 seconds. Search opened the 19:30 address-only stop; the route view exposed the second stop; after relaunch, Home reopened the original stop and removed the favorite. The fixture was deactivated on both simulators after the runs. |

The simulator values were `family=iphone` on `5DA2342B-9794-457A-8526-A78879D025E8` and `family=ipad` on `B1235933-D51D-4121-A6CE-57A7DA801DEB`. The PR workflow stages its fixture only after the bundled-data tests and checks that the regional test actually ran.

## Home location and permission fallback

Both native clients now verify a home point against Taiwan’s boundaries before saving it. This matches the browser editor and keeps the previous home when a valid latitude and longitude cannot be assigned to a municipality. The acceptance tests use the browser fixture point `25.033964, 121.564472` (Xinyi District, Taipei), then try `0, 0` and confirm the Taipei point remains after reopening the app. They also exercise the system location-permission denial and manual municipality selection. The iOS coordinate fields use Next and Done to move focus and dismiss the keyboard.

| Check | Observed result |
| --- | --- |
| `node --test tests/location-boundaries.test.mjs tests/home-point-browser.test.mjs tests/home-saved-stops-browser.test.mjs` | Exit 0. 6 passed, 0 failed, 0 skipped. The browser reference now explicitly checks that an unresolvable point preserves the prior home. |
| `node --test --test-concurrency=2 tests/*.test.mjs` | Exit 0. 220 passed, 0 failed, 0 skipped in 63.565 s. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination "platform=iOS Simulator,id=$device" -derivedDataPath target/ios-home -resultBundlePath "target/ios-home-$family-full.xcresult" -parallel-testing-enabled NO CODE_SIGNING_ALLOWED=NO -skip-testing:EliseWaitUITests/RegionalJourneyTests test-without-building` after `build-for-testing` and `xcrun simctl privacy "$device" reset location tw.elisewait.app` | Exit 0 on the same iPhone 15 Pro and iPad Pro 11-inch simulators. 3 passed, 0 failed, 0 skipped on each. The new Home UI case took 45.348 s on iPhone and 43.551 s on iPad. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. The unsigned arm64 iOS executable was 9,178,248 bytes. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 42 s. 8 passed, 0 failed, 0 skipped on the API 35 arm64 phone configuration. The unsigned AAB was 24,842,602 bytes, SHA-256 `10be3c52aa51e4a0f00b3473e8dbbcad0849ad04f1e7a51d93def1c0d6473304`. The Compose test uses semantic actions for app controls and UiAutomator for the system permission dialog. Earlier pixel-driven test attempts missed controls near the viewport edge. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest` with API 35 arm64 set to `1600 × 2000`, density `220`, font scale `1.35` | Exit 0 in 26 s. 8 passed, 0 failed, 0 skipped. Restored the emulator’s previous size, density and font scale. |

## Municipality-scoped Home preview

New home saves retain the municipality established by boundary validation. Older native installs that stored only coordinates resolve the municipality with the active or bundled boundaries. The shared preview uses the point only in its home municipality. Changing the selected municipality clears the old preview and uses the new municipality’s timetable, while explicit favorites can still appear across municipal boundaries.

| Check | Observed result |
| --- | --- |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 67 passed, 0 failed, 0 ignored. At a fixed Taiwan date, the binding returned the nearby Taipei stop in Taipei, the New Taipei address-only stop after switching, and the saved Taipei stop in both. A point with no resolved municipality left the selected municipality’s timetable available. |
| `node --test tests/home-point-browser.test.mjs tests/home-saved-stops-browser.test.mjs` | Exit 0. 2 passed, 0 failed, 0 skipped. The reference includes changing municipalities with a previously saved home point. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 1 minute 7 seconds. 8 passed, 0 failed, 0 skipped on API 35 arm64. The Home journey verified that selecting New Taipei keeps the saved home’s Taipei municipality. Unsigned AAB 24,847,305 bytes, SHA-256 `546c762ee2470cb5530439ec3db5e4bf870356619b9b772c525677f3ade51c69`. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest` with API 35 arm64 set to `1600 × 2000`, density `220`, font scale `1.35` | Exit 0 in 28 s. 8 passed, 0 failed, 0 skipped. Restored the previous emulator display settings. |
| `ELISE_RELEASE_DIR="$PWD/dist" scripts/build-ios.sh`, followed by `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0 for both. Regenerated Swift bindings and both XCFramework slices. The unsigned arm64 iOS executable was 9,200,720 bytes. |
| `node scripts/stage-ios-regional-fixture.mjs "$device" target/ios-home/Build/Products/Debug-iphonesimulator/EliseWait.app dist/editions`, then `TEST_RUNNER_ELISE_REGIONAL_FIXTURE=1 TEST_RUNNER_ELISE_REGIONAL_LANGUAGE="$language" xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination "platform=iOS Simulator,id=$device" -derivedDataPath target/ios-home -resultBundlePath "target/ios-home-area-$family-regional-final.xcresult" -parallel-testing-enabled NO -only-testing:EliseWaitUITests/RegionalJourneyTests CODE_SIGNING_ALLOWED=NO test-without-building` after `build-for-testing` | Exit 0 on each device with 2 passed, 0 failed, 0 skipped. English on iPhone 15 Pro and Traditional Chinese on iPad Pro 11-inch used iOS 17.2. English on iPhone 18 Pro used iOS 27.2 (`family=ios27`, `device=A1CEF716-DE8D-4372-9107-862DD08ED8BF`). Each switched Taipei → New Taipei → Taipei using legacy home coordinates. Only the selected municipality’s unfavorited fixture stop appeared. The fixtures were deactivated after the runs. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination "platform=iOS Simulator,id=$device" -derivedDataPath target/ios-home -resultBundlePath "target/ios-home-area-$family-bundled.xcresult" -parallel-testing-enabled NO -skip-testing:EliseWaitUITests/RegionalJourneyTests CODE_SIGNING_ALLOWED=NO test-without-building` after deactivating the fixture and resetting the simulator location prompt | Exit 0. 3 passed, 0 failed, 0 skipped on each iOS 17.2 simulator. The runs covered bundled sorting and denial, manual selection, and persistence of a newly validated home point. |

Earlier regional runs preserved the district filter from a previous journey. The fixture tests now supply a district context explicitly. The iOS 27.2 run also exposed an incorrect negative assertion: the address-only stop offers walking directions to its published address. The corrected test checks the link label across runtimes.

## Saved stops after an edition change

The native apps keep the last address of a favorite and recover names for legacy IDs when a cached timetable is available. A current regional pack can confirm that a stop is retired. An undownloaded region offers a download, and an older cached region reports what its own timetable contains. A retired favorite remains named and removable. Its detail exposes no new pickup reminder or directions based on the old record.

| Check | Observed result |
| --- | --- |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 67 passed, 0 failed, 0 ignored. The release test verifies saved-name recovery, omits an unknown ID from the recovered names, and distinguishes the old and new regional manifest IDs. |
| `ELISE_EDITION_DIR="$PWD/dist/editions" cargo test --locked -p trash-mobile --test releases -- --include-ignored` | Exit 0. 4 passed, 0 failed, 0 ignored in 15.36 s. The final run also verified name recovery through the cached previous regional pack while the newer pack was still missing. |
| `node --test tests/home-saved-stops-browser.test.mjs` | Exit 0. 1 passed, 0 failed, 0 skipped. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 40 seconds. 8 passed, 0 failed, 0 skipped on API 35 arm64. The test repeated the same address-only link, saved the stop, recreated the activity, then activated a revised regional pack with the same source revision and a different manifest ID. The favorite retained its address and could be removed. The unsigned AAB was 24,868,966 bytes, SHA-256 `fb8d893cd5a642504cc8c8de0cf38cfa9a00829372889026d634b11426449eb9`. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest` with API 35 arm64 at `1600 × 2000`, density `220`, font scale `1.35` | Exit 0 in 32 seconds. 8 passed, 0 failed, 0 skipped. The previous display and font settings were restored. |
| `ELISE_RELEASE_DIR="$PWD/dist" scripts/build-ios.sh`, then `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0 for both. The unsigned arm64 device executable was 9,279,144 bytes. The first Swift compile hit an assertion on the download error assignment inside a SwiftUI closure. The rerun moved the operation into its own method and explicitly assigned the view’s error state. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination "platform=iOS Simulator,id=$device" -derivedDataPath target/ios-retired -resultBundlePath "target/ios-retired-$family-$stage-final.xcresult" -parallel-testing-enabled NO -only-testing:"EliseWaitUITests/RegionalJourneyTests/$test" CODE_SIGNING_ALLOWED=NO test-without-building` after `build-for-testing`. Stage the base fixture for `testAddressOnlyStopOpensFromSearchAndSavedHome` and stage with `--retired` for `testRetiredStopRemainsIdentifiableAndRemovable`. Set `TEST_RUNNER_ELISE_RETIRE_PHASE` to `save` and `check` respectively. | All four invocations exited 0 with 1 passed, 0 failed, 0 skipped each. English on iPhone 15 Pro and Traditional Chinese on iPad Pro 11-inch used iOS 17.2 arm64. After the fixture changed, each Home list retained the published address, opened the retired state, and removed the favorite. The final retirement cases took 13.501 and 13.595 seconds. The fixture was deactivated on both simulators. |

## Native reminder recovery

After a confirmed save, the reminder list uses the job and revision returned by the server. After cancellation it removes the confirmed job locally. Both actions remain visible when a separate list request is unavailable. A revision conflict clears the stale edit and reloads the current job. A changed pickup offers an update and opens the affected stop for review, without submitting a replacement reminder. iOS recognizes an already denied notification permission before checking the delivery service.

| Check | Observed result |
| --- | --- |
| `node --test tests/native-api.test.mjs tests/pickup-reminders-browser.test.mjs tests/weekly-push.test.mjs cloudflare/native-reminders.test.mjs` | Exit 0. 8 passed, 0 failed, 0 skipped. Includes local Axum persistence and cancellation, Worker revision and timetable conflicts, provider simulations, and the browser reminder journeys in both languages. |
| `npm run test:cloudflare` | Exit 0. Wrangler dry run and 20 Worker tests passed. This includes the bundled native reminder API and legacy Web Push. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination "platform=iOS Simulator,id=$device" -derivedDataPath target/ios-reminder -resultBundlePath "target/ios-reminder-$family.xcresult" -parallel-testing-enabled NO -skip-testing:EliseWaitUITests/RegionalJourneyTests CODE_SIGNING_ALLOWED=NO test-without-building` after `build-for-testing` | Exit 0 on the iPhone 15 Pro and iPad Pro 11-inch simulators with iOS 17.2. Each had 6 passed, 0 failed, 0 skipped. Three reminder cases per run verified save replay and cancellation without a list request, revision refresh, and a changed pickup retaining the existing reminder. Each used fixture responses. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. The unsigned arm64 executable was 9,294,696 bytes. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 37 seconds. 11 passed, 0 failed, 0 skipped on the API 35 arm64 phone configuration. Three cases use the same fixture scenarios as Swift. The stop journey also checks the notification settings message when Android denies notification permission. Unsigned AAB 24,872,959 bytes, SHA-256 `2935fe998ccfe4cc463677052cda8979faf61d8214c0c6d7d9d8e0e546402847`. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest` with API 35 arm64 set to `1600 × 2000`, density `220`, font scale `1.35` | Exit 0 in 35 seconds. 11 passed, 0 failed, 0 skipped. In the first wide run, leaving the permission sheet interfered with a later favorite tap. The test now exercises denial after saving and recreating the activity. The emulator display settings were restored. |

## Notification tap routing and duplicate occurrences

Both apps retain up to 128 recently handled notification occurrence IDs per installation. Relaunching the app preserves this history. An older reminder tap can arrive after a different reminder without reopening the former stop. Android reads the occurrence from the Firebase launcher extras and from the app-created foreground notification tap. Ordinary public links still reopen the requested stop.

| Check | Observed result |
| --- | --- |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 68 passed, 0 failed, 0 ignored. The history fixture rejects malformed and previously accepted occurrences and evicts the oldest entries after 128. |
| `npm run test:cloudflare` | Exit 0. Wrangler dry run and 20 Worker tests passed, including the existing native payload and retry fixtures. |
| `ELISE_RELEASE_DIR="$PWD/dist" scripts/build-ios.sh`, then `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0 for both. Built both Apple Silicon slices and the unsigned arm64 device app, with a 9,311,032-byte executable. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination "platform=iOS Simulator,id=$device" -derivedDataPath target/ios-notification -resultBundlePath "target/ios-notification-$family.xcresult" -parallel-testing-enabled NO -skip-testing:EliseWaitUITests/RegionalJourneyTests CODE_SIGNING_ALLOWED=NO test-without-building` after `build-for-testing` | Exit 0 with 7 passed, 0 failed, 0 skipped on both the iPhone 15 Pro and iPad Pro 11-inch simulators, iOS 17.2. The Swift dispatcher test replayed taps before and after subscription, a previous occurrence after a newer tap, and a repeated occurrence in a new dispatcher with the same local settings. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.class=tw.elisewait.app.ReminderNavigationTest` | Exit 0 in 16 seconds. 1 passed, 0 failed, 0 skipped. The Activity journey exercised Firebase-form extras, recreation, the actual Android pending intent used for a foreground notification, a duplicate receipt and repeated public links. The first combined run timed out while destroying the Activity because the warm handler replaced its original Intent. The handler now consumes the new destination without replacing the launch Intent. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 45 seconds. 12 passed, 0 failed, 0 skipped on the API 35 arm64 phone configuration. Unsigned AAB 24,879,685 bytes, SHA-256 `dcffec374bf1a3d289feb5c2470f68d6f84c5371c7f8cd304cc834a0d10f7464`. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest` with API 35 arm64 at `1600 × 2000`, density `220`, font scale `1.35` | Exit 0 in 40 seconds. 12 passed, 0 failed, 0 skipped. Restored the emulator’s original display and font settings. |

These checks simulate notification handoff to the app. Provider delivery and notification-tray taps on signed physical devices still need separate verification.

## Map outages and cached timetables

Both apps show bilingual guidance when map tiles may be unavailable. The Places list reads the cached timetable independently of basemap tiles. The iOS directory uses a labeled Show map / Hide map action. MapLibre uses a bundled neutral style when the configured style cannot load and keeps the pickup, route and vehicle layers. The Android instrumentation test uses a missing local style asset so the real MapLibre error and recovery paths can run without an external provider.

| Check | Observed result |
| --- | --- |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 49 seconds. 13 passed, 0 failed, 0 skipped on the API 35 arm64 phone configuration. The missing-style test found the stop marker in the bundled style, tapped it and recovered the 19:30 fixture pickup. Unsigned AAB 24,881,629 bytes, SHA-256 `3b17b47cc2c41807af66fff587863d92ac62f0d8ccfb01b40cbf05dc7df85b16`. The first run raced the Compose mount in the test and failed to find the native map view. The final test waits for the map to mount before observing MapLibre. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest` | Exit 0 in 42 seconds. 13 passed, 0 failed, 0 skipped on API 35 arm64 at `1600 × 2000`, density `220`, font scale `1.35`. Wi-Fi and mobile data both reported off. The original display, font and mobile data settings were restored. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. Unsigned arm64 executable 9,327,928 bytes. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination "platform=iOS Simulator,id=$device" -derivedDataPath target/ios-notification -resultBundlePath "target/ios-map-$family-baseline.xcresult" -parallel-testing-enabled NO -skip-testing:EliseWaitUITests/RegionalJourneyTests CODE_SIGNING_ALLOWED=NO test-without-building` after `build-for-testing` | Exit 0 on the iPhone 15 Pro and iPad Pro 11-inch, iOS 17.2. Each had 8 passed, 0 failed, 0 skipped. The MapKit delegate test sent an incomplete render followed by a complete render and verified that the app reported failure and recovery in order. |
| `node scripts/stage-ios-regional-fixture.mjs "$device" target/ios-notification/Build/Products/Debug-iphonesimulator/EliseWait.app dist/editions`, then `TEST_RUNNER_ELISE_REGIONAL_FIXTURE=1 TEST_RUNNER_ELISE_REGIONAL_LANGUAGE="$language" xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination "platform=iOS Simulator,id=$device" -derivedDataPath target/ios-notification -resultBundlePath "target/ios-map-$family-regional-button.xcresult" -parallel-testing-enabled NO -only-testing:EliseWaitUITests/RegionalJourneyTests -skip-testing:EliseWaitUITests/RegionalJourneyTests/testRetiredStopRemainsIdentifiableAndRemovable CODE_SIGNING_ALLOWED=NO test-without-building` | Exit 0 with 3 passed, 0 failed, 0 skipped on each iOS 17.2 simulator. The new journey opened the address-only 19:30 stop while the map was visible. It took 15.295 seconds on iPhone 15 Pro in English and 10.983 seconds on iPad Pro 11-inch in Traditional Chinese. The fixture edition was `422a45dca66c6af6290eb70c76f8f6abdce1841a38539264dc7d84f418756cdb`. |
| Same staged iOS command with `-only-testing:EliseWaitUITests/RegionalJourneyTests/testCachedTimetableOpensWithMapVisible`, `family=ios27`, and `xcrun simctl ui "$device" content_size accessibility-medium` | Exit 0 with 1 passed, 0 failed, 0 skipped on iPhone 18 Pro, iOS 27.2. The English journey took 21.918 seconds. The simulator text size was restored and the staged edition was deactivated on all three simulators. |

The first iOS attempts tapped the switch label or panned the map while trying to scroll the list. The final journey uses the labeled map action and scrolls outside the inset map. iOS verifies the error callback and timetable navigation separately. A physical MapKit outage remains an acceptance check. [MapKit map-rendering delegate](https://developer.apple.com/documentation/mapkit/mkmapviewdelegate/mapviewdidfinishrenderingmap(_:fullyrendered:))

## iOS accessibility and large text

On iOS 17.2 at Accessibility Medium, the initial iPhone sorting audit found a small unlabeled disclosure chevron and flagged the long sorting placeholder. The iPad at the largest text size also fit Chinese picker labels into single-character columns and truncated the Places date. The disclosure is now one labeled row with an expanded or collapsed value. Sorting and Places show input instructions as wrapping text, and sorting dismisses the keyboard on Search or item selection. At the three largest Dynamic Type sizes, sorting and Places open details in a full-width stack. The two-column presentation remains available at smaller text sizes.

Native CI uses XCTest to audit element descriptions, hit regions and traits, and to verify the full-width flow at the largest Dynamic Type size. On iPhone the [workflow](../.github/workflows/native-ci.yml) also sets `TEST_RUNNER_ELISE_AUDIT_TEXT_LAYOUT=1` to check text clipping and Dynamic Type. Run `SortingJourneyTests/testSortingAccessibility` and `RegionalJourneyTests/testCachedPlacesAccessibility` with the staged regional fixture at both `large` (the standard size) and `accessibility-extra-extra-extra-large`. Set `TEST_RUNNER_ELISE_AUDIT_FULL_WIDTH=1` for the latter. [Apple accessibility audits](https://developer.apple.com/documentation/accessibility/performing-accessibility-audits-for-your-app)

| Check | Observed result |
| --- | --- |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. The unsigned arm64 executable was 9,606,992 bytes. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination "platform=iOS Simulator,id=$device" -derivedDataPath target/ios-notification -resultBundlePath "target/ios-a11y-$family-smoke-ci.xcresult" -parallel-testing-enabled NO -skip-testing:EliseWaitUITests/RegionalJourneyTests CODE_SIGNING_ALLOWED=NO test-without-building` after `build-for-testing` | Exit 0. 9 passed, 0 failed, 0 skipped on both the iPhone 15 Pro and iPad Pro 11-inch simulators on iOS 17.2. The runs covered the bilingual sorting journey, the new control audit and the existing Home location flow. |
| Same simulator invocation with result path `target/ios-a11y-$family-regional-ci.xcresult`, `-only-testing:EliseWaitUITests/RegionalJourneyTests` and `-skip-testing:EliseWaitUITests/RegionalJourneyTests/testRetiredStopRemainsIdentifiableAndRemovable` | Both iOS 17.2 simulators exited 0 with 4 passed, 0 failed, 0 skipped. The run covered address-only search and saved stops, the Places control audit, timetable access with the map visible, and switching the Home municipality. |
| Same simulator invocation with result path `target/ios-a11y-$family-largest-ci.xcresult`, `-only-testing:EliseWaitUITests/SortingJourneyTests/testSortingAccessibility` and `-only-testing:EliseWaitUITests/RegionalJourneyTests/testCachedPlacesAccessibility` | Exit 0. 2 passed, 0 failed, 0 skipped on each iOS 17.2 simulator at the largest Dynamic Type size. The English iPhone sorting and Places journeys took 7.367 and 15.022 seconds. The Traditional Chinese iPad journeys took 7.612 and 10.611 seconds. Both verified the full-width selection flow before opening the detail. |
| Same simulator invocation with result path `target/ios-a11y-$family-retired-ci.xcresult` and `-only-testing:EliseWaitUITests/RegionalJourneyTests/testRetiredStopRemainsIdentifiableAndRemovable` | Exit 0. 1 passed, 0 failed, 0 skipped on each iOS 17.2 simulator after restoring the original text size and staging the retired edition. The cases took 15.576 seconds on iPhone and 15.649 seconds on iPad. |
| Same staged fixture and build with `family=ios27` and the two largest-text XCTest selectors | Exit 0. 2 passed, 0 failed, 0 skipped on iPhone 18 Pro, iOS 27.2, in English. The cached Places control audit took 19.497 seconds and sorting took 10.050 seconds. |
| `TEST_RUNNER_ELISE_AUDIT_TEXT_LAYOUT=1 TEST_RUNNER_ELISE_AUDIT_LANGUAGE=en xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination "platform=iOS Simulator,id=$device" -derivedDataPath target/ios-notification -resultBundlePath target/ios-a11y-ios27-layout-ci.xcresult -parallel-testing-enabled NO -only-testing:EliseWaitUITests/SortingJourneyTests/testSortingAccessibility CODE_SIGNING_ALLOWED=NO test-without-building` at Accessibility Medium | Exit 65. 1 failed on iPhone 18 Pro, iOS 27.2, because the optional diagnostic reported one clipped-text issue on the guidance screen. The result included a screen capture but did not identify the element. The item name, disposal verdict and instructions were visible in the attachment. |
| `node --test --test-concurrency=2 tests/native-store-release.test.mjs` | Exit 0 with 4 passed, 0 failed, 0 skipped. The native CI workflow also parsed as YAML and its iOS shell block passed `bash -n`. |

For the regional phase, run `node scripts/stage-ios-regional-fixture.mjs "$device" target/ios-notification/Build/Products/Debug-iphonesimulator/EliseWait.app dist/editions`. Set `TEST_RUNNER_ELISE_REGIONAL_FIXTURE=1`, `TEST_RUNNER_ELISE_REGIONAL_LANGUAGE="$language"` and `TEST_RUNNER_ELISE_RETIRE_PHASE=save`. The largest-text phase uses `xcrun simctl ui "$device" content_size accessibility-extra-extra-extra-large`, `TEST_RUNNER_ELISE_AUDIT_FULL_WIDTH=1`, `TEST_RUNNER_ELISE_AUDIT_LANGUAGE="$language"` and the same regional fixture variables. Restore the text size and stage the retired edition with `--retired` before running the retirement case with `TEST_RUNNER_ELISE_RETIRE_PHASE=check`.

## Android accessibility and 200% font size

At `1080 × 1920`, density 420 and font scale `2.0`, the original sorting screen squeezed the municipality control into the space left by the language control. The keyboard covered the results viewport while the filters stayed fixed. The sorting controls now wrap and scroll with the results. The keyboard has a Search action, and that action or item selection releases keyboard focus. Sorting and Places scale the width required to show two panes, which gives a single reading pane to narrower windows at large font sizes. Cached Places rows use full-width targets.

The first cached-stop run found a crash when Back cleared the selection while Compose was recalculating the list. The list now reads a stable selection and tracks separate scroll positions for the directory and the selected stop. The automated journey returns from a deep-linked stop, scrolls to the cached list entry, opens it and verifies the `19:30` timetable and save control in both locales.

The API 35 emulator had TalkBack `15.0.0.639625893`. With TalkBack bound and touch exploration active, opening Services put accessibility focus on Home in the native menu. A screenshot captured the focus ring at 200% font size. The service and text settings were restored. The local focus check leaves spoken output and ordered gesture traversal on physical devices open. [TalkBack gestures](https://support.google.com/accessibility/android/answer/6151827)

| Check | Observed result |
| --- | --- |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:assembleRelease :app:bundleRelease :app:connectedDebugAndroidTest` | Exit 0 in 52 seconds. 15 passed, 0 failed, 0 skipped on the API 35 arm64 phone configuration. Unsigned release APK 49,794,082 bytes. Unsigned AAB 24,885,462 bytes, SHA-256 `02361e17a7b0673b17191e6987fe4c2138b9ce978d767ddf0b60e665473d6e86`. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest '-Pandroid.testInstrumentationRunnerArguments.class=tw.elisewait.app.SortingAccessibilityTest,tw.elisewait.app.PlacesAccessibilityTest' -Pandroid.testInstrumentationRunnerArguments.eliseRequireSinglePane=true` with `adb shell settings put system font_scale 2.0` | Exit 0 with 2 passed, 0 failed, 0 skipped at `1080 × 1920`, density 420, in 14 seconds. The same tests passed at `1600 × 2000`, density 220, in 12 seconds. Both runs used Chinese input in English and Traditional Chinese, submitted from the keyboard, and opened a cached address-only stop from the Places list. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest` at `1600 × 2000`, density 220, font scale `1.35` | Exit 0 in 47 seconds. 15 passed, 0 failed, 0 skipped. The shared fixture journey exercised Places in split view at this size. |
| `python3 scripts/benchmark-android-startup.py --adb target/android-sdk/platform-tools/adb --serial emulator-5554 --samples 5` on the updated Release APK, signed with the local debug key | Exit 0 on the default phone display at font scale 1.0 with Wi-Fi and mobile data off. Full display with bundled sorting took 502, 487, 475, 568 and 529 ms, median 502 ms. Median initial display was 296 ms. The search field loaded after every cold launch. |

## Native update recovery when storage is full

Both clients now give a storage-specific message when the download cannot be saved. Tests used the production edition clients and shared Rust storage code with fixture downloads. On each limited filesystem, the test exhausted space first while the new regional pack was missing and then with the complete candidate already staged. Both clients stopped after `StorageUnavailable`, preserved the active pointer bytes and reopened the 19:30 stop from disk. The failed pack write left no extra staging files. After space was released, both clients adopted the 20:00 stop.

| Check | Observed result |
| --- | --- |
| `ELISE_EDITION_DIR="$PWD/dist/editions" scripts/test-native-edition-storage.sh target/native-contract-sorting` | Exit 0. The Swift binding smoke used a disposable 64 MiB APFS image. A write probe returned `ENOSPC` before each failing update. The old fixture was `fd0fae05c1e74d44e1a0a5886c9280f6726662fce98296160b32bec3f4534dda`. Retry activated `a3818e475e21c0e473135e0795f9c3ce6eba489b11f5f7e14c11b76d7c1ee35a`. The image was ejected. |
| `ELISE_RELEASE_DIR="$PWD/dist" scripts/test-android-edition-storage.sh emulator-5554` | Exit 0. One API 35 arm64 instrumentation case passed in 1.578 seconds using a 32 MiB tmpfs mounted inside the isolated app cache. Both write probes returned Linux `ENOSPC`. The test volume was unmounted and the fixture APKs were removed. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:bundleRelease :app:connectedDebugAndroidTest` | Exit 0 in 50 seconds. 15 passed, 0 failed, 0 skipped. The ordinary suite checks activation recovery with a blocked local pack path. The unsigned AAB was 24,885,527 bytes, SHA-256 `0466b940b702bef483bee0a07816dd00922583f66421133b30d08f01dc09aea2`. |
| `ELISE_EDITION_DIR="$PWD/dist/editions" scripts/test-swift-binding.sh target/native-contract-sorting` | Exit 0. The standard offline Swift binding and edition download smoke tests also passed without a limited volume. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. The unsigned arm64 executable was 9,606,992 bytes. |

An early Android fixture blocked the download filename ending in `.json`. The shared store writes packs at the bare SHA-256 filename, so that attempt left the real destination writable. The repaired fixture blocks the actual destination and the separate limited-volume run exercises real filesystem exhaustion.

## Reminder token rotation and transport rollback

The Worker fixture held an APNs dispatch open while the installation refreshed its token. The delayed `invalid-token` response left the new registration active. The 15-second retry sent the same occurrence with the new token and removed the accepted one-time job. The Axum queue tests also passed their in-flight rotation, retry, expiry and cancellation cases. In Miniflare, restarting the bundled Worker with APNs disabled left FCM advertised and preserved the legacy Web Push alarm and cancellation. The existing Web Push alarm delivered one decryptable notification with the original pickup and stop. APNs and FCM used fixture configuration.

| Check | Observed result |
| --- | --- |
| `npm run test:cloudflare` | Exit 0. Wrangler dry-run bundled 74.57 KiB, 21.69 KiB gzip. 21 passed, 0 failed, 0 skipped in 10.342 seconds, including the token race and rollback cases. |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 68 passed, 0 failed, 0 ignored, including all 8 Axum tests. |

## Native bulky-waste booking parity

The native booking handoff now starts with the item from sorting guidance and retains the selected district. The item picker exposes municipal and Taiwan-wide guidance, official sources, and dedicated booking actions. Dedicated services suppress household booking advice. Shared tests use the published packs to check Taipei sofa booking and its Wanhua contact, the dedicated vehicle-recycling link, mattress fees in Pingtung City and Chaozhou, and Keelung’s appliance hotline and furniture booking. The first iPad run exposed an overlay sidebar that covered the booking control in portrait. Sorting now uses the balanced split-view style so both panes remain interactive. The UI checks stop at the published booking and contact options.

| Check | Observed result |
| --- | --- |
| `node --test tests/bulky-types-browser.test.mjs` | Exit 0. 1 passed, 0 failed, 0 skipped. |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 68 passed, 0 failed, 0 ignored. The published-region parity test passed the booking, action and district assertions. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:bundleRelease :app:connectedDebugAndroidTest` | Exit 0 in 54 seconds. 16 passed, 0 failed, 0 skipped on the API 35 arm64 emulator, including one test that opened the sofa booking and Wanhua contact in both locales. The unsigned AAB was 24,900,682 bytes, SHA-256 `3d64fec9bc643e39eb75b37c048947eb60bf061793e1e5352f219b93030545a6`. |
| `ELISE_RELEASE_DIR="$PWD/dist" scripts/build-ios.sh` | Exit 0. Built the device and simulator Rust libraries, regenerated the bindings and created the XCFramework and Xcode project. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. The unsigned arm64 executable was 9,727,072 bytes, SHA-256 `f9513d742620b360effb9dcbd20580e77bdedeb0d8140a98a2ebe85065adf18b`. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination "platform=iOS Simulator,id=$device" -derivedDataPath target/ios-bulky-local -resultBundlePath "target/ios-bulky-$family-balanced.xcresult" -parallel-testing-enabled NO -only-testing:EliseWaitUITests/RegionalJourneyTests/testSofaBookingKeepsItemAndDistrict -only-testing:EliseWaitUITests/SortingJourneyTests/testBundledSearchAndMunicipalHandoffs CODE_SIGNING_ALLOWED=NO test-without-building` after `build-for-testing` and fixture staging | Exit 0 on both iOS 17.2 simulators. The iPhone 15 Pro ran booking in English and passed both cases in 46.344 seconds. The iPad Pro 11-inch ran booking in Traditional Chinese and passed both cases in 36.198 seconds. 0 failed and 0 skipped on each. |

For the iOS booking case, stage the released Taipei bulky guide with `node scripts/stage-ios-regional-fixture.mjs "$device" target/ios-bulky-local/Build/Products/Debug-iphonesimulator/EliseWait.app dist/editions`. Set `TEST_RUNNER_ELISE_REGIONAL_FIXTURE=1` and `TEST_RUNNER_ELISE_REGIONAL_LANGUAGE=en` or `zh-Hant-TW` for the run.

## Clean-checkout release verification

The local audit copied Git-tracked and nonignored working-tree source into a temporary snapshot and built from a new clone of it. It started with no `target`, `dist`, `node_modules`, Xcode-generated project or Gradle project cache. The snapshot commit `fc71311981c73cc1e67cd7f256e48af6ea2bf293` and tree `0fddea32099f5a0fe427df471f5bc8b4bf7542d8` exist in the local audit repository. Global dependency caches and the provisioned developer SDKs were available. All three clients used the validated web release and edition `5809b21b3d31277b997f477b5fe783157be317635dcc68f0fb400f5724096fd8`. Each of the 25 bundled mobile resources matched the web-derived bytes in both artifacts. The published sorting pack matched the same projection.

| Check | Observed result |
| --- | --- |
| `npm ci` and `npm run build:cloudflare` | Both exited 0. The release had 5,253 files totaling 190,229,421 bytes. The 1,652,199-byte web WASM binary had SHA-256 `1e4cc8ddd55603836e8a05b2f17c1cb51ad45694e63118deb1ac830d6b0831a2`. A second build from the same checkout returned the same edition ID and all 5,253 file hashes matched. |
| `node --test --test-concurrency=3 tests/*.test.mjs` | Exit 0. 220 passed, 0 failed, 0 skipped in 93.787 seconds. |
| `npm run test:cloudflare` | Exit 0 after the Wrangler dry run. 21 passed, 0 failed, 0 skipped in 11.186 seconds. |
| `scripts/check-native-contracts.sh` | Exit 0. 7 Rust tests and 11 Node tests passed. |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 68 passed, 0 failed, 0 ignored. |
| `CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUNNER=wasm-bindgen-test-runner cargo test --locked -p trash-core --target wasm32-unknown-unknown --tests` | Exit 0. 28 passed, 0 failed. |
| `python3 -m unittest discover -s tests -p 'test_*.py'` in the audit virtual environment | Exit 0. 166 passed in 8.958 seconds with the CI-pinned Pillow 12.2.0 and lxml 6.2.1. The first system Python run exited 1 because lxml was missing. |
| `scripts/weekly_update.py validate` and `scripts/audit_rule_scopes.py --check "$audit/rule-scopes.json"` with the audit Python | Both exited 0. Local snapshots validated 61 sources, 47 snapshots and 2,288 dictionary entries. |
| `ELISE_RELEASE_DIR="$PWD/dist" scripts/build-ios.sh` and `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/clean-ios-device CODE_SIGNING_ALLOWED=NO build` | Both exited 0. The XCFramework contained arm64 device and simulator libraries. The unsigned iOS executable was 9,768,880 bytes, SHA-256 `153b7e1329dde893cab8450b4495755509ea77691f34810c0f25cee6a6526988`. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:bundleRelease :app:connectedDebugAndroidTest` with JDK 17 and Android SDK 35 | Exit 0 in 2 minutes 54 seconds. 16 passed, 0 failed, 0 skipped on the API 35 arm64 emulator. The 24,900,680-byte unsigned AAB contained arm64-v8a and x86_64 Rust libraries and had SHA-256 `adb93461c3ff27eb2fbf68f90ebc52db21e7bca0671f686712d60b572d58254a`. |
| `xcodebuild` with the `EliseWait` scheme and `target/clean-ios-test` derived data, then the [iOS CI test selections](../.github/workflows/native-ci.yml) | `build-for-testing` exited 0. Each iOS 17.2 simulator passed 9 smoke tests, 5 staged regional tests, 2 largest-text tests and 1 retired-stop test. All eight test invocations exited 0 with no failures or skips. Regional fixtures ran in English on iPhone 15 Pro and Traditional Chinese on iPad Pro 11-inch. |
| Optional iOS 27.2 text-layout audit with `TEST_RUNNER_ELISE_AUDIT_TEXT_LAYOUT=1` at Accessibility Medium | Exit 65. 1 failed on iPhone 18 Pro. XCTest again flagged potential text clipping on the guidance screen. Its issue handler returned a general description with no associated element. |

The audit logs, artifact hashes, XCTest bundles and clean checkout are under `target/native-clean-audit.uKt4hv6J/`. [Build and release commands](native-release.md)

## Sorting guidance at large Dynamic Type

On iOS 27.2, the text-layout warning followed the guidance item title in its SwiftUI list row. A title-only row reproduced the warning. Leaving the same space empty cleared it. Scrolling the other guidance rows fully into view, changing the title's text style, and reserving a second line all left the warning in place. The title now uses a multiline UIKit label with Dynamic Type scaling and the heading trait. It measures its height at the list row’s proposed width and scrolls with the guidance. The large-text regression also checks that the full item title is present and its heading frame fits within the viewport.

| Check | Observed result |
| --- | --- |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination 'generic/platform=iOS' -configuration Release -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. The unsigned arm64 executable was 9,780,168 bytes, SHA-256 `9816c0e03ad5156778fe8d0149cee69e69bbfea1f7b239cb31c392b13cf7390a`. |
| `SortingJourneyTests/testSortingAccessibility` via `xcodebuild test-without-building` with `TEST_RUNNER_ELISE_AUDIT_TEXT_LAYOUT=1` on the iPhone 18 Pro simulator with iOS 27.2 | Exit 0 at Accessibility Medium in English and at the largest Dynamic Type size in English and Traditional Chinese. Each run passed 1 test with 0 failures and 0 skips. The test durations were 12.816, 13.398 and 15.739 seconds. |
| Sorting and cached Places accessibility tests with `TEST_RUNNER_ELISE_AUDIT_FULL_WIDTH=1` at the largest Dynamic Type size | Exit 0. Both cases passed in English on the iPhone 15 Pro simulator and in Traditional Chinese on the iPad Pro 11-inch simulator, both on iOS 17.2. The sorting cases took 8.517 and 8.902 seconds, and the Places cases took 13.155 and 8.638 seconds. |

The result bundles are `target/ios-layout-final-*.xcresult`. Restore the original simulator text size after running each set. [Accessibility test instructions](native-release.md#device-release-gates)

## Android map selection and window restoration

On the narrow Android emulator, MapLibre's first camera callback could filter out every cached Taipei pin while the camera was still centered on Taiwan. The initial center now comes from the unfiltered directory results. Later camera changes continue to query visible bounds. Live fleet reads are scoped to the mounted map, including when the single-pane stop detail replaces it. The stop and its timetable stay available in that detail.

The window test opened an address-only stop from an explicit Android link, returned with system Back, and selected a different stop by tapping its actual MapLibre pin. It retained that stop when rotating from portrait to two-pane landscape at density 420 and when changing the landscape window to single-pane at density 640. It also retained the stop through Activity recreation and returned with system Back to the list and its original `2026-12-04` filter. The test restored the original display settings.

| Check | Observed result |
| --- | --- |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 61 seconds. 17 tests passed, 0 failed, 0 skipped on the API 35 arm64 emulator, including the map window journey and the fixture-based fleet lifecycle tests. The unsigned AAB was 24,902,536 bytes, SHA-256 `ca4960991e65587690da040fd166e9949a34515f64623f0b545abeda8953b01e`. |
| `SortingAccessibilityTest` and `PlacesAccessibilityTest` with `eliseRequireSinglePane=true` at `1600 × 2000`, density 220 and 200% font scale | Exit 0 in 14 seconds. 2 passed, 0 failed, 0 skipped. |
| Isolated process-death replay with the debug APK, two cached stops, `KEYCODE_HOME`, background `am kill` and launcher re-entry | Exit 0. The selected stop at 20:15 was restored under PID 2430 after PID 2235 had exited. It was a different stop from the launch link. System Back recovered the original date filter. The fixture was uninstalled at the end of the replay. |

The logs are `target/native-verification/android-places-window-full.log` and `target/native-verification/android-places-process.log`.

## iOS map startup and polling lifecycle

MapKit now centers on a point from the cached directory before viewport filtering can remove that point from the annotation set. The initial center runs once per map instance, so subsequent updates preserve a user pan. iOS scopes live polling to the mounted Places map, the active scene, and connectivity. A cancelled capability check returns before updating fleet state. The cancellation test used a suspended local capability fixture.

The simulator journey tapped the MapKit marker for the cached Taipei stop at 23:59 and checked its timetable again after rotating from portrait to landscape. The original iPad sequence restored an unknown orientation and then tried to scroll outside the modal list. The tests now restore portrait when the simulator reports an unknown orientation and scroll from the map row’s margin inside the sheet.

| Check | Observed result |
| --- | --- |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. The unsigned arm64 executable was 9,797,352 bytes, SHA-256 `9f4928ff3e8635e047d09b7a841d14f85e426f5598d09ee7a03c8b16bc5c9a09`. |
| `EliseWaitTests/PickupMapTests` and `EliseWaitTests/FleetTests` via `xcodebuild test-without-building` | Exit 0 with 3 passed, 0 failed, 0 skipped on the iPhone 15 Pro simulator, iOS 17.2. Tests covered an initial center with an empty viewport, preserving a pan, tile-rendering recovery, and cancellation before a capability response publishes state. |
| `EliseWaitUITests/RegionalJourneyTests` via `xcodebuild test-without-building`, excluding `testRetiredStopRemainsIdentifiableAndRemovable` | Exit 0 with 6 passed, 0 failed, 0 skipped on each iOS 17.2 simulator. The iPhone 15 Pro ran in English in 112.468 seconds and the iPad Pro 11-inch ran in Traditional Chinese in 90.965 seconds. The MapKit pin and rotation case took 14.899 and 14.233 seconds respectively. |

The debug simulator scheme built successfully. Staging for the regional tests used `node scripts/stage-ios-regional-fixture.mjs "$device" target/ios-map-lifecycle/Build/Products/Debug-iphonesimulator/EliseWait.app dist/editions` with `TEST_RUNNER_ELISE_REGIONAL_FIXTURE=1` for the test invocation. Release and simulator logs are under `target/native-verification/`.

## Regional timetable freshness

Places and Offline Data show when the installed timetable snapshot was retrieved, including the source UTC offset where provided. Places also warns when the municipality falls back to a previously downloaded edition. These labels come from the open regional pack, so a newer sorting edition or a filter with no matches cannot make a cached timetable appear newer.

| Check | Observed result |
| --- | --- |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 68 passed, 0 failed, 0 ignored. The edition-switch test checked the fallback retrieval timestamp, adoption of the new timestamp after activation, and preservation of the saved-stop reference and the pinned timetable. |
| `scripts/check-native-contracts.sh` | Exit 0. Seven Rust tests and 11 Node tests passed with no failures or skips. The Node suite included 1,978 web/native agenda and locality comparisons. |
| `ELISE_RELEASE_DIR="$PWD/dist" scripts/build-ios.sh`, then `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination 'platform=iOS Simulator,id=5DA2342B-9794-457A-8526-A78879D025E8' -derivedDataPath target/ios-map-lifecycle build-for-testing` | Both exited 0. UniFFI generated Swift bindings and the arm64 device and simulator libraries. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. The unsigned arm64 executable was 9,803,192 bytes, SHA-256 `85dd77f8caab8a5b01903698ca9b54ac66577620d9d29052579a6daafa557a3f`. |
| `TEST_RUNNER_ELISE_REGIONAL_FIXTURE=1 TEST_RUNNER_ELISE_REGIONAL_LANGUAGE="$language" xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -derivedDataPath target/ios-map-lifecycle -destination "platform=iOS Simulator,id=$device" -parallel-testing-enabled NO -only-testing:EliseWaitUITests/RegionalJourneyTests -skip-testing:EliseWaitUITests/RegionalJourneyTests/testRetiredStopRemainsIdentifiableAndRemovable test-without-building` | Exit 0 with 6 passed, 0 failed, 0 skipped in each locale on iOS 17.2. The iPhone 15 Pro used English and took 111.762 seconds. The iPad Pro 11-inch used Traditional Chinese and took 89.593 seconds. The Places accessibility test found the fixture timestamp and opened the 19:30 stop on both simulators. The retired-stop case uses its own two-stage fixture, recorded earlier. |
| Same iOS fixture with `-only-testing:EliseWaitUITests/RegionalJourneyTests/testCachedPlacesAccessibility`, `TEST_RUNNER_ELISE_AUDIT_FULL_WIDTH=1`, and `xcrun simctl ui "$device" content_size accessibility-extra-extra-extra-large` | Exit 0 on both simulators. One passed, 0 failed, 0 skipped in English in 18.962 seconds and in Traditional Chinese in 9.655 seconds. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 1 minute 40 seconds. 17 passed, 0 failed, 0 skipped on the API 35 arm64 emulator. The Places test opened a saved regional pack with a newer active sorting edition and verified the fallback notice, retrieval timestamp, and 19:30 timetable in both languages. The unsigned AAB was 24,904,588 bytes, SHA-256 `658a27eb40f1d5e563f209be679fe4f42c10b7ffa67515cae6eda2206ae9bef5`. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest '-Pandroid.testInstrumentationRunnerArguments.class=tw.elisewait.app.PlacesAccessibilityTest' -Pandroid.testInstrumentationRunnerArguments.eliseRequireSinglePane=true` at 1,600 × 2,000, density 220, font scale 2.0 | Exit 0 in 10 seconds. 1 passed, 0 failed, 0 skipped. The test verified the fallback and stop journey in both locales. |

Simulator staging used `node scripts/stage-ios-regional-fixture.mjs "$device" target/ios-map-lifecycle/Build/Products/Debug-iphonesimulator/EliseWait.app dist/editions`. Logs are under `target/native-verification/` with `regional-freshness` in the filename.

## Agenda outside Taiwan

The native agenda tests open Taipei at an instant when the test process and Taiwan have different local dates. They check the first displayed day in English and Traditional Chinese. This run used 7 December 2026 in `Etc/GMT+12` and 8 December 2026 in `Asia/Taipei`. A Swift Foundation probe separately confirmed that the iOS simulator honors the `TZ` override for `Etc/GMT+12` and `Pacific/Kiritimati`. The iOS unit test also checks an instant immediately before Taiwan midnight and the instant the civil date changes.

| Check | Observed result |
| --- | --- |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination 'platform=iOS Simulator,id=5DA2342B-9794-457A-8526-A78879D025E8' -derivedDataPath target/ios-map-lifecycle build-for-testing` | Exit 0. |
| `TEST_RUNNER_ELISE_AUDIT_LANGUAGE="$language" xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -derivedDataPath target/ios-map-lifecycle -destination "platform=iOS Simulator,id=$device" -resultBundlePath "target/native-verification/ios-agenda-time-zone-final-$language.xcresult" -parallel-testing-enabled NO -only-testing:EliseWaitUITests/SortingJourneyTests/testAgendaStartsOnTaiwanDateOutsideTaiwan -only-testing:EliseWaitTests/SortingBindingTests test-without-building` | Exit 0 with 3 passed, 0 failed, 0 skipped on each iOS 17.2 simulator. The agenda test took 5.301 seconds in English on iPhone 15 Pro and 5.265 seconds in Traditional Chinese on iPad Pro 11-inch. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest '-Pandroid.testInstrumentationRunnerArguments.class=tw.elisewait.app.HomeJourneyTest'` | Exit 0 in 17 seconds. Two tests passed, with no failures or skips, on the API 35 arm64 emulator. The agenda test used both locales and restored the original Android process time zone. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest` after the rotation-test fix | Exit 0 in 1 minute, with 18 passed, 0 failed, and 0 skipped on the API 35 arm64 emulator. The agenda test took 1.946 seconds and the rotation test took 3.913 seconds. |

The first full Android run stalled during the Places rotation test. The emulator showed the selected 20:15 stop in the wide layout while the instrumentation thread waited in Espresso for a frame. The run exited 1 after the test app was stopped at 8 minutes 18 seconds. The test now advances the Compose test clock and inspects the current resumed window’s semantics across rotation, resize, recreation, and Back. It still taps an actual MapLibre pin before testing those transitions. The isolated revised test exited 0 in 11 seconds with 1 passed, 0 failed, and 0 skipped.

Logs and iOS result bundles are under `target/native-verification/` with `agenda-time-zone` in the filename.

## Edition pointer compatibility

The pointer keeps its own schema version when a publisher lists an edition with a newer manifest schema. Publishing the same edition again repairs a pointer that had copied that manifest’s version. In the transport fixtures, both native clients read the version 1 pointer, tried the version 2 manifest without fetching its regional pack, adopted the compatible 20:00 timetable, and restored the 19:30 timetable after rollback.

| Check | Observed result |
| --- | --- |
| `npm run test:cloudflare` | Exit 0. Wrangler dry run succeeded. 21 tests passed, 0 failed, 0 skipped in 10.350 seconds. The publisher and Worker fixture verified a mixed-schema pointer, a retained immutable manifest and pack, interrupted publication, and pointer rollback. |
| `ELISE_EDITION_DIR="$PWD/dist/editions" scripts/test-swift-binding.sh target/native-contract-sorting` | Exit 0. The Swift host client passed offline sorting, compatible-edition fallback, and rollback. |
| `ELISE_EDITION_DIR="$PWD/dist/editions" scripts/test-native-edition-storage.sh target/native-contract-sorting` | Exit 0. Both real APFS `ENOSPC` cases retained 19:30. The first successful retry adopted 20:00 and a subsequent rollback restored 19:30. The fixture volume was ejected. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest` | Exit 0 in 1 minute. 18 passed, 0 failed, 0 skipped on the API 35 arm64 emulator. The production edition client’s fixture took 1.606 seconds. |
| Rebuild `buildEditions("dist", stage)` in a temporary directory and compare each file to `dist/editions` | Exit 0. The current pointer, manifest, and all 27 packs remained byte-for-byte identical for edition `579132fefde5d6c20bd4fb5a7c3638fb759f5d6e38eab99a715157b6da23e78c`. |

Logs are under `target/native-verification/` with `pointer-compatibility` in the filename.

## Retaining a compatible edition across publications

The publisher carries forward editions named by `ELISE_RETAINED_EDITIONS` within the five-reference limit. The regression published six newer manifests after marking a verified compatible edition for retention. The pointer kept the compatible edition throughout. After explicitly clearing retention, the next publication removed that reference from the pointer, and an explicit rollback restored it from the immutable files.

| Check | Observed result |
| --- | --- |
| `npm run test:cloudflare` | Exit 0. Wrangler dry run succeeded. 22 tests passed, 0 failed, 0 skipped in 10.317 seconds. The retention fixture also verified that an unknown edition ID or an over-limit list leaves the pointer intact. |
| `node scripts/publish-mobile-edition.mjs dist/editions directory "$staging_store"` with `ELISE_RETAINED_EDITIONS` set, unset, and empty in sequence | All three exited 0 with edition `579132fefde5d6c20bd4fb5a7c3638fb759f5d6e38eab99a715157b6da23e78c`. The second publication kept the retained pointer byte-for-byte. Clearing retention restored the original pointer bytes. |
| `ELISE_EDITION_DIR="$PWD/dist/editions" scripts/test-swift-binding.sh target/native-contract-sorting` | Exit 0. The Swift host client read a pointer with a retained reference, skipped the incompatible manifest, adopted 20:00, and rolled back to 19:30. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest '-Pandroid.testInstrumentationRunnerArguments.class=tw.elisewait.app.EditionRecoveryTest'` | Exit 0 in 27 seconds. Four passed, 0 failed, 0 skipped on the API 35 arm64 emulator. The Android client also passed fallback and rollback with a retained reference. |

Logs are under `target/native-verification/` with `pointer-retention` in the filename. [Publication runbook](native-release.md)

## Cached drop-offs and bins

The native Places screens keep route, date and collection-stream filters on the stop timetable. Switching place type clears the former selection. Timed drop-offs and bins use their own cached records, including the publisher’s operator, permit and phone when supplied. Vehicle polling and vehicle overlays apply to the stop map. Address-only clothing bins show that their map location is unverified, as in the browser.

| Check | Observed result |
| --- | --- |
| `npm run build:cloudflare`, then `node --test --test-concurrency=2 tests/places-browser.test.mjs tests/clothing-bins-browser.test.mjs` | Both exited 0. The build validated 61 sources, 47 snapshots and 2,288 items. The browser suite passed all three cases, with no failures or skips, in 3.359 seconds. |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 68 passed, 0 failed, 0 ignored. The release contract checked the Taipei drop-off, public-bin and clothing-bin rows against the source pack with a stale route, invalid timetable date and unrelated stream. |
| `ELISE_RELEASE_DIR="$PWD/dist" scripts/build-ios.sh`, then `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination 'platform=iOS Simulator,id=5DA2342B-9794-457A-8526-A78879D025E8' -derivedDataPath target/ios-map-lifecycle build-for-testing` | Both exited 0. The Swift bindings and XCFramework were regenerated. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. The unsigned arm64 executable was 9,839,232 bytes, SHA-256 `9aba422439e89bf872c0de4b70456ba6ed859ceda77d51c6e0f65cb36e1aedd8`. |
| `EliseWaitUITests/RegionalJourneyTests/testCachedDropOffsAndBinsKeepTheirOwnDetails` via `xcodebuild test-without-building` | Exit 0 with one passed, no failures or skips on each iOS 17.2 simulator. The iPhone 15 Pro English run took 42.803 seconds and the iPad Pro 11-inch Traditional Chinese run took 41.473 seconds. |
| `EliseWaitUITests/RegionalJourneyTests` via `xcodebuild test-without-building`, excluding `testRetiredStopRemainsIdentifiableAndRemovable` | Both exited 0 with seven passed, no failures or skips. The iPhone 15 Pro English run took 153.767 seconds and the iPad Pro 11-inch Traditional Chinese run took 130.515 seconds. The retired-stop case uses the separate two-stage fixture. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest '-Pandroid.testInstrumentationRunnerArguments.class=tw.elisewait.app.PlacesAccessibilityTest'` | Exit 0 in 42 seconds. One passed, no failures or skips on the API 35 emulator. The test exercised both languages with a cached region and an active sorting edition whose regional pack had yet to be downloaded. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 1 minute 11 seconds. 18 passed, 0 failed, 0 skipped. The unsigned AAB was 24,907,444 bytes, SHA-256 `ae8fee032a436fdbd2f02e44d6165c2195a8c7318175a2ea9210e8abe47aae3b`. |
| Android `PlacesAccessibilityTest` with `-Pandroid.testInstrumentationRunnerArguments.eliseRequireSinglePane=true`, display 1,600 × 2,000, density 220 and font scale 2.0 | Exit 0 in 14 seconds. One passed, no failures or skips. Both languages passed in the single-pane layout. |

For the iOS invocations, stage the fixture with `node scripts/stage-ios-regional-fixture.mjs "$device" target/ios-map-lifecycle/Build/Products/Debug-iphonesimulator/EliseWait.app dist/editions`. Run with `TEST_RUNNER_ELISE_REGIONAL_FIXTURE=1` and `TEST_RUNNER_ELISE_REGIONAL_LANGUAGE="$language"`, scheme `EliseWait`, derived data `target/ios-map-lifecycle`, and `-parallel-testing-enabled NO`. Logs and result bundles in `target/native-verification/` begin with `offline-place-kinds`.

## Public-bin inventories

Both native apps use the publisher’s inventory type to filter the Places list and map. The inventory picker offers both inventories, city-managed bins and venue-managed bins in English and Traditional Chinese. Taipei’s release pack contained 633 city-managed and 130 venue-managed rows. The shared contract compared each inventory’s exact IDs with the published pack for both list and map queries.

| Check | Observed result |
| --- | --- |
| `node --test tests/places-browser.test.mjs` | Exit 0. One browser acceptance test passed, no failures or skips, in 2.417 seconds. |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 68 passed, 0 failed, 0 ignored, including the Taipei inventory and viewport comparison. |
| `scripts/check-native-contracts.sh` | Exit 0. Seven Rust tests and 12 Node tests passed with no failures or skips. |
| `ELISE_RELEASE_DIR="$PWD/dist" scripts/build-ios.sh`, then `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination 'platform=iOS Simulator,id=5DA2342B-9794-457A-8526-A78879D025E8' -derivedDataPath target/ios-map-lifecycle build-for-testing` | Both exited 0. The regenerated bindings expose the inventory type to Swift and Kotlin. |
| `EliseWaitUITests/RegionalJourneyTests/testCachedDropOffsAndBinsKeepTheirOwnDetails` via `xcodebuild test-without-building` | Final runs exited 0 with one passed, no failures or skips per simulator. The iPhone 15 Pro English case took 50.671 seconds and the iPad Pro 11-inch Traditional Chinese case took 49.251 seconds. The first runs exited 65 because the picker did not expose its selected value. The final picker reports the selected inventory to accessibility clients. |
| `EliseWaitUITests/RegionalJourneyTests` via `xcodebuild test-without-building` with `TEST_RUNNER_ELISE_RETIRE_PHASE=save`, followed by staging with `--retired` and running only `testRetiredStopRemainsIdentifiableAndRemovable` with `TEST_RUNNER_ELISE_RETIRE_PHASE=check` | All four invocations exited 0. Seven regional cases passed on each simulator with no failures or skips, followed by one retired-stop case on each. The regional cases took 160.654 seconds in English and 136.028 seconds in Traditional Chinese. The retired-stop cases took 15.623 and 13.595 seconds respectively. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. The unsigned arm64 executable was 9,905,072 bytes, SHA-256 `eb0c0304a5c0dc84ad53e1de43965f0bbf1dfff096084d5812f7a6b1988eba9e`. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 1 minute 12 seconds. The API 35 emulator passed all 18 tests with no failures or skips. The unsigned AAB was 24,919,716 bytes, SHA-256 `0564864fb6bde592cd69ac1142bd81df066491c80cf1339173481ff8702ab214`. |
| Android `PlacesAccessibilityTest` via `-Pandroid.testInstrumentationRunnerArguments.class=tw.elisewait.app.PlacesAccessibilityTest` with `-Pandroid.testInstrumentationRunnerArguments.eliseRequireSinglePane=true`, display 1,600 × 2,000, density 220 and font scale 2.0 | Exit 0 in 15 seconds. One test passed with no failures or skips. It verified all three inventory choices in both locales. |

iOS staging and test settings match the cached drop-offs and bins checks above. Logs and result bundles are under `target/native-verification/` with names beginning `public-bin-inventory`.

## Offline Places pagination

The native lists show 20 matching places per request. **Show more places** appends the next batch and disappears when the directory is exhausted. Changing the filters or the regional edition starts a fresh list. Map pins come from the viewport query.

| Check | Observed result |
| --- | --- |
| `node --test tests/places-browser.test.mjs` | Exit 0. The browser Places acceptance test passed with no failures or skips in 2.556 seconds. |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 68 passed, 0 failed, 0 ignored. The shared reader traversed all 763 Taipei public-bin rows, including all 633 city-managed and 130 venue-managed rows in separate filtered runs. Its concatenated pages matched the full inventory in order. |
| `ELISE_RELEASE_DIR="$PWD/dist" scripts/build-ios.sh`, then `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination 'platform=iOS Simulator,id=5DA2342B-9794-457A-8526-A78879D025E8' -derivedDataPath target/ios-map-lifecycle build-for-testing` | Both exited 0. |
| `EliseWaitUITests/RegionalJourneyTests/testCachedDropOffsAndBinsKeepTheirOwnDetails` via `xcodebuild test-without-building` | Both exited 0 with one passed, 0 failed, 0 skipped. The English iPhone 15 Pro run took 66.520 seconds and the Traditional Chinese iPad Pro 11-inch run took 62.039 seconds on iOS 17.2. The cached fixture’s 21st bin appeared after the button was tapped. |
| `EliseWaitUITests/RegionalJourneyTests` via `xcodebuild test-without-building`, excluding the dedicated two-stage retired-stop case | Both exited 0 with seven passed, 0 failed, 0 skipped. The iPhone 15 Pro English run took 177.012 seconds and the iPad Pro 11-inch Traditional Chinese run took 150.258 seconds. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. The unsigned arm64 executable was 9,964,392 bytes, SHA-256 `6f5c8ac3ad6d64ce3a37bcea6cd939bb35cc8809cec9707f07325fee188158b5`. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 1 minute 11 seconds. 18 passed, 0 failed, 0 skipped on the API 35 arm64 emulator. The unsigned AAB was 24,934,386 bytes, SHA-256 `38bdd128ed1d541271e2cbc7c445f2366bd2e07e5a34955036b4385b8770d2c3`. |
| Android `PlacesAccessibilityTest` via `-Pandroid.testInstrumentationRunnerArguments.class=tw.elisewait.app.PlacesAccessibilityTest` with `-Pandroid.testInstrumentationRunnerArguments.eliseRequireSinglePane=true`, display 1,600 × 2,000, density 220, font scale 2.0 | Exit 0 in 19 seconds. One test passed, 0 failed, 0 skipped, including the page transition in both locales. |
| Android `PlacesAccessibilityTest` with airplane mode enabled and Wi-Fi and mobile data disabled | Exit 0 in 16 seconds. One test passed, 0 failed, 0 skipped. Android reported no active default network. The test opened the cached second page in both locales, and the emulator’s original radio settings were restored. |
| `cargo build --locked --release -p trash-mobile --example mobile_benchmark`, then `/usr/bin/time -l target/release/examples/mobile_benchmark dist/editions` | Both exited 0 on the M3 Max host with simulator tests running. For edition `579132fefde5d6c20bd4fb5a7c3638fb759f5d6e38eab99a715157b6da23e78c`, cold Taichung indexing with a warm filesystem took a median 86.116 ms across five runs. The viewport query took a median 0.359 ms across 25 warm runs. Peak process RSS was 352,026,624 bytes. |

The simulator commands use the cached drop-off and bin fixture and locale settings documented above. Logs and result bundles under `target/native-verification/` begin with `places-pagination`.

## Missing directory and official fallback

The native clients distinguish a missing inventory in a downloaded municipality from an empty search in a published inventory. Public bins link to the municipality’s waste service. Clothing bins use the reviewed local recycling link when available, with the Ministry of Environment map as the national fallback. An incoming place link can show the same official fallback when its cached directory is unavailable. An undownloaded municipality still offers a regional download.

| Check | Observed result |
| --- | --- |
| `npm run build:cloudflare` | Exit 0. The build validated 61 sources, 47 snapshots and 2,288 items. Edition `5a3197e26a85e5d36e32dc60dab6b336ef65705b1bae84980e3b9b3c727156da` includes the new fallback metadata in its 10,709,435-byte sorting pack. |
| `node --test --test-concurrency=2 tests/places-browser.test.mjs tests/clothing-bins-browser.test.mjs` | Exit 0. Three passed, no failures or skips, in 4.418 seconds, including withdrawn inventories and address-only records. |
| `npm run test:cloudflare` | Exit 0. Wrangler dry run and 22 tests passed with no failures or skips. The release fixture compared municipal and national fallback URLs in the browser and native outputs. |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 68 passed, 0 failed, 0 ignored. The contract checked local and national URLs, a cached region with no public-bin snapshot, and an older sorting pack without the new fields. |
| `scripts/check-native-contracts.sh` | Exit 0. Seven Rust tests and 12 Node tests passed with no failures or skips. |
| `ELISE_RELEASE_DIR="$PWD/dist" scripts/build-ios.sh`, then `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -destination 'platform=iOS Simulator,id=5DA2342B-9794-457A-8526-A78879D025E8' -derivedDataPath target/ios-map-lifecycle build-for-testing` | Both exited 0. |
| `EliseWaitUITests/RegionalJourneyTests` via `xcodebuild test-without-building` with the regional fixture, excluding the dedicated retired-stop case | Both exited 0 with eight passed, 0 failed, 0 skipped. The English iPhone 15 Pro run took 190.899 seconds and the Traditional Chinese iPad Pro 11-inch run took 164.473 seconds. The new case verified official source actions for missing public-bin and clothing-bin directories, then reopened the cached timetable in the same municipality. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. The unsigned arm64 executable was 9,978,120 bytes, SHA-256 `43ff8839115c3aaa32b7e1c799c61aa9f84c6c6006a38940fbc706c5a9e38879`. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 1 minute 19 seconds. 19 passed, 0 failed, 0 skipped on the API 35 emulator, including a cached municipality with separate bin and clothing fallbacks and a timed drop-off link for a missing directory. The unsigned AAB was 24,949,777 bytes, SHA-256 `5b13872da7d1b17d301cd5cd94da5b528e9758fba54cc50d553698c03d6f52b7`. |
| Android `PlacesAccessibilityTest` with `-Pandroid.testInstrumentationRunnerArguments.class=tw.elisewait.app.PlacesAccessibilityTest` and `-Pandroid.testInstrumentationRunnerArguments.eliseRequireSinglePane=true`, display 1,600 × 2,000, density 220 and font scale 2.0 | Exit 0 in 23 seconds. Two tests passed, 0 failed, 0 skipped. The tests covered the existing cached list and the official fallback in both locales. |

Logs and result bundles under `target/native-verification/` begin with `directory-fallback`.

## Public directory links in the browser

The Worker and Axum carry a timed drop-off’s identity through to the browser. The resulting page opens that facility’s published address, contact, hours, directions and source. An unknown facility ID gives a directory-specific message and an official lookup link. Shared truck-route links open the selected route’s timetable in other municipalities as well as New Taipei. New Taipei’s reviewed line-specific live behavior is exercised separately by its existing fixtures.

| Check | Observed result |
| --- | --- |
| `npm run build:cloudflare` | Exit 0. The web release validated 61 sources, 47 snapshots and 2,288 items and reproduced edition `5a3197e26a85e5d36e32dc60dab6b336ef65705b1bae84980e3b9b3c727156da`. |
| `node --test --test-concurrency=2 tests/places-browser.test.mjs tests/clothing-bins-browser.test.mjs tests/new-taipei-live.test.mjs` | Exit 0. Seven passed, 0 failed, 0 skipped in 3.864 seconds. The browser fixture opened a specific Taipei drop-off, handled a missing drop-off ID, and checked that a shared Taipei route showed only that route’s addresses. |
| `node --test --test-concurrency=3 tests/*.test.mjs` | Exit 0. 220 passed, 0 failed, 0 skipped in 44.880 seconds. |
| `npm run test:cloudflare` | Exit 0 after the Wrangler dry run. 22 passed, 0 failed, 0 skipped. The bundled Worker returned HTTP 302 with the typed drop-off URL. |
| `node --test tests/native-api.test.mjs` | Exit 0. One passed, 0 failed, 0 skipped. The running Axum server returned HTTP 307 pointing to the same typed browser destination. |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 68 passed, 0 failed, 0 ignored. |
| `CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUNNER=wasm-bindgen-test-runner cargo test --locked -p trash-core --target wasm32-unknown-unknown --test destinations` | Exit 0. The public-destination case passed with no failures or skips, including the facility ID and preserved service context. |

Logs are under `target/native-verification/` with names beginning `public-directory-links`.

## Address-only reminder validation

Both reminder servers check published service times independently of a row’s coordinates. A stop or timed drop-off can be address-only and still qualify for a reminder at a verified visit. Citywide Home previews can use verified hours for address-only drop-offs when there is no location fix. Distance-based Home searches still use mapped locations.

The shared reminder fixture uses an address-only stop and an address-only timed drop-off. Both deployment profiles accept the verified opening, suppress the suspended following week, resume on the next eligible date, preserve the occurrence ID, and generate the correct public tap destination. Axum also replayed a stop with an asset fixture that exposes the earlier timetable API.

| Check | Observed result |
| --- | --- |
| `npm run build:cloudflare` | Exit 0 after validating 61 sources, 47 snapshots and 2,288 items. The web release reproduced edition `5a3197e26a85e5d36e32dc60dab6b336ef65705b1bae84980e3b9b3c727156da`. |
| `npm run test:cloudflare` | Exit 0. Wrangler dry run succeeded and 23 tests passed with no failures or skips, including weekly stop and facility delivery in the Worker fixture. |
| `node --test --test-concurrency=3 tests/*.test.mjs` | Exit 0. 220 passed, 0 failed, 0 skipped in 47.148 seconds, including the browser Home comparison for an address-only drop-off. |
| `node --test tests/native-api.test.mjs` | Exit 0 with one passed, 0 failed, 0 skipped. The loopback Axum integration created and edited an address-only stop reminder and cancelled it after restarting with push disabled. |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 70 passed, 0 failed, 0 ignored. The SQLite fixture exercised both typed tap destinations, and the native Home contract preserved the reviewed address-only facility windows on a citywide search. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 2 minutes 11 seconds. 19 passed, 0 failed, 0 skipped on the API 35 emulator. The unsigned AAB was 24,949,775 bytes, SHA-256 `0bdf4fd49f524f60fb90a760f08545b8e529b5e7c4756af2caf6fcbb3d9c0a11`. |
| `ELISE_RELEASE_DIR="$PWD/dist" scripts/build-ios.sh`, then `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Both exited 0. The unsigned arm64 executable was 9,978,120 bytes, SHA-256 `589854b8080eb5f14a28916b863eb1f0b3885a954c0c8797a222d26d4f6f04cc`. |
| `xcodebuild build-for-testing` and `xcodebuild test-without-building` using the staged iOS regional fixture and locale settings above | Exit 0 with three passed, 0 failed, 0 skipped per simulator. The selection included `ReminderNavigationTests`, `testHomeOffersAnAddressOnlyDropOffWithoutAHomePoint`, and `testHomePreviewFollowsTheSelectedMunicipalityWithALegacyHomePoint`. The new Home test opened the address-only drop-off and displayed its reviewed hours in 11.395 seconds on iPhone 15 Pro in English and 7.677 seconds on iPad Pro 11-inch in Traditional Chinese. |

Logs and result bundles under `target/native-verification/` begin with `address-only-reminders`. The fixture uses the production scheduler and timetable validation with simulated delivery. [Real-device delivery checks](#release-checks-requiring-external-access)

## Verified opening times for native reminders

iOS and Android use cached, reviewed drop-off windows to offer opening times for the selected Taiwan date. The picker requires a valid selection and disables saving on a reviewed date with no service. The form keeps manual time entry when a cached region or reviewed rule is unavailable, with the live timetable checked by the server on save. The iOS reminder sheet now receives the selected place and date together, including on its first presentation from Places.

The published-edition fixture returned `07:00`, `14:00`, and `20:00` for Tianmu on Sunday, 6 December 2026, and no Sunday opening times for Shipai. The UI fixtures use an address-only depot with two opening windows. The Android journey also switches from a closed Saturday back to Friday and verifies that Save becomes enabled only after choosing a Friday opening time. The UI journeys stop before submitting a reminder.

| Check | Observed result |
| --- | --- |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 70 passed, 0 failed, 0 ignored. |
| `node --test tests/home-nearby.test.mjs` | Exit 0. 16 passed, 0 failed, 0 skipped in 194.398 ms. |
| Android `:app:connectedDebugAndroidTest` filtered to `tw.elisewait.app.PlacesAccessibilityTest` | Exit 0 in 31 seconds. Two passed, 0 failed, 0 skipped on the API 35 emulator. The Places test covered English and Traditional Chinese in one run. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 1 minute 26 seconds. 19 passed, 0 failed, 0 skipped on the API 35 emulator. The unsigned AAB was 24,959,379 bytes, SHA-256 `54df4a656f33031e199987cb82ea29ac4800378bed8bd4e2c688ed00d47101c5`. |
| `ELISE_RELEASE_DIR="$PWD/dist" scripts/build-ios.sh`, then `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Both exited 0. The unsigned arm64 executable was 10,083,328 bytes, SHA-256 `719325b3890fd31048f44109f45ac6e17933bb68768ffcf1a629f2e9672751fb`. |
| `xcodebuild build-for-testing` and `xcodebuild test-without-building` with the staged iOS regional fixture | Exit 0. Both the cached Places journey and the address-only Home journey passed on the iPhone 15 Pro in English (81.794 seconds) and on the 11-inch iPad Pro in Traditional Chinese (73.637 seconds). Each simulator ran two tests with 0 failures and 0 skips. The first run exposed a missing place in the reminder sheet, corrected by presenting the selected place and date together. |
| `xcodebuild test-without-building` with `EliseWaitTests/ReminderNavigationTests` and `EliseWaitTests/ReminderStoreTests` | Exit 0. Four passed, 0 failed, 0 skipped on the iPhone 15 Pro simulator. |

Logs and result bundles are under `target/native-verification/` with names beginning `facility-reminder-times`.

## Publication and packaging rehearsal

The read-only publication verifier validates the expected current and fallback editions, rejects a pointer that changes during the check, and checks the length and SHA-256 of each unique pack. It also checks that the pointer bypasses caches and that manifests and packs advertise immutable caching. The rollback fixture exercised mismatched current and missing fallback IDs, a same-length corrupted pack, a changing pointer, and a successful rollback. [Publication command](native-release.md#edition-publication-and-rollback)

| Check | Observed result |
| --- | --- |
| `npm run test:cloudflare` | Exit 0. Wrangler dry run succeeded. 23 passed, 0 failed, 0 skipped. |
| `verifyMobilePublication` through the Worker edition handler with the generated release files as its store | Exit 0. Verified edition `5a3197e26a85e5d36e32dc60dab6b336ef65705b1bae84980e3b9b3c727156da`, source `b1c172b+local`, and 27 unique pack digests. |
| Android accessibility selection from `native-ci.yml` at 200% font scale, 1600 × 2000 pixels and density 220 | Exit 0 in 34 seconds. Three passed, 0 failed, 0 skipped on the API 35 arm64 emulator, including the new reminder picker within the cached Places journey. Original display settings were restored. |
| `scripts/package-android-release.sh` with build `43` and a disposable local certificate | Exit 0. Gradle succeeded in 3 seconds and `jarsigner` verified the bundle and the script matched the certificate alias. The AAB was 24,978,295 bytes, SHA-256 `f172afde83650a3a711c5de5cea7506c4bb4de2fa9a6a64854ce40e21b46c4d8`. `jarsigner` reported the self-signed certificate, missing timestamp and differences between its archive and streaming readers. This rehearsal used no Play credentials. |
| `node --test tests/native-store-release.test.mjs` | Exit 0. Four passed, 0 failed, 0 skipped in 217.987 ms. The tests exercised simulated Play internal publication and the Xcode export options for TestFlight Internal Only. |
| Public host read-only probes | The site root returned HTTP 200. The edition pointer, native capability API and both app-association endpoints returned HTTP 404. The publication verifier stopped at `current.json` with exit 1. |

Logs under `target/native-verification/` begin with `release-gates`. The GitHub repository listed neither new native workflow as of the check. The native branch and workflow changes are local.

## Push provider diagnostics

Both deployments report `native_push_delivery` with the provider, scheduler outcome and a fixed reason. Provider acceptance appears separately from delivery to an app. The diagnostic fixtures pass private values in simulated provider errors and assert that events contain only these fixed fields. The bundled Worker fixture emitted APNs `accepted`. The Axum test ran the actual Node sender and emitted APNs `unavailable` with reason `configuration`, then `retry` with reason `authorization` for an invalid test key. Neither test needs a live provider account. [Operator runbook](native-release.md#publishing-profiles)

| Check | Observed result |
| --- | --- |
| `npm run test:cloudflare` | Exit 0. Wrangler dry run succeeded, with 23 passed, 0 failed and 0 skipped in 10.314 seconds of tests. The transport fixture distinguished invalid tokens, authorization, throttling, provider outages and network errors while preserving retry decisions. |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored --show-output` | Exit 0. 70 passed, 0 failed, 0 ignored. The subprocess test recorded both diagnostic categories on Axum. |
| `node --test tests/native-api.test.mjs` | Exit 0. One passed, 0 failed, 0 skipped in 13.507 seconds. The loopback server retained reminders after restart and accepted cancellation after disabling delivery. |

Logs are under `target/native-verification/` with names beginning `provider-diagnostics`.

## Home map pin and confirmation

Opening the map centers it on the current valid draft or the saved home. Choosing an address result or obtaining a foreground fix recenters the open map. A tap changes the draft, while Save still validates the point against Taiwan’s boundaries. Moving the Android pin works even when the neutral map has no basemap tiles.

| Check | Observed result |
| --- | --- |
| `node --test tests/home-point-browser.test.mjs tests/location-boundaries.test.mjs` | Exit 0. Five passed, 0 failed, 0 skipped in 1.381 seconds. The browser fixture exercises draft map movement before confirmation, persistence after saving, and locality uncertainty. |
| Android `:app:connectedDebugAndroidTest` filtered to `tw.elisewait.app.HomeJourneyTest` | Exit 0 in 18 seconds. Two passed, 0 failed, 0 skipped on the API 35 arm64 emulator. After reopening Home, the test waited for the saved MapLibre marker, tapped the map, verified that the draft changed while the saved coordinates stayed intact, and saved the new Taipei point. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 1 minute 29 seconds. 19 passed, 0 failed, 0 skipped. The unsigned AAB was 24,959,903 bytes, SHA-256 `d9e41f4b1a07b1f477faff6729f95b0fd5ba0fa83090fb443497e8ca5001602d`. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. The unsigned arm64 executable was 10,127,480 bytes, SHA-256 `3531ba329c52004d67ca1320ce786fc57b1c34f128e97ec397a13ab27f188bb7`. |
| `xcodebuild build-for-testing` and `xcodebuild test-without-building` filtered to `EliseWaitUITests/HomeJourneyTests/testHomeMapDraftPersistsAfterConfirmation` | Exit 0. One passed, 0 failed, 0 skipped on each simulator. The iPhone 15 Pro in English took 29.831 seconds and the 11-inch iPad Pro in Traditional Chinese took 28.904 seconds. Both saved a point picked on the map, relaunched and showed the saved coordinates in Taipei. The native CI workflow uses the same two locales for this case. |

Earlier UI attempts tapped the iOS switch row before targeting the switch control and checked the Android draft before MapLibre finished dispatching the gesture. The final tests target the switch and wait for the rendered pin. Logs and result bundles under `target/native-verification/` begin with `home-map`.

## Edition dependencies and cache repair

The clients prepare and verify a manifest’s dependencies before opening or installing the requested pack. The transport fixture added the chain `region-taipei → reference → boundaries → sorting`. A corrupted boundary pack kept the `19:30` edition active and prevented requests for the dependent packs. Retrying adopted `20:15`. After cache corruption, the clients redownloaded the damaged boundary pack and reused the intact regional pack. Route browsing keeps using the timetable’s edition while a municipality is open from an earlier cached edition.

| Check | Observed result |
| --- | --- |
| `ELISE_EDITION_DIR="$PWD/dist/editions" scripts/test-swift-binding.sh target/native-contract-sorting` | Exit 0. The Swift host binding passed bundled sorting, schema fallback, rollback and the dependency repair fixture. The iOS pull request workflow now runs the host fixture before the simulator tests. |
| `ELISE_EDITION_DIR="$PWD/dist/editions" scripts/test-native-edition-storage.sh target/native-contract-sorting` | Exit 0. APFS returned `ENOSPC` during pack installation and edition activation. Both failures left the `19:30` timetable readable, and retry adopted `20:00`. Dependency recovery and rollback passed on the same temporary volume. |
| Android `:app:connectedDebugAndroidTest` filtered to `tw.elisewait.app.EditionRecoveryTest` | Exit 0 in 30 seconds. Four passed, 0 failed, 0 skipped on the API 35 arm64 emulator. |
| `ELISE_RELEASE_DIR="$PWD/dist" scripts/test-android-edition-storage.sh emulator-5556` | Exit 0. One passed, 0 failed, 0 skipped in 4.951 seconds on a fresh API 35 arm64 emulator. The mounted 32 MiB volume returned `ENOSPC` during pack installation and edition activation. Both failures retained `19:30`, and retry adopted `20:00`. The script unmounted the volume and removed the fixture apps. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 1 minute 36 seconds. 19 passed, 0 failed, 0 skipped on the API 35 arm64 emulator. Unsigned AAB 24,959,700 bytes, SHA-256 `75a0249807088301787a53595ce6072d778e2976e24c31d2103145ecd543d487`. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. Unsigned arm64 executable 10,130,472 bytes, SHA-256 `fd0e78ec9f0c5491de14aa441b457b34367b9f31baec2e831f013a292242093d`. |
| `xcodebuild build-for-testing` and staged `xcodebuild test-without-building` for `testAddressOnlyStopOpensFromSearchAndSavedHome` and `testCachedTimetableOpensWithMapVisible` | Exit 0. Two passed, 0 failed, 0 skipped on the iPhone 15 Pro in English and two passed, 0 failed, 0 skipped on the 11-inch iPad Pro in Traditional Chinese. The address-only route and saved stop remained reachable from the cached timetable. |

Logs and result bundles under `target/native-verification/` begin with `edition-dependencies`.

## Official route geometry from a cached edition

The regional directory keeps the manifest that supplied its timetable. Both apps use it to locate, validate and read the official geometry and its attribution. An address-only route can use the geometry to center its map. If a newer global edition is active, browsing the cached route leaves that selection intact. The Rust fixture changed both the timetable and the geometry and verified that an already open directory continued to read the original shape after the newer region became active. [Simulator fixture command](native-release.md#iphone-and-ipad)

| Check | Observed result |
| --- | --- |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 71 passed, 0 failed, 0 ignored, including the cached official geometry, its source and license, and the newer shape after activation. |
| `node --test tests/street-shapes.test.mjs tests/route-directory.test.mjs` | Exit 0. Eight passed, 0 failed, 0 skipped in 4.426 seconds. The browser fixture exercised an applicable official shape and reused it offline. |
| `xcodebuild build-for-testing` and `xcodebuild test-without-building` with `--route-fallback` fixture staging | Exit 0. The address-only route and saved-stop journey displayed official attribution on the iPhone 15 Pro in English (39.301 seconds) and the 11-inch iPad Pro in Traditional Chinese (46.223 seconds). Each ran one test with 0 failures and 0 skips. An earlier iPad attempt panned inside the map while trying to scroll the sidebar. The passing test scrolls next to the map. The standard fixture was restored on both simulators. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. The unsigned arm64 executable was 10,131,576 bytes, SHA-256 `8daab2dd75a4cf7a57ca83a857dfce5e6512aa03c0cccb200630253f5b653957`. |
| Android `:app:connectedDebugAndroidTest` filtered to `tw.elisewait.app.PlacesAccessibilityTest` | Exit 0 in 32 seconds. Two passed, 0 failed, 0 skipped. The same cached Taipei timetable displayed official attribution with a newer active edition in both English and Traditional Chinese. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 1 minute 25 seconds. 19 passed, 0 failed, 0 skipped on the API 35 arm64 emulator. The unsigned AAB was 24,961,960 bytes, SHA-256 `444093aaf7ed82d7054b9e581cb758dfd0298b81463049302082bccff8f8ab59`. |

Logs and result bundles under `target/native-verification/` begin with `cached-route-geometry`.

## Directions to the printed pickup location

The native clients use the same destination as the web. When a map pin marks a reference house and the truck stops beside or across from it, walking directions use the published municipality, district and timetable address. The place details identify the reference house and link to its address source. Intersection stops continue to use their published coordinate and offer an intersection source. Address-only stops use their published address.

| Check | Observed result |
| --- | --- |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 71 passed, 0 failed, 0 ignored. Checked all 18 published Chiayi City reference-house offsets and the region’s intersections, regular coordinates and address-only stops. |
| `node --test tests/chiayi-stop-locations.test.mjs tests/places-browser.test.mjs tests/clothing-bins-browser.test.mjs` | Exit 0. Five passed, 0 failed, 0 skipped in 3.821 seconds. The browser verified the same reference-house address rule along with the address-only directories. |
| `xcodebuild build-for-testing` and staged `xcodebuild test-without-building` for reference-house directions, cached place details, and cached map selection after rotation | Exit 0. Three passed, 0 failed, 0 skipped on each simulator. The reference-house directions case took 11.770 seconds on the iPhone 15 Pro in English and 11.786 seconds on the 11-inch iPad Pro in Traditional Chinese. The cases checked the app’s directions and source controls. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. Unsigned arm64 executable 10,165,336 bytes, SHA-256 `1832d1f2403abe8acc70384a7a775bca0a2afb606fbe9a7f76b699fb05a04f99`. |
| Android `:app:connectedDebugAndroidTest` filtered to `tw.elisewait.app.PlacesAccessibilityTest` | Exit 0 in 31 seconds. Two passed, 0 failed, 0 skipped on the API 35 emulator. The directions and source controls were detected in both locales. The initial run still applied a route filter when checking a different stop. The corrected fixture visits the reference-house stop before filtering the route. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 1 minute 21 seconds. 19 passed, 0 failed, 0 skipped. Unsigned AAB 24,971,391 bytes, SHA-256 `27664aaf40edf47ca2fe190edf1f338f6dfc79cc0f60b40dc8cd5182bd84a5d1`. |
| Android Places accessibility selection at 200% font scale, 1600 × 2000 pixels and density 220 | Exit 0 in 31 seconds. Two passed, 0 failed, 0 skipped. The reference-house directions and address source were reachable in both languages in the single-pane layout. Original emulator display settings were restored. |

Logs and result bundles under `target/native-verification/` begin with `place-directions`.

## Sharing sorting guidance and routes

Both apps expose share actions for a resolved item and a selected collection route. Item links carry the public item ID, municipality, district and language. An explicit guidance date in an incoming link is used for the calculation and retained when sharing. A fresh item selection uses the current Taiwan date. Route links carry the selected route, date, material stream and locality. A web `general` stream opens as the native General waste filter, and the browser fallback serializes it as `general`.

| Check | Observed result |
| --- | --- |
| `npm run test:cloudflare` | Exit 0. Wrangler dry run succeeded and 23 tests passed, 0 failed, 0 skipped. The fallback fixture checked a dated item and a route with date, stream, language and district. |
| `node --test tests/native-api.test.mjs` | Exit 0. One passed, 0 failed, 0 skipped in 10.262 seconds. The loopback Axum server returned the same item and route browser destinations. |
| `ELISE_EDITION_DIR="$PWD/dist/editions" ELISE_SORTING_DIR="$PWD/target/native-contract-sorting" cargo test --locked --workspace --all-features -- --include-ignored` | Exit 0. 71 passed, 0 failed, 0 ignored. Item and route links round-tripped through the typed public destination contract. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 1 minute 32 seconds. 19 passed, 0 failed, 0 skipped on the API 35 arm64 emulator. Tests intercepted the native chooser and checked the outgoing dated item link and both locales’ route links. Unsigned AAB 24,974,151 bytes, SHA-256 `5c6f89325f80c845924e8d8fc8c5e2a29e5f2d420547169556f0bfe3b9321567`. |
| `xcodebuild build-for-testing` and `xcodebuild test-without-building` for the bundled sorting and cached route journeys | Exit 0. The iPhone 15 Pro ran the sorting case in 31.082 seconds and the English route case in 37.854 seconds. The 11-inch iPad Pro ran the sorting case in 24.717 seconds and the Traditional Chinese route case in 33.615 seconds. Four passed, 0 failed, 0 skipped. Each sorting case exercised both languages and checked its share control. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. Unsigned arm64 executable 10,207,824 bytes, SHA-256 `e902d1dcbcd54de6727084f0025a8e667ed3935ed91e19e24fe9926ccc05e61e`. |

Logs and result bundles under `target/native-verification/` begin with `native-shared-links`.

## Android reminder draft restoration

Android restores the reminder sheet with its pickup identity and the draft’s date, verified opening time, lead time and weekly selection. The draft retains its job and request IDs. A notification permission grant can resume the approved save after recreation and timetable checks, and it applies to the request the user approved. The weekly choice exposes its label and checked state together for accessibility.

The cached Places journey recreates the activity with a timed drop-off reminder open. Its fixture sets `18:00`, 17 minutes of lead time and weekly repetition in both languages. The journey checks the restored form before closing it.

| Check | Observed result |
| --- | --- |
| Android `:app:connectedDebugAndroidTest` filtered to `PlacesAccessibilityTest`, `ReminderStoreTest` and `ReminderNavigationTest` | Exit 0 in 42 seconds. Six passed, 0 failed, 0 skipped on the API 35 arm64 emulator. It checked the restored facility draft, reminder store conflict behavior, and notification tap deduplication. The recreation journey stopped before submitting the reminder. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 1 minute 28 seconds. 19 passed, 0 failed, 0 skipped. Unsigned AAB 24,977,104 bytes, SHA-256 `58c1bb49a750380e810f30a9f01bac5b1aa1c75b083167f7c328875b530a0060`. |
| `PlacesAccessibilityTest` at 200% font scale, 1600 × 2000 pixels and density 220, with `eliseRequireSinglePane=true` | Exit 0 in 31 seconds. Two passed, 0 failed, 0 skipped. The weekly control and restored draft were reachable in English and Traditional Chinese. Original display settings were restored. |

Logs under `target/native-verification/` begin with `reminder-recreation`.

## Fleet authorization at the point of request

Both clients read the current fleet authorization after waiting for the scheduler and before fetching a publisher feed. Positions, reviewed New Taipei route observations and Kaohsiung estimates use this check. When an estimate feed is withdrawn, the corresponding cached estimate clears. During a municipality change, a previously loaded region cannot supply the new municipality’s feed. The map distinguishes observed, unverified, rate-limited, unavailable and offline states while keeping the published timetable accessible. [Operator settings](native-release.md#domains-maps-and-fleet-access)

| Check | Observed result |
| --- | --- |
| `npm run test:cloudflare` | Exit 0. Wrangler dry run succeeded and 23 passed, 0 failed, 0 skipped in 10.517 seconds of tests. The Worker fixture withdrew Kaohsiung estimates while preserving vehicle positions and both native transport capabilities. A second restart disabled APNs and retained FCM, the Web Push alarm and the ability to decrypt the delivered Web Push payload. |
| `node --test tests/gushan-live.test.mjs tests/new-taipei-live.test.mjs tests/chiayi-live.test.mjs tests/tainan-live.test.mjs tests/taichung-live.test.mjs tests/nationwide-preview.test.mjs` | Exit 0. 24 passed, 0 failed, 0 skipped in 2.421 seconds. |
| `xcodebuild build-for-testing` and `xcodebuild test-without-building` for `EliseWaitTests/FleetTests` and `testCachedTimetableOpensWithMapVisible` | Exit 0. Three passed, 0 failed, 0 skipped on each iOS 17.2 simulator. The fixture withdrew estimates during the poll wait and verified that GPS positions stayed authorized. The cached timetable journey took 15.597 seconds on the iPhone 15 Pro in English and 11.453 seconds on the 11-inch iPad Pro in Traditional Chinese. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. Unsigned arm64 executable 10,229,664 bytes, SHA-256 `9236385b2edb71a90bab9c712ae59390cce9518bcdb1aecf30a80d03dfe72960`. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 1 minute 30 seconds. 20 passed, 0 failed, 0 skipped on the API 35 arm64 emulator, including authorization after the poll wait and cancellation on map hide, background and connectivity loss. Unsigned AAB 24,978,136 bytes, SHA-256 `32c468fccecd8b18d3697f3e6b7de4942f9bd228c5ddb5fa2b9575d376a11170`. |

Logs and result bundles under `target/native-verification/` begin with `fleet-authorization`. The fixtures use reviewed source files and simulated deployments. The live publisher authorization and physical-device checks remain open.

## Native reminder token registration order

Save and refresh use one token registration sequence per app process. Each write gets the current provider token after earlier writes finish. The iOS callback sequence also ignores a delayed older APNs callback. The Android fixture let the first write finish with an error and confirmed that the next write registered the rotated token. The server’s existing generation check still protects an installation from a prior send’s delayed invalid-token result.

| Check | Observed result |
| --- | --- |
| `xcodebuild build-for-testing` and `xcodebuild test-without-building` for `EliseWaitTests/ReminderNavigationTests` and `EliseWaitTests/ReminderStoreTests` | Exit 0. Five passed, 0 failed, 0 skipped on each iOS 17.2 simulator. The APNs token ordering case took 0.159 seconds on the iPhone 15 Pro and 0.157 seconds on the 11-inch iPad Pro. |
| `xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release -destination 'generic/platform=iOS' -derivedDataPath target/ios-device-local CODE_SIGNING_ALLOWED=NO build` | Exit 0. Unsigned arm64 executable 10,240,704 bytes, SHA-256 `a9414fb08408f42da2aa5c981ec4a81084b0bb329dfe1e69913cd8dc95f57350`. |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease` | Exit 0 in 1 minute 28 seconds. 21 passed, 0 failed, 0 skipped on the API 35 arm64 emulator. The FCM registration ordering case took 0.001 seconds. Unsigned AAB 24,979,762 bytes, SHA-256 `544a787034a2ff93f3ef087e9f3c7ad7133ec6fae851d1936309ece67c9a2f88`. |
| `npm run test:cloudflare` | Exit 0. Wrangler dry run succeeded and 23 tests passed, 0 failed, 0 skipped in 10.542 seconds. The queue tests retained their delayed invalid-token and legacy Web Push coverage. |
| `node --test tests/native-api.test.mjs` | Exit 0. One passed, 0 failed, 0 skipped in 10.066 seconds. Axum retained jobs across a restart and allowed cancellation with delivery disabled. |

Logs and result bundles under `target/native-verification/` begin with `token-order`. The client ordering tests use fixture token values and make no provider requests.

## Android API 36 and 16 KiB release compatibility

The release now compiles against and targets Android 16 (API 36), with Android 8.0 (API 26) as the minimum. Google Play began requiring API 36 for new app submissions and updates on August 31, 2026. The CI job selects a 16 KiB Android 16 emulator and calls one Bash script so the accessibility pass and its display cleanup run in the same shell. [Google Play target API requirements](https://support.google.com/googleplay/android-developer/answer/11926878)

| Check | Observed result |
| --- | --- |
| `ELISE_RELEASE_DIR="$PWD/dist" apps/android/gradlew -p apps/android :app:connectedDebugAndroidTest :app:bundleRelease :app:assembleRelease` | Exit 0 in 1 minute 34 seconds. 21 passed, 0 failed, 0 skipped in 78.964 seconds of tests on the API 35 arm64 emulator with 4,096-byte pages. The unsigned AAB was 24,979,855 bytes, SHA-256 `63ffdd915906a3d49dd0dc0f92d39b08a4862ae271aaf4d766bb81fe112b7d88`. The unsigned APK was 49,956,208 bytes, SHA-256 `29e110acd1b1d037b9fbb21281ac0b385fbade0066965f3a8dd7dcabf7f1168f`. |
| `bundletool validate`, `dump manifest`, `dump config`, and `build-apks` with bundletool 1.17.2 | Exit 0. Target SDK 36, minimum SDK 26, and `PAGE_ALIGNMENT_16K`. Bundletool signed the generated APKs with the local debug key. |
| Python ELF inspection of the AAB and `zipalign -c -P 16 -v 4` on the bundletool-generated ABI split APKs | Exit 0. All 24 ELF load segments across eight libraries had 16,384-byte alignment and congruent file and virtual offsets. Both arm64-v8a and x86_64 splits passed Android build-tools 36.0.0 alignment verification. |
| `bundletool install-apks` and `python3 scripts/benchmark-android-startup.py --serial emulator-5556 --samples 5` | Install and benchmark exited 0. The arm64 Android 16 emulator reported 16,384-byte pages and installed the release splits. All five process-cold offline launches reached the sorting search field. First frame took 308, 172, 137, 147 and 146 ms, median 147 ms. Fully drawn took 496, 300, 264, 257 and 248 ms, median 264 ms. The first benchmark command checked the radio settings while they were still changing and exited 1 before taking a sample. |
| `ELISE_RELEASE_DIR="$PWD/dist" bash scripts/test-android-16k-emulator.sh` on the API 36 arm64 emulator | Exit 0. The normal run built and tested in 1 minute 5 seconds. 21 passed, 0 failed, 0 skipped in 58.711 seconds of tests. The 200% font scale tablet run built and tested in 26 seconds. Three passed, 0 failed, 0 skipped in 20.991 seconds of tests. Cleanup restored the 1080 × 2400 display at 420 dpi and 100% font scale. |
| `bash scripts/test-android-16k-emulator.sh` on the API 35 4 KiB emulator | Expected exit 1 before instrumentation, with the observed 4,096-byte page size in the error. |
| `node --test tests/native-store-release.test.mjs` | Exit 0. Four passed, 0 failed, 0 skipped in 300.434 milliseconds. These tests use fixture store endpoints. |

The build used fixture edition `5a3197e26a85e5d36e32dc60dab6b336ef65705b1bae84980e3b9b3c727156da`. Logs and results under `target/native-verification/` begin with `android-api36`. The GitHub Actions workflows passed local YAML parsing. The x86_64 GitHub-hosted workflow still needs its first run.

## Home-first navigation and visual review

Both apps now open on the selected municipality’s collection summary. The release-mode Android startup benchmark checks that the Home sorting shortcut is actionable. iOS Home, Sort, Places and Agenda use persistent tabs. Android exposes Agenda directly from Home. Location setup opens separately on iOS and expands on demand on Android.

| Check | Observed result |
| --- | --- |
| iOS 27.2 iPhone simulator, EliseWait scheme, unit tests and three UI journeys | 11 unit tests and three UI tests passed. The UI tests cold-launched Home, followed every primary tab, opened a shared item and returned Home, and compared municipal sorting guidance in both languages. The separate largest-Dynamic-Type sorting audit passed in 15.733 seconds. |
| iOS 17.2 iPhone and iPad simulators | Three iPhone tests for saved-stop navigation, booked bulky items and Taiwan-date agenda passed in 54.977 seconds. Six iPad Home and sorting tests passed. After the Save action moved below the form, map-pin save and relaunch passed on iPhone in 22.696 seconds and iPad in 24.927 seconds. Location denial, coordinate validation and persistence passed on iPhone in 50.049 seconds and iPad in 52.241 seconds. |
| Android 16, arm64 emulator with 16 KiB pages | `ELISE_RELEASE_DIR="$PWD/dist" bash scripts/test-android-16k-emulator.sh` exited 0. 22 standard tests passed in a 1 minute 11 second build and test run. Three more tests passed at 200% font scale in 28 seconds. |
| Offline Android release launch | Three process-cold launches reached the actionable Home screen. Time to first frame was 327, 313 and 306 ms. Fully drawn was 479, 446 and 437 ms. |

The native edition pointer returned HTTP 404 during this pass. With no timetable downloaded, Places links to the municipality’s official lookup. Sorting and the municipal collection summary are available from bundled data. Screenshots and signed-device install/launch logs are in `target/ux-review/`. Android instrumentation and benchmark results are in `target/native-verification/redesign/`.

## Production timetable publication

On December 8, 2026, the production build began generating native timetables from the same municipal data as the website. The release workflow checks the live pointer, manifest and every referenced pack after deployment. [Production deployment](https://github.com/dklassic/EliseWait/actions/runs/48062942991)

| Check | Observed result |
| --- | --- |
| Public `GET /editions/current.json` | HTTP 404 before the release and HTTP 200 afterward. Production edition `6b3d0d4011ae77b0966e40fa6feff027307d72f4c50965586edcc60384989a28`, source revision `11cef7e`. |
| `node scripts/verify-mobile-publication.mjs https://elise-wait.chosenconcept.workers.dev 6b3d0d4011ae77b0966e40fa6feff027307d72f4c50965586edcc60384989a28` | Exit 0. The served manifest and all 27 packs passed schema, cache-header, size and SHA-256 checks. |
| `TEST_RUNNER_ELISE_VERIFY_LIVE_TIMETABLE=1` with `-only-testing:EliseWaitUITests/HomeJourneyTests/testDownloadSelectedMunicipalityAndShowUpcomingPickups` | iOS 27.2 simulator passed the live download, verified the municipal receipt, and found a timed pickup on Home before and after relaunch. |
| Same live UI test on a physical iPhone 16 Pro, iOS 27.2.1 | Xcode reported `TEST BUILD SUCCEEDED` and `TEST EXECUTE SUCCEEDED`. One test passed, zero failed and zero skipped in 29.169 seconds of test execution. The phone downloaded the New Taipei City timetable and showed the 20:57 pickup on Home before and after relaunch. Xcode saved the receipt and relaunched Home screenshots in `target/timetable-device/live-iphone.xcresult`. |
| Web Home reference at deployed revision `11cef7e`, `node --test tests/home-nearby.test.mjs tests/schedule-days.test.mjs` | Node 24.22.3 exited 0. All 27 web pickup and calendar tests passed, zero failed and zero skipped, in 213.627875 ms. |

## iPhone Home parity with the published website

The reference was the production web Home at revision `11cef7e`. The iPhone checks used both the owner's selected New Taipei district and a public Banqiao Station pin passed as launch arguments. The full-day list uses Taiwan time, includes timed drop-offs, and compares distances from the saved pin. The optional foreground location changes only the walking estimate. [Live web Home](https://elise-wait.chosenconcept.workers.dev/#home?area=new-taipei&lang=en)

| Check | Observed result |
| --- | --- |
| `ELISE_RELEASE_DIR="$PWD/dist" bash scripts/build-ios.sh` and signed Xcode `build-for-testing` | The Swift bindings, iOS device and simulator libraries, bundled source records, and Xcode project built successfully. CoreDevice installed the Apple Development build on the iPhone 16 Pro. |
| Live XCUITest on the iPhone 16 Pro, iOS 27.2.1 | Both tests passed with zero failures or skips. Home showed the 21:23 Sanchong pickup, a two-minute countdown and all three accepted materials after download and again after relaunch (28.905 s). The public-pin test selected unlimited radius, sorted by distance, opened walking estimates, hid and restored past visits, then opened reminder settings (27.735 s). Result and screenshots are under `target/home-parity/iphone-delivery.xcresult` and `target/home-parity/delivery-evidence/`. |
| Fresh iOS 17.2 simulator, `testFirstLaunchLoadsUpcomingPickupWithoutInteraction` | One passed in 4.864 s with zero taps after launch. Taipei's timetable downloaded automatically. The first row showed a timed drop-off open from 06:00 to 23:00 with its address and materials. The SHA-256 of the 1,629,386-byte installed regional pack matched production. |
| Staged iPhone 15 Pro simulator, iOS 17.2 | `fixture-home.xcresult` recorded six passes, zero failures and zero skips. Two tests exercised countdown and full-day filtering. Four UI journeys covered cold launch, tab and Home shortcuts, saved-stop metadata, full-day filters, reminders and a selected pickup's tracking map. |
| iOS 17.2 foreground and accessibility regressions | The displayed countdown for the same 23:59 stop changed from 2 h 40 min to 2 h 39 min with Home left open (32.342 s). Direct walking directions and save/unsave passed at normal text size (17.306 s) and maximum accessibility size (42.901 s). The saved-home municipality migration test passed in 19.685 s, and the address-only drop-off and direct truck-map journey passed in 12.909 s. |
| Home controls at large text sizes on iOS 27.2 | The iPhone 18 Pro simulator exercised ten common Home controls at the standard Large size in 79.639 s. The first maximum-text pass took more than twelve swipes to reach Home location. After moving its button ahead of the pickup cards at accessibility sizes, both the direct button and the collection-area picker opened the editor (29.997 s). On the physical iPhone, the full-day filters, walking controls and reminder settings passed again in 27.060 s. |
| iPhone 18 Pro simulator, iOS 27.2 | Three passed, zero failed and zero skipped. Bundled data supplied Yilan recycling examples and Nangan's individual notices and source dates (0.074 s). The Taiwan-date Agenda UI test passed in 9.139 s and opening the dated official citation on Home passed in 9.002 s. Results are under `target/home-agenda-parity/`. |
| Published web reference | `node --test tests/home-nearby.test.mjs tests/schedule-days.test.mjs` passed 27/27 in 220.117584 ms. The Home, home-pin and saved-stop browser suites passed 3/3 in 3,476.93375 ms, including the regional calendar states, countdown, alternatives, full-day controls and saved-stop ordering. |
| Shared code | `cargo test --locked --workspace --all-features -- --include-ignored` with staged edition and sorting data passed all 74 tests with zero failures or skips. `scripts/check-native-contracts.sh` passed 11 Rust tests and 13 JavaScript tests. Android `:app:assembleDebug` completed successfully in 41 s with the regenerated Kotlin bindings. |

The final maximum-text check passed in 16.573 s. It verified that the English date wraps between words, all three service icons fit beside their labels, and Home location opens directly. Screenshots are in `target/home-agenda-parity/layout-ax5-final-evidence/`. The final signed build reported `BUILD SUCCEEDED`. CoreDevice installed and launched it on the iPhone 16 Pro and confirmed a running EliseWait process. Build, install and launch receipts are in `target/home-parity/shipped-*.log`.

The phone journeys opened reminder settings without scheduling a notification. End-to-end notification delivery still needs provider credentials and a separate device delivery check.

## Release checks requiring external access

The iPhone 16 Pro subsequently became available with an Apple Development identity and provisioning profile. Xcode signed the Home redesign for `tw.elisewait.app`, and CoreDevice installed version 0.1.0 (1) on the phone. After the phone was unlocked, CoreDevice launched the redesigned app and listed its running process. The Home journeys, tab navigation and linked-item launch were exercised on iOS simulators. Android verification used emulators. Store distribution signing and physical-device acceptance remain open.

| Access | Remaining checks |
| --- | --- |
| Physical iPhone, iPad, Android phone and tablet | Complete the paired acceptance journeys on signed builds. Measure cold data-ready and search latency, peak memory during regional indexing, and dense-area map response. Exercise VoiceOver, TalkBack, location denial, resize and rotation, map outage, storage exhaustion, and notification delivery and taps after backgrounding or closing each app. |
| Apple and Google signing and publishing | Verify automatic Universal Links and Android App Links against the published app-association files. Confirm the real upload and App Signing identities, export signed candidates, and validate TestFlight and Play internal track installs. |
| APNs and Firebase projects | Record authenticated APNs sandbox and FCM HTTP v1 acceptance from the intended deployment separately from receipt on devices. Exercise provider rotation, cancellation and expiry on the hosted or configured self-hosted deployment. |
| Cloudflare and source publishers | Provision retained R2, verify current and previous HTTPS assets, and roll back with the oldest supported signed client. Confirm source-specific fleet access and quotas, Android distribution tile terms and credits, and original-project distribution rights before release. |

## Web parity implementation, 8 December 2026

The [screen-by-screen survey and waste-type inventory](native-web-parity.md) records the published baseline. The following changes cover both platforms unless a platform is named.

| Journey | Implementation | Verification target |
| --- | --- | --- |
| Read a material anywhere in the app | The bilingual text renderers use the web's tied bag, recycling arrows, leaf and sofa. Each recognized occurrence has its own icon and foreground/surface pair. Public-bin and clothing-bin service names, official publisher status and negated material descriptions retain their distinct meanings. The underlying text remains available to VoiceOver and TalkBack. | Four light and four dark color pairs, equivalent glyph paths, mixed prose, structured labels and screen-reader text. [Swift renderer](../apps/ios/Sources/WasteText.swift) · [Compose renderer](../apps/android/app/src/main/java/tw/elisewait/app/WasteText.kt) |
| Find today's collection and a usable pickup | Android Home automatically obtains available local timetables and uses the shared whole-day visit index. Rows include facility windows, materials, countdowns, walking estimates, directions, tracking, saving and reminders. Residents can expand the list, choose a radius, change sort order, include past calls and inspect notices or coverage. A current walking position expires separately from the saved home. On both apps, when the current preview runs out, Home can show a dated pickup using the next seven days of locally available timetables. | New Taipei scheduled stops, Taipei timed drop-offs, expired visits, midnight, missing data, scoped walking, saved-only journeys and after-hours pickup preview. |
| Select a district or date and retain it | Apps remember districts per municipality and start new installs in English when the preferred operating-system language is English. Address queries retain Taiwanese house numbers, prioritize the selected district, combine downloaded stops and facilities with Photon matches, filter to Taiwan, and identify search outages. The Agenda groups by month and exposes date-specific sharing and stop lookup. Android displays calendar notices, material groups, dated citations and an Agenda tab. | Shared Agenda date opens Places with that service date; cross-city selection, denied location and offline fallback. [Link contract](../crates/trash-core/src/destination.rs) |
| Sort an item and act on the verdict | The catalog supports municipal item matches, conditions, tags, streams, source-specific status, alternative results and local help. Guidance connects to eligible dated stops, clothing bins, booking, official consultation or Agenda. Shared context includes conditions, village and eligible weekdays. Items expose variants, comparative guidance, source-attributed visual examples and a consensus where the evidence permits it. | Exact municipal diaper wording, wearable clothing, an eligible pickup, municipal bulb variants and the Lukang cleaning team. [Shared catalog](../crates/trash-mobile/src/catalog.rs) |
| Find a place or national route | Both platforms expose the Ministry directory, stable stop cards, route neighbors, dates, material schedules and municipal handoffs. The municipal directory has saved-only, village and item-day filters, all-date stream filtering, elapsed-window withdrawal, next-date lookup, stop sequence and date-qualified detail. Bins can be ranked from a selected origin. Suitable address-only junctions have a scoped lookup with ambiguity handling. Android includes an attributed street basemap and supports offline overlays. | Reviewed Ministry and municipal data, address-only cases, distances, correction/expiry logic, scoped provider records and cached geometry. [Place queries](../crates/trash-mobile/src/places/discovery.rs) · [Ministry index](../crates/trash-mobile/src/ministry.rs) |
| Understand a truck report | Fleet browsing exposes observation times, search, fresh and older reports, route scope and map focus. Stop detail carries provider-specific evidence separately from the published schedule. A qualifying Kaohsiung report can explain either an ambiguous match or a missing vehicle assignment. Native capabilities and individual feed settings control access to live provider data. | Controlled feed responses and shared evidence tests, including duplicate and missing Kaohsiung assignments. Live external service is a deployment check. |
| Set and manage reminders | The seven-day picker uses verified calls at the selected site. It shows materials, clocks, uncertainty, elapsed choices and the Taiwan alert time. Saved jobs show frequency, place, timing and delivery channel. Multiple foreground stop alerts survive relaunch, can be canceled independently and recheck their timetable before firing while Places is active. | Site grouping, source corrections, past calls, permission denial, missing provider and cancellation. |
| Book bulky items and check provenance | Booking rules identify the local or national authority, applicable district and channel availability. The sources directory combines municipal and national records, supports all-area and publisher/topic searches, and includes import and language credits. | Municipality-specific booking and district contacts, national record search and source dates. |
| Share before or after deploying OS links | Both apps check a fixed public redirect. They share a working website hash on older deployments and use the app-opening URL when the redirect is available. The shared parser preserves the public item, date, place and material context. | Worker fallback and native link round trips. A signed association still governs an installed app's automatic opening on a recipient's device. |

### Data compatibility

The local build generated 49 content-addressed packs, including 22 Ministry directories. The published edition at revision `11cef7e` also works with these clients. All 12 municipal packs that have supplemental official handoffs matched their published digests, covering 1,500 pickup records. The older sorting pack receives supplemental metadata only when the underlying catalog matches. A separate Hsinchu County download exercised the public Ministry snapshot with this edition. [Pack compatibility results](../target/native-full-parity/installed-compatibility.json)

### iPhone timetable download and Home

The signed development build of `tw.elisewait.app` installed and launched on the connected iPhone 16 Pro. In the first unlocked run, the production timetable downloaded successfully for New Taipei City. At 22:22 Taiwan time the Home preview correctly had no same-day pickups remaining for Sanchong District. The new preview can display the next published pickup while retaining the same-day status. The timetable had no calls on Wednesday 9 December and resumed on Thursday 10 December. [Initial device run](../target/native-full-parity/iphone-live-test.log) · [Sanchong timetable calculation](../target/native-full-parity/sanchong-service-dates.json)

The final signed build installed and the live test passed on the iPhone 16 Pro in **32.897 seconds**. After download and again after relaunch, Home showed **Thursday 10 December, 17:05 at 後竹圍街204號, 三重區**, with general waste, food scraps and recycling. CoreDevice then relaunched the app on the handset. [Signed build](../target/native-full-parity/iphone-final-parity-build.log) · [Install receipt](../target/native-full-parity/iphone-final-parity-install.log) · [Test log](../target/native-full-parity/iphone-final-parity-test.log) · [iPhone screenshot](native-parity-evidence/iphone-sanchong-home.png)

The iPhone 18 Pro simulator downloaded its selected municipality's timetable from the production service. The test checked the named download confirmation, returned to Home, read a published time from an upcoming pickup and checked the pickup again after relaunch. It passed in 36.287 seconds. The production edition pointer returned HTTP 200. [Xcode test log](../target/native-full-parity/ios-delivery.log) · [HTTP results](../target/native-full-parity/production-http.json)

### Native builds and resident journeys

| Check | Recorded result |
| --- | --- |
| `ELISE_RELEASE_DIR="$PWD/dist" scripts/build-ios.sh` and Xcode build-for-testing | Device and simulator Rust libraries, Swift bindings and Xcode project built. The signed iPhone 16 Pro build and the final iOS 17.2 simulator test build both reported `TEST BUILD SUCCEEDED`. [Bindings](../target/native-full-parity/bindings-final.log) · [Simulator build](../target/native-full-parity/ios-facility-final-build.log) |
| iPhone 18 Pro simulator, iOS 27.2 | **25 passed, 0 failed, 0 skipped**. Twenty unit/binding tests and five UI journeys covered cold launch, tab navigation, live timetable download and relaunch, location denial and saving a changed area, the Taiwan date and official sources. The UI run took 169.712 seconds. [Result summary](../target/native-full-parity/ios-delivery-summary.json) |
| Home follow-up on iPhone 18 Pro simulator, iOS 27.2 | **21 passed, 0 failed, 0 skipped**. Reran all 20 unit/binding tests and the cold-launch Home and tab-return journey after the after-hours Home change. [Result summary](../target/native-full-parity/ios-sanchong-regressions.json) |
| iPhone 15 and 15 Plus simulators, iOS 17.2 | **16 distinct fixture journeys passed** across the original runs and targeted reruns. Five Home journeys ran together in 83.931 seconds. Ten regional journeys covered address-only pickups, maps, timed drop-offs, public and clothing bins, reminder call selection and local bulky booking. One separate test reopened and removed a retired favorite in 11.948 seconds. [Per-case results and times](../target/native-full-parity/ios-fixture-verification.md) |
| Sorting and Ministry journeys on iPhone 15 Pro | **4 binding tests and 3 sorting UI journeys passed** in 0.280 and 48.256 seconds respectively. A separate public Ministry route test found Hsinchu County route J30220028 and opened the exact 十興路292巷 stop in 12.473 seconds. [Sorting log](../target/native-full-parity/ios-sorting-15pro.log) · [Ministry log](../target/full-parity-survey/places-ios-ministry-district.log) |
| Android debug build and instrumented tests | Gradle `:app:assembleDebug :app:assembleDebugAndroidTest` reported **BUILD SUCCESSFUL in 50s**, 88 tasks. The installed API 36 emulator reported a 16,384-byte page size. The first final-build run had one intermittent failure when tapping Save stop after reopening an address-only deep link. That journey passed on its targeted rerun in 10.599 seconds. At a 1600 × 2000 display, 220 dpi and 200% text, the three sorting and Places accessibility tests passed in 22.337 seconds. [Build](../target/native-full-parity/android-final-parity-build.log) · [First instrumentation run](../target/native-full-parity/android-final-parity-test.log) · [Targeted rerun](../target/native-full-parity/android-final-parity-retry.log) · [Large text](../target/native-full-parity/android-large-type.log) |
| Android dated Agenda and Ministry navigation | Opening a shared 18 December Agenda link brought 18 December to the top. “Check stops for this day” opened Places with the same selected date. A separate Ministry stop link opened the Hsinchu County address 十興路292巷, its material schedule and the neighboring 十興路302巷 stop. [Dated navigation](../target/native-full-parity/agenda-final-navigation.log) · [Ministry accessibility hierarchy](../target/native-full-parity/android-ministry.xml) |
| Android after-hours Sanchong Home | The emulator showed that today's service was finished and displayed the next Sanchong pickup on 10 December at 15:40, using the district timetable with no saved home point. [Emulator UI log](../target/native-full-parity/android-delivered-sanchong.log) |

All **26 tests passed in 70.573 seconds** when the full instrumentation suite was rerun on the final APK. [Full rerun](../target/native-full-parity/android-final-parity-rerun.log)

### Trash-type icons and colors

Each material's icon stays with its label when a row wraps. Home screenshots show general waste, recycling and food scraps together, including a Taipei timed drop-off open from 06:00 to 23:00 on Android. All five appearance tests passed in 50.393834 ms. They cover all four glyphs and light and dark palette pairs, as well as the published Chinese and English aliases. The native UI tests also check that the underlying wording remains available to accessibility. [iOS Home](native-parity-evidence/ios-home.png) · [iOS dark appearance](native-parity-evidence/ios-home-dark.png) · [Android Home](native-parity-evidence/android-home.png) · [Appearance test log](../target/native-full-parity/waste-delivered.log)

### Shared behavior and web regression checks

| Command | Recorded result |
| --- | --- |
| `npm run build:cloudflare` | Exit 0. Validated 61 sources, 47 snapshots and 2,288 dictionary entries. Built local edition `f591303b7a5b445e55cd45a37ec137114e94dd58da610ee9dd67a404a4421df5`. [Build output](../target/native-full-parity/cloudflare-delivered.log) |
| `cargo test --locked --workspace --all-features -- --include-ignored` with released edition and sorting fixtures | **81 passed, 0 failed, 0 ignored**. Includes guide conditions, destinations, eligibility, service windows, verified reminder sites, Ministry card identities, operator handoffs, distance order and the Gushan vehicle-assignment replay. [Workspace log](../target/native-full-parity/rust-delivered.log) |
| `scripts/check-native-contracts.sh` | **16 Rust tests and 13 Node tests passed**, including 1,978 agenda and locality vectors. Node took 1,902.431875 ms. [Contract log](../target/native-full-parity/native-contracts-final.log) |
| Node integration tests for native API, calendar, sorting, appearance and release | **14 passed, 0 failed, 0 skipped**, in 14,911.42125 ms. [Integration log](../target/native-full-parity/node-verified.log) |
| `npm run test:cloudflare` | Worker dry-run bundle succeeded. **23 passed, 0 failed, 0 skipped**, in 10,513.602458 ms, using controlled provider responses. [Worker log](../target/native-full-parity/worker.log) |
| `node --test --test-concurrency=2 tests/*browser*.test.mjs` | **37 passed, 0 failed, 0 skipped**, in 33,691.857917 ms against the locally built web app. The published-revision baseline also passed all 37 browser tests. [Current browser log](../target/native-full-parity/web-browser-delivered.log) · [Baseline log](../target/full-parity-survey/web-browser.log) |

### Production, physical-device and publisher checks

The production capability endpoint, the Apple and Android association files and the sample `/open/` redirect returned HTTP 404 on 8 December. Shared links therefore use the working public web URL on that deployment. A production Worker rollout, signed association identities and a verified installed-device tap are required to confirm automatic app opening. Live vehicle verification needs an authorized municipal feed and a reporting vehicle in the chosen service window. [Production HTTP results](../target/native-full-parity/production-http.json)

End-to-end background push needs APNs and FCM credentials for their respective apps and physical handsets. GPS and walking directions from a real position also require handset interaction. Signed beta distribution and store publication require the Apple and Google publisher accounts with the corresponding signing and upload permissions. Development installation on the connected iPhone succeeded independently of store distribution. [Release and device checklist](native-release.md)


## Android visual comparison with the mobile website

Compared the published EliseWait site at a 393 CSS pixel mobile viewport with the installed app on a Pixel 6. During the review, Taipei Home in both clients showed the Beitou timed drop-off with published hours of 06:00–23:00. The final Pixel screenshot was taken later, when Home showed a Daan pickup. The site used its light palette and the phone used the system dark setting. The app now adapts the site's main green, paper surfaces, borders and type hierarchy to both appearances. [Mobile web reference](native-parity-evidence/mobile-web-home-reference.png) · [Pixel before the pass](../target/design-parity/pixel-before-preview.png) · [Redesigned Pixel Home](native-parity-evidence/android-redesigned-home.png)

| Screen | Difference before the pass | Android design change |
| --- | --- | --- |
| App chrome | Android used an unbranded page heading, a default Material selection pill and inconsistent button foregrounds. | The shared header uses the EliseWait wordmark and a language switch. The bottom navigation follows the website's Home, Guide, Agenda and Places order and highlights the active destination with a rule. More provides native settings and offline data. |
| Home | The next pickup was below sorting, mapping, location and list controls. The daily heading used an ISO date and mixed the collection summary with navigation. | The date and collection heading use the site's green masthead. The next pickup follows it, with its time, address and materials visible together. Other stops, location setup and service shortcuts appear below. Reminders, saved stops and Agenda are accessible from the masthead. |
| Guide | Municipal categories were hidden in a dropdown below the item search. | The categories are visible as selectable filters with local counts and the established material colors and icons. Search and results use the same paper surfaces as the rest of the app. |
| Places | Place types and map controls followed directory and filter links. The types were hidden in a dropdown. | Pickup stops, timed drop-offs, public bins and clothing bins are visible together. The date and map controls are near the top. Residents can open the interactive map when needed. |
| Agenda | The month and each day had a similar visual weight, and full evidence for each entry made the list hard to scan. | Month shortcuts and headers group the dated rows. Each day shows its status, materials and stop action. Residents can expand collection details and sources in place. |

The Pixel installation uses the debug application ID `tw.elisewait.app`. The physical check covers Home, Guide, Places, Agenda, the header language switch in both directions and a return to Home. The design retains the system appearance setting and native map controls. [Pixel navigation log](../target/design-parity/pixel-release-check.log) · [Guide](../target/design-parity/pixel-final-sorting.png) · [Places](../target/design-parity/pixel-final-places.png) · [Agenda](../target/design-parity/pixel-final-agenda.png)

Design QA caught two layout-dependent regressions during development. The Home location editor now opens from the fixed municipality control in the masthead, and the Places date field stays above the map so it remains reachable after rotating or restoring the activity. The 200% text run passed all three sorting and Places accessibility tests in 23.195 seconds. The published website's Home regression passed in 3.217 seconds, and the five native material appearance checks passed in 51.802 ms. [Large-text tests](../target/design-parity/android-200-percent.log) · [Web Home test](../target/design-parity/web-home-test.log) · [Material appearance](../target/design-parity/waste-material-tests.log)

The final APK built successfully in 3 seconds with 88 Gradle tasks reported. All 26 instrumentation tests passed in 72.713 seconds. On the Pixel, the municipality shortcut opened the location editor, Done returned to Home, and Android reported EliseWait as the foreground activity. [Final build](../target/design-parity/android-release-check-build.log) · [Final instrumentation](../target/design-parity/android-release-check-tests.log)

## iOS design alignment with Android and mobile web

The iPhone and iPad apps now use the same Home hierarchy as the Android redesign. A branded header and language switch lead into the green daily masthead, with the next pickup immediately below it. The pickup, material summary and local service shortcuts use the same colors and icon meanings. A special, suspended or unverified daily schedule appears before the pickup. [iPhone Home](native-parity-evidence/ios-redesigned-home.png) · [iPad Home](native-parity-evidence/ipad-redesigned-home.png)

Guide exposes the municipality's waste categories as filters. Places exposes its four place types together and brings the date and native map controls forward. Agenda groups daily cards by month, makes the dates and stop actions prominent, and lets residents open evidence in place. The tab order matches Android. iOS uses its native tab bar, and the app follows the system light or dark appearance. The iPhone screenshot at the largest accessibility text size verified that the daily heading wraps in full. [Largest accessibility text](../target/ios-design-parity/iphone-largest-dark-preview.png)

The signed physical-device build succeeded. The previously connected iPhone 16 Pro was unavailable during this pass, so device installation and interaction were verified on simulators. [Signed build log](../target/ios-design-parity/signed-design-final.log)

| Verification | Result |
| --- | --- |
| Shared native unit tests on iOS 27.2 | 20 passed in 0.821 seconds. [Unit and UI log](../target/ios-design-parity/revised.log) |
| iPhone 18 Pro, iOS 27.2 | The final Home and tab journey passed in 44.379 seconds. Agenda's Taiwan-local date, Home source dates and the Guide accessibility audit passed in 10.191, 12.650 and 13.611 seconds respectively. [Home log](../target/ios-design-parity/mast-final.log) · [Agenda, sources and Guide log](../target/ios-design-parity/revised.log) |
| iPhone 15 Pro, iOS 17.2 | Four regional journeys passed in 109.484 seconds, covering saved stops, public and clothing bins, timed drop-offs, maps and official directory fallbacks. After the final masthead layout change, the saved-stop, language and bulky shortcut journey passed again in 20.944 seconds. [Regional log](../target/ios-design-parity/regional-revised.log) · [Final masthead check](../target/ios-design-parity/mast-saved.log) |
| Waste-type appearance | Five artwork and color checks passed in 43.389 ms. [Log](../target/ios-design-parity/material-appearance.log) |

The initial Home test waited for a sorting shortcut that now appears below the pickup card. The updated test checks the visible Home locality after relaunch and scrolls to the shortcuts before selecting them. The regional fixture test likewise scrolls to rows before asserting on the lazy directory.

The final simulator build reported `TEST BUILD SUCCEEDED`. The live Taipei timetable test passed in **32.797 seconds** after the final layout change, including the download confirmation, an upcoming pickup on Home, and the pickup after relaunch. [Final simulator build](../target/ios-design-parity/mast-final-build.log) · [Live test](../target/ios-design-parity/mast-final.log)

## iPhone Duo right-side navigation

Verified on the closed iPhone Duo simulator running iOS 27.2 (24B91016s). The outer display measured 466 × 678 points. iOS placed all five destinations in its right-side toolbar and kept the Home heading and schedule inside the content area. Apple documents this vertical placement for native navigation controls. [Simulator screenshot](native-parity-evidence/iphone-duo-right-bar.png) · [Apple's iPhone Duo design guidance](https://developer.apple.com/design/human-interface-guidelines/designing-for-iphone-duo)

The app already used native navigation controls. The initial UI tests looked only for a horizontal tab bar, while the Duo exposes the same destinations under a toolbar in its accessibility hierarchy. The updated test helper supports both representations. The new Duo-specific regression verifies the toolbar is on the right, the Home heading clears it and every destination responds to selection.

The physical device and the Duo's other display configurations were outside this verification.

The simulator build succeeded. All four iPhone Duo UI tests passed in **79.601 seconds**, including live Taipei timetable download and relaunch (34.227 s), all five right-side destinations (22.110 s), Agenda's Taiwan date (9.524 s) and Guide search and accessibility (13.740 s). The standard iPhone 15 Pro's Home and tab navigation test also passed (30.107 s). [Build](../target/duo-verification/final-build.log) · [Duo results](../target/duo-verification/right-bar.log) · [Standard iPhone results](../target/duo-verification/regular-iphone.log)

## iPhone Duo inner display

Manually tested the installed EliseWait debug build on 9 December 2026 in Xcode Device Hub using the fully open iPhone Duo simulator running iOS 27.2 (24B91016s). Both checks passed. Physical iPhone Duo verification is pending.

| Configuration | Result |
| --- | --- |
| Full-screen landscape | The navigation bar stayed on the right. Home, Guide, Agenda, Places and More all opened from it, and Home showed the upcoming Taipei timed drop-off (06:00–23:00). [Landscape screenshot](native-parity-evidence/iphone-duo-inner-landscape.png) |
| Landscape Split View with Files on the left | EliseWait filled the right pane and kept its navigation bar at the display's right edge. All five destinations opened from it. The Places map rendered within the pane, More showed Offline Data, and returning to Home showed the upcoming Taipei drop-off with Files still open beside it. [Split View screenshot](native-parity-evidence/iphone-duo-inner-split.png) · [Apple's Split View guide](https://support.apple.com/en-ie/guide/iphone/iphrj13y9uxz/ios) |
