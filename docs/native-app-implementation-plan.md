# EliseWait implementation handoff — web, iPhone, iPad, and Android

## Assignment

Implement fully native mobile clients for 愛麗絲，小等一下！ in the EliseWait repository. Deliver one SwiftUI application for iPhone and iPad, one Kotlin/Jetpack Compose application for Android phones and tablets, and the existing bilingual installable web app. The Apple and Android apps render their own screens and maps. Share Rust domain logic, reviewed municipal data, and hosted services across the three clients. Use the current web product as the behavioral reference. Deliver in independently testable increments through native beta builds and a production-ready release candidate.

**Starting point:** this plan was surveyed at Git revision `b1c172bed087cc256476ff1a2bda6d8bf674aa7a`. On another checkout, compare changes since that revision first. The plan describes proposed interfaces and deliverables. The surveyed checkout had no native projects. Native builds and device measurements are still pending.

**First session:** run the preflight below, capture the current sorting examples, and implement M1. Continue into the remaining milestones as dependencies permit. At handoff record the completed milestone, changes, test commands and results, unresolved device or credential checks, and the next runnable task. Branch from the user's current working revision, preserving any local work. Public deployment and store submission are separate operator actions. A push to this repository's main branch can deploy to production.

## Architecture and ownership

| Path | Implementation responsibility |
| --- | --- |
| `apps/ios/` (new) | Xcode project, SwiftUI navigation and screens, MapKit, Core Location, preferences and saved stops, Keychain for private credentials, notification registration and tap routing. One target supports compact and wide windows. |
| `apps/android/` (new) | Gradle project and wrapper, Compose navigation and adaptive screens, native map, foreground location, app-private preferences/storage, protected credentials, FCM registration and notification routing. Start with MapLibre Native and verify a tile provider suitable for distribution in M4. |
| `crates/trash-core/` | Search, normalization, and scoped rules today. Add platform-independent calculations in feature modules as each feature moves. Inject civil date, time, area and evidence so results can be replayed. |
| `crates/trash-mobile/` (new) | Thin UniFFI adapter for Swift and Kotlin over the shared Rust operations. Package Apple device/simulator libraries as an XCFramework plus generated Swift sources, and Android libraries and Kotlin bindings as a Gradle-consumable module. |
| `crates/trash-web/` | Existing Leptos shell, JS UI, WASM adapter, PWA, web storage, and Leaflet maps. Route each migrated calculation through WASM once parity is proven. No frontend directory move is needed to ship mobile. |
| `crates/trash-data/`, `data/`, `scripts/` | One source of reviewed municipal data and one build that produces the public data used by the web, mobile packaging, and reminder indexes. |
| `cloudflare/`, `crates/trash-api/` | Cloudflare serves the production web app, reminders, and two approved fleet relays. The Rust service supports self-hosting with an optional geographic API and its own reminder queue. Keep these deployment profiles explicit. |
| `tests/`, `crates/trash-core/tests/`, `.github/workflows/` | Existing browser, Worker, Python, Rust and WASM suites. Add common fixture vectors, binding tests and native journeys beside the corresponding consumers. |

Use coarse operations across the bindings, such as open edition, search, item guidance, day agenda, nearby visits, and preview for a selected stop. Keep a parsed index alive across queries. Return stable IDs, typed records, evidence and typed errors. Keep UI strings localizable and publisher-provided text attributed. Load and parse large datasets off the UI thread. Swift and Kotlin own lifecycle, navigation, rendering, OS permissions and transport. Live observations have a retrieval time and publisher timestamp distinct from the timetable. None of these requires a user account.

## Preflight and reference behavior

