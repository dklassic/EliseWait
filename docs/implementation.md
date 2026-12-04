# Rust implementation and GitHub workflow

Start with the bilingual dictionary and search engine. A contributor should be able to improve a search result in a browser by editing one text file. A second contributor should be able to tell exactly why the weekly importer may fetch a particular resource, at which URL, and under which reuse terms. The [first dictionary entry](../data/items/pet-bottle.toml) and [pilot source registry](../data/sources.toml) establish those two formats.

## Production deployment

Use GitHub Actions to build the Rust/WebAssembly release and GitHub Pages to serve the tested `dist/` artifact over HTTPS. Publish from the default branch after the release checks pass. The browser runs item search and municipal sorting locally, reads versioned JSON snapshots, and uses the service worker for offline access. The current build occupies about 18 MB. [Release build](../scripts/build-web.sh) · [Pages deployment documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site)

Keep the weekly municipal refresh in its existing pull-request workflow. Merging a reviewed update should trigger the same build and publication path as a code change. The initial production stack needs only static hosting. Revisit the optional Rust API and PostGIS when a client needs server-side geographic queries. [Weekly refresh](../.github/workflows/weekly.yml) · [API capabilities](../crates/trash-api/README.md)

Verify each municipal live GPS feed from the exact production origin before enabling it there. Until verification succeeds, serve the bundled schedules and the official tracker link. Pages availability depends on repository visibility and the GitHub plan. [Municipal feed access](municipal-feed-access.md) · [Pages availability and limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)

## Rust workspace

| Proposed Cargo package | Responsibility | First deliverable |
| --- | --- | --- |
| `trash-core` | Serde types for items, local rules, sources and feed records. Validate data, compile the search index, rank queries, and resolve an item against area, date and condition. Keep I/O outside this crate. | The same fixtures return the same ordered item IDs natively and in WebAssembly. |
| `trash-web` | Mobile-first Leptos frontend compiled to WebAssembly. Load a versioned index, search on-device, and render the selected locality’s bilingual instructions. In a visible truck view, fetch GPS directly from a browser-readable municipal endpoint and join observations to routes locally. | Both interface languages support typed names, Zhuyin and spelling suggestions offline after the initial download. |
| `trash-data` | Native CLI. `validate` checks local files, `build-index` produces deterministic artifacts, and `refresh --weekly` imports only eligible data from the registry. | The first two commands work from local fixtures. A weekly refresh can be replayed without duplicating records. |
| `trash-api` | Axum service for nearby stops and facilities, local calendars, and published schedules. Use PostgreSQL/PostGIS for geographic lookups. | A failed or stale GPS feed still leaves the published schedule accessible. |