1. Read `README-full.md`, `CONTRIBUTING.md`, `docs/implementation.md`, `docs/municipal-feed-access.md`, `docs/truck-coverage.md`, `crates/trash-api/README.md` and both existing workflows. Inventory active routes and parameters in `crates/trash-web/static/app.js` and `common.js`. Resolve any drift against the working revision before porting.
2. Follow the prerequisites in `.github/workflows/ci.yml`. The surveyed checkout pins Rust 1.95.0, Node 24 in CI, Python 3.12 in CI, and the wasm-bindgen CLI version from `scripts/wasm-bindgen-version.py`. Use the workflow's Python dependencies and install the matching WASM runner. Add mobile targets only to the mobile setup. Record the Xcode, simulator runtime, Android SDK/NDK, JDK, Gradle and UniFFI versions that actually build together.
3. Run the existing web baseline. Record pre-existing failures before making changes. These commands assume the workflow prerequisites are installed.

~~~sh
cargo test --locked --workspace --all-features
cargo run --locked -p trash-data -- validate
npm ci
npm run build:cloudflare
node --test tests/*.test.mjs
npm run test:cloudflare
~~~

4. Use existing fixtures and acceptance journeys to capture expected data outputs at fixed Asia/Taipei dates. Create a compact feature matrix covering the table below. Record baseline release asset sizes and search/nearby timings. Keep source data revision, hardware, build type, sample count, and cold/warm conditions with measurements. The checked-in data directory size is not the mobile download size.

## Implementation milestones

### M1. Ship one offline native sorting journey on both platforms

- Add the two buildable native projects and `trash-mobile` to the workspace. Use a local script or build task per platform to build the correct Rust target and regenerate bindings from the same crate revision. Include Apple arm64 device and Apple Silicon simulator and Android arm64 device and x86_64 emulator builds. Keep generated release outputs out of source control. Supply reproducible debug build and run commands, including the real Xcode scheme and Gradle tasks.
- Use the existing release builder initially. Copy the generated search index and the minimum matching guide/rule data into both apps. Port the necessary **item verdict** logic from `guide-rules.js` into Rust before displaying the answer. `trash-web/src/rules.rs` currently returns rule candidates. Some final decisions incorporate catalog overrides, condition or variant, and tag matches in JS. Use the web result as the test oracle.
- Implement language and municipality pickers, native search results, item details and attribution. Return a meaningful offline error for missing or incompatible data. Add host tests for the binding adapter and a test that calls it from each native language.
- **Exit:** build and launch both apps; offline search for 筍殼 yields food scraps in Taipei and general waste in New Taipei for the baseline edition. Verify a phonetic suggestion, English UI with Chinese input, and a conditional item. The browser and both apps agree on stable item IDs, disposal stream and evidence. Capture the commands and results.

### M2. Publish compatible data editions independent of store releases

- Factor a reusable data stage out of `scripts/bundle.py`. It already writes `data/search.json`, `data/guide.json`, snapshot files, redirects and provenance. `cloudflare/build-index.mjs` builds separate reminder buckets from that output. Drive the website, native edition and reminder lookup from the same validated release input. Keep existing URLs, web service-worker versioning, and weekly review PRs working.
- Add a versioned edition manifest with schema major/minor, edition ID, source revision, required reader capabilities, and each pack's relative immutable URL, byte length, SHA-256 and dependencies. Baseline pack includes offline sorting and rules. Group heavier stop, facility, geometry and optional media by the units emitted by the build. Measure actual pack sizes before committing to subdivision. Keep publisher rights/credits with their data. Live truck positions and online map tiles stay outside static packs.
- Publish immutable files first to a persistent store reachable from the published origin, then switch a small compatible-edition pointer. Start by evaluating a Cloudflare R2 binding behind the Worker for immutable history. Use local storage in integration tests. A deploy that replaces the entire current `dist/` needs a separate retention mechanism for older editions. Test pointer rollback and compatibility with the last shipped app version.
- Native clients ship a known-good baseline, fetch updates over HTTPS, check schema, length and digest, stage dependent files and atomically switch editions. Pin an edition for an in-flight query. Retain the active edition on interruption, disk exhaustion or schema mismatch. Make regional downloads and stale timestamps visible. Preserve selected municipality, item redirects and saved stop references when an edition changes. A missing stop remains identifiable and removable.
- **Exit:** both apps adopt a revised timetable without an app update; interrupted, corrupt and incompatible downloads leave a usable previous edition. An offline first launch supports bundled sorting; a previously downloaded region supports stop and schedule browsing without network. A release fixture verifies that mobile's edition and the hosted reminder index came from the same input.

### M3. Complete shared guidance, home, location and calendar behavior

- Finish municipal guidance, browse by tag/category, local catalog matches, unlisted items, condition-dependent handoffs, district/village exceptions, booking channels, next eligible day, sources and licensed photos. Port decision logic from `guide-rules.js`, `item-days.js`, and related modules using the same inputs on all clients. Build the native bulky-waste and sources screens.
- Port the pure parts of `collection-days.js`, `stop-schedules.js`, `home-nearby.js`, and location boundary lookup. Preserve holiday/date overrides, service windows, Taiwan midnight, saved-stop priority, radius expansion and location uncertainty. Test with the device clock set outside Taiwan. Drive the two-month agenda, saved stop list and home dashboard from these functions.
- Let users pick the municipality manually, enter coordinates, place a pin, or request foreground location. Preserve the distinction between the saved home and current position. Keep the home point and favorites per installation. Address search should disclose the external lookup and retain existing local stop search. Test denied location, no results and a saved stop absent in the latest pack.
- The hosted Worker imports `nearbyVisits` directly from the web JS and the self-hosted sender uses a bundled JS helper. Preserve the tested JS entry point while extracting Rust. Before retiring it, migrate both callers and compare weekly-reminder results over the same fixtures. Keeping the small tested adapter through rollout is acceptable.
- **Exit:** compare web and native outputs for a holiday suspension, overlapping pickup windows, saved and nearby stops, a district exception, an address-only record, and a booked bulky item. Both locales support the complete journeys.

### M4. Build native maps, directories and stop navigation

- Implement native maps and an accessible list for routes/stops, timed drop-offs, public bins and clothing bins. Support map clusters, date/stream/district/route filters, selection, directions handoff, source timestamps and publisher links. Address-only entries appear in lists. For large areas, index loaded rows and query the visible bounds; measure pan, zoom and selection on representative devices. Check tile terms, attribution, availability and operational cost before choosing the Android provider. Keep offline schedules usable when map tiles fail.
- Use a list/detail layout for wide iPad and Android windows and stacked navigation for narrow ones. Preserve the selected stop across resize, rotation, Android Back, and process recreation. Implement Dynamic Type/font scaling, VoiceOver/TalkBack labels, keyboard focus, and touch targets. Render en and zh-Hant-TW, preserving the original language of publisher fields.
- Define a typed public destination for a selected item, route, stop or timed facility. Retain existing web hash links and their area/date/stream/language context. Provide HTTPS paths with a working web fallback for new shared links and implement iOS Universal Links and Android App Links on the deployed host. Resolve unknown, redirected and retired IDs. Notification taps can invoke the same internal destination directly. Private reminder tokens never belong in public links.
- **Exit:** opening the same stop from search, shared link, saved list or map selects the same record. Test cold/warm links, missing region packs, tablet split view, Android phones, large text, coordinate-less listings and a map outage.

### M5. Implement live fleet and foreground tracker parity

- Audit each feed against the reviewed policy in `data/sources.toml` and `docs/municipal-feed-access.md`. New Taipei and Chiayi City use restricted Worker relays; Tainan, Taichung and Kaohsiung use direct publisher reads on the documented web deployment. Validate native use per source, including approval scope, response format and upstream load. Native access needs its own documented decision where the approved origin matters. Use an official link plus schedule if the source is unavailable for a platform.
- Preserve reviewed route allowlists and shared relay caches. Port the source-specific matching rules and freshness checks from `*-live.js`, `gps.js`, `stop-preview.js` and the route directory. Keep scheduled, city-estimated, freshly observed, stale, and unverified states distinct. Stop polling when the map is hidden, the app backgrounds or connectivity drops. Preserve the foreground tracker reminder as a separate feature from scheduled background pickup notifications.
- **Exit:** replay fixtures for each supported feed including ambiguous matches, stale rows, timeout, quota response and empty service. Demonstrate that leaving the map stops requests. Record actual device results by source and which fallback ships. An official fallback is appropriate when upstream access is unavailable; distinguish it from an unimplemented native feature.

### M6. Extend scheduled reminders to native delivery

- Keep the existing Web Push API, VAPID keys, private cancellation tokens, Durable Object bindings, stored jobs and alarm semantics compatible. Add a versioned native API with an installation registration, authenticated provider-token refresh and idempotent create/update/cancel operations. Keep an opaque installation credential in protected storage. Scope writes to the owning installation and use a stable client request ID across retries. Keep provider tokens and private credentials out of logs and public links.
- Keep one scheduling authority per deployment. In the hosted service, extend `cloudflare/worker.mjs` and `cloudflare/reminders.mjs` with typed Web Push/APNs/FCM destinations. Let native reminders reference an installation so rotating its provider token updates active deliveries. Store area, target kind, stop ID, service date/time and display language for native one-time and weekly jobs. Derive tap navigation from those fields; today's one-time web payload alone cannot identify a stop. Decode legacy jobs after deployment and after rollback.
- Preserve weekly schedule validation at save and dispatch, lead-time limits, skipped weeks, expiry, cancellation, serialization and bounded retries. Test changes between a mobile cached edition and the server's active timetable. Return an actionable conflict when a selected pickup has changed. Use stable occurrence identifiers to handle duplicate sends or taps. Account for token refresh racing an invalid-token response so an old response cannot disable a newly registered token.
- Verify an actual APNs sandbox send and FCM HTTP v1 send from the proposed server runtime early, including provider authentication and timeout handling. If a transport requires a separate sender, isolate it behind the scheduler's dispatch interface and exercise its retry semantics. Configure Apple sandbox/production and Android test/production projects separately. The mobile UI covers denied permission, settings, one-time/weekly creation, lead time, edit, list, cancellation and tap routing.
- Define server capability discovery. Hosted Cloudflare is the initial production target. For the self-hosted Rust server retain Web Push, advertise supported transports, and add optional APNs/FCM configuration and dispatch through its SQLite queue. Reuse the same request and scheduling fixtures for the Rust and Worker implementations. A self-host without provider credentials should report that capability as unavailable; static-only mode retains offline/local features. Mobile clients load geographic records from the published packs. Axum’s optional geographic query endpoints are available only on deployments that run the Rust server.
- **Exit:** on physical iPhone or iPad and Android, save a stop, create a reminder, background/close the UI, receive and tap it, and land on the correct stop. Test cancellation, an invalidated token, rotation, a suspended weekly visit followed by a valid week, missed delivery after expiry, cold launch, old Web Push jobs and both server deployment profiles. Separate provider acceptance from device-observed delivery.

### M7. Release, operate and roll back

- Use PR checks for shared Rust, WASM and data fixtures. Build and smoke-test SwiftUI and Compose locally on simulators and emulators. Keep the existing Rust, importer, browser, weekly data audits and Wrangler/Worker checks. Exercise previous data/app versions in compatibility tests. Keep signing credentials out of PR jobs.
- Use independent local mobile release commands for signed archives and Android App Bundles, TestFlight and a Play internal track. Produce reproducible release instructions, bundle/package IDs, build numbers, entitlements, associated-domain files, Android signing fingerprints, provider config and per-environment secret names. Include store metadata, accessibility checks, municipal and map credits, and privacy disclosures reflecting actual location searches and push handling. Confirm ownership and distribution rights for bundled code, media and data. The current README calls the original project license undecided.
- Record actual release-build numbers for bundled size, per-region download size, first offline launch, search latency, memory during regional indexing, and map response in a dense municipality. Establish thresholds from the M1/M4 baseline on named hardware. Device-only results, provider access, signing accounts and publisher permissions require evidence from the relevant environment. Mark any unavailable check explicitly.
- Release in this order: backward-compatible backend and edition service, internal native builds, physical-device acceptance, then store release under the operator's accounts. Keep the previous compatible data edition available, test reverting its pointer, and independently disable a broken feed or delivery transport without disturbing legacy reminders. Installed app binaries can outlive server releases; validate the oldest supported native build against the new production contracts.
- **Exit:** a fresh checkout can build all three clients; existing web users retain saved state and enabled reminders; each native beta passes the matrix below; and the operator can reproduce the release, roll back a data edition and identify a failed provider without exposing user locations or tokens.

## Acceptance matrix

Run paired tests in Traditional Chinese and English where text affects search, guidance or navigation. Compare semantic outputs at fixed data editions and times. Record intentionally platform-specific UI differences separately.

| Journey | Reference in the current repo | Pass condition |
| --- | --- | --- |
| Search → municipal guidance → pickup or booking | `crates/trash-core/tests/search.rs`, `tests/municipal-verdicts.test.mjs`, `tests/item-variants-acceptance.mjs`, `tests/catalog-handoffs-acceptance.mjs` | Same ranked IDs, evidence, condition, handoff and confirmed next date. Include phonetic and 注音 suggestions and Taiwanese/Hakka aliases from existing fixtures. |
| Home → agenda → saved stop | `tests/home-nearby.test.mjs`, `tests/schedule-days.test.mjs`, `tests/home-saved-stops-acceptance.mjs` | Same Taiwan-date visits and ordering across all clients. Relaunch restores local state. |
| Location, facilities, bulky pickup and sources | `tests/location-boundaries.test.mjs`, `tests/places-acceptance.mjs`, `tests/clothing-bins-acceptance.mjs`, `tests/bulky-types-acceptance.mjs` | Correct municipality, district contacts and provenance; address-only results survive denied location and missing coordinates. |
| Truck map → route → selected stop | `tests/nationwide-preview.test.mjs`, `tests/gushan-live.test.mjs`, `tests/new-taipei-live.test.mjs`, city-specific suites | Same source-supported status; stale, missing and ambiguous observations leave the timetable visible. |
| Reminders → delivery → open details | `tests/weekly-push.test.mjs`, `tests/pickup-reminders-acceptance.mjs`, `cloudflare/reminders.test.mjs` | Verified real-device delivery and correct destination, plus fixture coverage for cancellation, skipped weeks, retry expiry and legacy Web Push. |
| Edition change and recovery | New manifest, client storage and publisher integration tests | Previous and current clients consume supported packs, interrupted downloads recover, old stable IDs resolve or show a usable retired state, and rollback restores service. |
| Accessibility, lifecycle and offline | Existing browser journeys plus new native UI/device tests | Both locales, phone/tablet widths, screen readers, large text, cold/warm links, process recreation, unavailable map tiles and offline region browsing work on target devices. |

## Sequencing and handoff evidence

Start M1 and an early sandbox push feasibility check first. M2 supplies stable data contracts for nationwide rollout. M3 and M4 can progress by feature against the same fixtures. M5 needs stable stop identities and M4 navigation. M6 backend work can proceed alongside them once job identity and destination formats are agreed. M7 local testing starts with the first native build and its release gates close after M2–M6. Keep PRs small enough to land one tested workflow at a time.

For each milestone report the commit or diff, supported targets, exact build/test commands, fixture edition, device or emulator, pass/fail results and known gaps. Distinguish buildable, simulator-tested, real-device-tested and store-ready. If signing or hardware is unavailable, finish independent coding and fixture work and identify the precise external check remaining.

## Technical references

- [UniFFI user guide and binding generation](https://mozilla.github.io/uniffi-rs/latest/)
- [SwiftUI](https://developer.apple.com/documentation/swiftui) and [registering an app with APNs](https://developer.apple.com/documentation/usernotifications/registering-your-app-with-apns)
- [Adaptive Compose list-detail layouts](https://developer.android.com/develop/ui/compose/layouts/adaptive/list-detail) and [FCM HTTP v1 delivery](https://firebase.google.com/docs/cloud-messaging/send/v1-api)