Use a single Cargo workspace and commit its lockfile. Run `cargo test --workspace --locked` in GitHub Actions. Add a browser-target build and exercise the search fixtures in the compiled client. A GitHub release can carry the versioned web bundle and index. Deploy the API for geographic and calendar queries. The direct feeds run in the browser. A separate Worker connector serves the New Taipei trial. [Cargo workspaces](https://doc.rust-lang.org/cargo/reference/workspaces.html) · [Leptos](https://book.leptos.dev/) · [Axum](https://docs.rs/axum/latest/axum/)

## Browser GPS polling

The selected-stop preview covers published visits in all 22 cities and counties. The rollout plan lists schedule scope and each operator’s next live-data dependency. Local maintainers can evaluate an app estimate against independent observations before publishing a route model. [Nationwide rollout and current coverage](truck-arrival-plan.md) · [Model evaluation](arrival-evaluation.md)

For an editorial timetable update, save the verified Ministry route information page for each registered route in a local directory as `ROUTE_ID.html`. Register only the reviewed pages and their jurisdiction in `data/sources.toml` and `data/areas.toml`. Import the local files and verify the rebuilt catalog before release. Partial pages keep the original stop sequence and a partial-route marker. [Source registry](../data/sources.toml) · [Offline importer](../scripts/import-reviewed-routes.py)

```sh
python3 scripts/import-reviewed-routes.py ./reviewed-pages --source taoyuan-reviewed-stop-schedule --reviewed-at 2026-12-04T13:30:00+08:00
cargo run --locked -p trash-data -- catalog
cargo run --locked -p trash-data -- validate
```

The visible truck map and list share one poller per selected feed in the resident’s browser. The Rust/WebAssembly client uses a credentialless HTTPS GET directly to the publisher. It reads the response, joins vehicles to routes, and keeps the latest observations in memory. Filtering by proximity happens on the device. [Browser Fetch from Rust](https://wasm-bindgen.github.io/wasm-bindgen/examples/fetch.html)

Read eligibility from `source.browser_live` in the [registry](../data/sources.toml). Enable polling only for a source with documented machine access, a `verified` browser status, an origin matching the deployed app, and a minimum interval. To mark a source verified, record the tested origin in `verified_origin` after the app can read and parse a full response there. A missing entry, `blocked_origin`, or `test_origin_only` uses the schedule and official tracker link. Weekly health checks and runtime eligibility are independent. [Cross-origin Fetch rules](https://fetch.spec.whatwg.org/#http-cors-protocol)

| Feed | Chrome check on 3 December 2026, from a local web page | Planned behavior |
| --- | --- | --- |
| New Taipei | A direct request to the published CSV failed. A request with the test origin received an HTML rejection without a CORS grant. | Show scheduled stops and link to the city’s live map. [GPS catalog](https://data.gov.tw/dataset/122972) · [Official live map](https://crd-rubbish.epd.ntpc.gov.tw/dispPageBox/Ntpcepd/NtpMP.aspx?ddsPageID=MAP) |
| Taichung and Kaohsiung | Chrome read both JSON feeds, including vehicle coordinates and observation times. | Start the browser integration with Taichung’s published ten-minute cadence. Recheck access from the deployed origin before enabling it. [Taichung feed](https://data.gov.tw/dataset/83558) · [Kaohsiung feed](https://data.gov.tw/dataset/138256) |

Poll only while the selected truck view is open, visible, and online. Share each request between the map and list, allow one in-flight request per feed, and respect the minimum interval on tab resume or view changes. Cancel pending work when the view closes or the city changes. Back off on failures and rate limits. If the feed becomes unreadable, show schedules and the official tracker. If it succeeds, validate the schema and determine freshness from each vehicle’s timestamp before drawing a current marker or triggering a foreground arrival alert.

For release, open the truck view on the deployment origin and verify in browser network logs that the GPS request goes directly to the configured municipal host. Navigate away, hide the tab, and return before the interval expires. Confirm that no additional polls occur until visible and due. Exercise blocked, stale, and valid-empty responses and verify that scheduled stops remain usable.

## How a dictionary change reaches residents

1. **Edit one item.** Store UTF-8 TOML in `data/items/<stable-id>.toml`. Require one English and one Taiwan Traditional Chinese ground-truth name. Keep legitimate aliases and common typos in separate arrays per language. Empty arrays are valid. Optional phrase readings resolve ambiguity in Chinese. Keep bilingual disposal instructions in `data/rules/<area-code>/`, keyed by item ID with local scope, dates and evidence. A spelling edit should never change a city rule. [Example record](../data/items/pet-bottle.toml)
2. **Preview the change in a pull request.** Link “改善這筆資料 / Edit this item” to the item’s GitHub edit page. Explain the four fields and the local validation command in `CONTRIBUTING.md`. Ask for example queries and expected items. Validate stable IDs, required names, duplicate forms within an entry, readings, rule references, and bilingual completeness. Show previous and proposed results for affected queries. A shared alias can legitimately yield multiple choices. Surface the collision for review.
3. **Publish reviewed data.** A merge to the default branch builds an index from the reviewed sources, with the commit and schema version in its manifest. The index is a generated release artifact. Weekly imports write to a separate snapshots area. Suggested changes to item names, typos, or local instructions arrive as reviewable diffs. Publish the original project data under an explicit contribution-friendly license when opening the repository, with separate notices for imported datasets.

## Zhuyin matching in Rust

Use whole Taiwanese Mandarin syllables. A Zhuyin IME can commit the wrong Han character even when the resident entered the intended sound. The dictionary records known mistakes such as `保特瓶`, but should also find `寶特瓶` from an unseen combination such as `保特平`. The two public CNS tables confirm that 寶 and 保 share ㄅㄠˇ and that 瓶 and 平 share ㄆㄧㄥˊ. 平 also has a second reading, so taking only the first pronunciation would be unreliable. [MOE reading for 寶特瓶](https://dict.revised.moe.edu.tw/dictView.jsp?ID=15926&la=0&powerMode=0)

- **Build the reading index.** Prefer a reviewed whole-term reading for an item or alias. For Han input, use longest known phrases and fall back to a character-to-readings table. The Ministry of Digital Affairs publishes CNS-to-Unicode mappings and a reading table, `CNS_phonetic.txt`, that can be joined by CNS character ID. Preserve multiple readings per character. At query time, compare those alternatives against indexed item readings one syllable position at a time, bounding candidate count for longer phrases. A reviewed reading for `行動電話` selects ㄒㄧㄥˊ for 行. Version the pronunciation tables and preserve their attribution with the offline index. [CNS data](https://data.gov.tw/dataset/5961) · [CNS terms](https://www.cns11643.gov.tw/pageView.jsp?ID=59&SN=&lang=en) · [MOE pronunciation](https://dict.concised.moe.edu.tw/dictView.jsp?ID=28216)
- **Accept committed Han and direct Zhuyin.** Wait for the IME to finish composing. Parse Bopomofo spans into initial, medial, final and tone before applying generic text normalization to surrounding Latin or Han text. This preserves the neutral-tone dot. Keep English aliases and qualifiers in mixed input such as `PET瓶蓋`. [Unicode Bopomofo](https://www.unicode.org/versions/Unicode16.0.0/core-spec/chapter-18/) · [Rust syllable representation](https://docs.rs/chewing/latest/chewing/zhuyin/struct.Syllable.html)
- **Order the results.** Exact ground-truth names and accepted aliases win. A recorded typo points to a labeled correction. Then consider literal word/prefix/substring matches that preserve meaningful parts, followed by phonetic and edit-distance suggestions. For phonetics, rank an exact syllable-and-tone sequence first, then omitted or changed tones, then one nearby initial or final across a multisyllable term. Keep written overlap as a tie-breaker. Require at least two syllables for a phonetic suggestion, show plausible candidates, and require selection before showing disposal instructions.
- **Match ㄣ and ㄥ in either direction.** Load symmetric pairs from the TOML rules when building the search index. For committed Han readings and directly typed Zhuyin, allow one final substitution while preserving the syllable’s initial and medial. Thus ㄆㄧㄣˊ can suggest ㄆㄧㄥˊ, and ㄆㄥˊ can suggest ㄆㄣˊ. Keep tone as a separate ranking signal and retain the original readings for exact matches. Test both directions of ㄆㄣˊ ↔ ㄆㄥˊ and ㄆㄧㄣˊ ↔ ㄆㄧㄥˊ. Removing the final pair should eliminate these matches from the phonetic results. [Editable Zhuyin rules](../data/search/zhuyin.toml)
- **Test what generalizes.** Exclude `保特平` from the dictionary and typo list and require the PET-bottle item within the first three suggestions. Also test `抱特瓶` (different tone), `紫箱` for `紙箱` (different initial), direct `ㄅㄠˇ ㄊㄜˋ ㄆㄧㄥˊ`, an English transposition, and an exact competing item. Run every case in both interface languages. Compare against the same search with phonetics disabled, reporting recall in the top three and false suggestions on unrelated queries. An uncertain match must never silently select a collection channel. [Existing bilingual acceptance cases](item-search.md#search-pilot-and-release-checks)

## Which sources the weekly job may fetch

The editable registry separates the **permission to make a request** from the **terms for publishing the result**. Each source names the publisher, dataset, exact resource URLs, adapter, access policy, reuse policy, and weekly mode. Each access policy records the publisher’s evidence, scope, permitted hosts, and review date. The catalog links each dataset to its published terms. If a dataset has narrower limits than its portal, give it its own access policy. Weekly is the project’s chosen frequency within the documented access method. [Pilot registry](../data/sources.toml)

| Registry decision | Planned weekly behavior |
| --- | --- |
| Documented machine access and applicable reuse terms with `snapshot` | Import the approved municipal source as one unit. This includes the structured collection timetables, Taipei place and recycling data, and dated Tainan clothing permits. [Registry](../data/sources.toml) |
| Local editorial review + `manual_snapshot` | Validate registered public Ministry route tables offline. Missing pages and gaps in published stop order are marked partial. [Offline importer](../scripts/import-reviewed-routes.py) |
| Documented machine access with `health_check` | Sample New Taipei, Taichung, Tainan, Kaohsiung and Chiayi City GPS. Report counts, fresh observations and the newest device time. For Kaohsiung arrival windows, report availability and format. The publisher supplies no prediction timestamp. [Live checks](../crates/trash-data/src/check-live-feed.mjs) |
| Permission unverified, denied, withdrawn or disabled | Skip the resource before making a request. Keep editorial citations available to readers and record the reason in the weekly report. |

Any contributor may propose a registry change. Require maintainer review of endpoint and permission changes on the GitHub default branch. Keep source adapters in Rust and their selectable IDs in the registry. Unknown policies, missing evidence, unsupported adapters, or out-of-scope redirects fail validation. A policy withdrawal disables future pulls across all affected records and triggers a review of the terms for already published material.

## Weekly refresh and publication

The schedule is Monday **17:17 Asia/Taipei** (`17 9 * * 1` UTC). Maintainers can also dispatch it from the default branch. The full local entry point and dependencies are in [the project guide](../README-full.md#maintain-the-data).

If Kaohsiung’s open-data host is unreachable, the weekly importer checks the 36 district timetable CSVs against their individual quality-checked copies on the national government platform. It records the transport, file hash and national check date. A changed district cannot be replaced by a copy predating its accepted timetable. The Kaohsiung clothing-file comparison uses the same checks. Tainan permits also have a current municipal CSV. GPS and arrival checks read the live publisher response. [Kaohsiung district catalogue example](https://data.gov.tw/dataset/107033) · [Kaohsiung clothing roster](https://data.gov.tw/dataset/86419) · [Tainan permits](https://data.gov.tw/dataset/7003)

1. Validate contributor PRs with read-only permissions, local fixtures, and no source fetches. Only the reviewed registry on the default branch drives the scheduled job. Limit write permissions to publishing the refresh PR.
2. For each eligible source, download the listed files once and respect documented request limits and retry hints. Use HTTP validators when supplied, otherwise compare content hashes. Record resource hashes, retrieved time, provider release or observation time when available, attributed source, license and adapter version.
3. Stage and validate the source as a unit. Check encoding, required fields, coordinates, stable IDs and abnormal row loss. If one Taipei bin file fails, retain the previous pair. Preserve the last good snapshot for a failed source, report the failure, and continue with independent sources. A valid empty live response has its own health state.
4. Build and validate the resident-facing data bundle. Package a Git patch for the generated data, including file removals and binary pronunciation tables. A partial source failure can still propose independently validated changes in a separate PR. The proposal commit keeps the exact revision used to fetch and validate sources. If the default branch advances, the read-only job can certify changes limited to its listed documentation, tests or coverage evidence by validating the combined bundle. The publishing job looks up the base again immediately before choosing the proposal branch. A certified base receives the usual full or partial proposal. An uncertified base or another intervening change produces a separate draft for that run and attempt. Its description records the original and current commits. Maintainers reconcile the patch with the latest base, repeat the affected publisher checks and validate the combined bundle before marking the draft ready. Every published proposal gets a project CI run. A failed original bundle validation, missing artifact or failed default-branch lookup stops publication. Merging the reviewed proposal triggers release CI.

The weekly report includes the following additional checks.

| Publisher data | Weekly action |
| --- | --- |
| Taipei and New Taipei bulky booking | Update booking fields from the cities’ structured releases. Compare district phone numbers with the national cleaning-team directory. |
| Ministry and municipal clothing rosters | Monitor documented downloads and reconcile permits. Preserve reviewed locations where the source cannot verify access or coordinates. |
| Penghu timetables | Compare the Magong, Xiyu and Baisha CSVs with local published schedules. Apply corroborated windows and list discrepancies for review. |
| Kaohsiung district timetables | Apply Taoyuan District office time changes that preserve the reviewed stop, weekday and collection method. Compare Maolin’s two seasonal windows and flag changes to the Ministry routes for review. |
| Collection notices and calendar exceptions | Monitor the Ministry holiday board and Taipei collection notices. Report upcoming vehicle-assignment expiries and areas with limited dated notices. |
| Government source records | Check catalogue revision dates, licence and distribution links. Editorial review dates advance when the underlying advice is checked. |
| Geographic data | Rebuild the 368-township map from the licensed NLSC archive and check existing map pins against it. Hsinchu City can use the national catalogue CSVs bound to its three official address URLs. The current township archive also has an identical NLSC e-store copy pinned to its edition and checksum. A future edition needs a verified new copy if the primary download is unavailable. Match Taichung, Hsinchu City and Chiayi City house-number releases to their timetables. [NLSC download catalogue](https://whgis-nlsc.moi.gov.tw/Opendata/Files.aspx) |
| Search readings | Rebuild the CNS character table and Taiwanese/Sixian pronunciation keys from the published mapping and dictionary files. Preserve authored whole-word readings. |

The JSON report records every check. The PR summary links the run artifact. See [the weekly entry point](../scripts/weekly_update.py), [source registry](../data/sources.toml) and [manually reviewed route importer](../scripts/import-reviewed-routes.py).

## Implementation order

1. **Dictionary and GitHub contribution flow.** Set up Cargo, the TOML parser, validation, PR checks and documentation. A first-time contributor can add a bilingual item through GitHub and see the exact queries affected.
2. **Bilingual search pilot.** Add reviewed terms for 50 items, the pinned pronunciation data, native/Wasm parity tests, and the search UI. Pass the held-out phonetic, ambiguity and local-rule tests before expanding the maps.
3. **Permission-aware ingestion.** Implement the registry, the first municipal adapters and the weekly workflow. Test an eligible source, a blocked source that makes zero requests, a partial failure, and an unchanged rerun. Confirm a scheduled default-branch run produces the expected diff or no-change report.
4. **Maps and browser GPS.** Connect reviewed schedules and bins, verify direct browser access from the deployment origin, implement foreground polling and stale states, then integrate reminders and expand jurisdictions as described in the [product roadmap](../README.md#build-sequence-and-release-checks).
