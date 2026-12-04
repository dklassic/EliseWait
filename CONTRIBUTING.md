# Contributing to Elise, Wait!

## Improve a search result

On GitHub, open the item under `data/items/` and use the pencil to propose an edit. In a build linked to its GitHub repository, **改善這筆資料 / Edit this item** opens the same file from the item detail. Keep the filename and `id` stable when changing wording. For a new item, copy an existing TOML file and use a new lowercase, hyphenated English ID. [Editable PET bottle example](data/items/pet-bottle.toml)

| Field | What belongs here |
| --- | --- |
| `tags` | Stable material, form or use tags written at the top of the item file. Choose the relevant IDs from the bilingual vocabulary. |
| `[names]` | The displayed name in Taiwan Traditional Chinese (`zh-Hant-TW`) and English (`en`). Keep material or part in the name when it changes the answer. |
| `[aliases]` | Other correct names, common plurals and mixed-script forms. The same alias can identify several items. Residents can choose among them. |
| `[common_typos]` | Attested misspellings per language. These appear as labeled suggestions. Keep both language arrays, including empty ones. |
| `[zhuyin]` | Optional reviewed pronunciations for a Chinese name or alias. Give one space-separated syllable per character, including tones. A pronunciation for `行動電話` can specify the intended reading of `行`. |
| `[taiwanese]` / `[hakka]` | Optional dictionary headwords and their reviewed romanizations. For instance, `"菝仔" = ["pua̍t-á", "pa̍t-á"]` belongs under `[taiwanese]` on the guava item. Place accepted spellings such as 拔辣 in the Chinese alias list. [Sources and matching](docs/item-search.md#taiwanese-and-hakka-lookup) |

For example, `寶特瓶` and `PET bottle` are the two displayed names, `PET瓶` is an alias, and `保特瓶` is a recorded typo. The tests hold out `保特平`, `寶特貧` and `臉棚` to exercise the phonetic engine. Supply another real query and the expected item in your pull request. Include a separate example if a similar query should lead to a different item, such as `PET瓶蓋`.

## Add or change local instructions

Start with the item’s intrinsic tags and the selected municipality’s published material rules. A directory entry that gives the same answer can supply the original wording, preparation notes and photos. Record an item-specific exception when the authority explicitly gives a different classification, receiving service or handoff for that item. Keep the cited scope and effective dates with it. When a tag gives no answer, a published instruction can supply local guidance. Without either, the item card points residents to the local authority. [Taipei rules](data/rules/taipei.toml) · [New Taipei rules](data/rules/new-taipei.toml)

Use optional `condition` and bilingual `condition_names` for choices such as clean or soiled plastic. Optional `district` and `village` IDs narrow a row geographically. A village requires its parent district. Set `covers_subareas = true` at file or row level when the publisher extends its guidance to subdivisions. Row-level coverage overrides the file setting. The resolver keeps alternative answers when more location or condition detail is needed.

Use Taiwan local dates (`YYYY-MM-DD`) for `reviewed`, `effective_from` and `effective_to`. Effective dates are inclusive. Explicit collection `days` use 1 for Monday through 7 for Sunday. Leave them unspecified for route-dependent service, booking, or drop-off. Use `action_kind = "dropoff"` for a designated return channel such as manufacturer take-back. Use `data/calendars/` for ordinary schedules and dated changes. Add a bilingual `[[district]]` when local service differs. A named route or stop sample uses `route_dependent = true` and a scope naming that service. Use `partial_week = true` when other weekdays are unverified. Use `[[district.exception]]` for a temporary replacement or suspension and `[[district.event]]` for an additional event alongside regular service. Include the source URL and effective dates for a limited trial. [Calendar examples and official evidence](docs/collection-calendar-survey.md)

Use `data/stop-corrections/` when a newer municipal timetable updates a weekly dataset. Record the original weekdays, address and time, the revised weekdays, publication date and supporting page. The importer checks these against each new release before applying them. Change capability flags in `data/areas.toml` when the area has verified data for the feature.

Describe the change's source, geographic scope and effective date in the pull request. Review both translations and the next action from the resident’s point of view. Language, phonetic and local disposal changes benefit from review by speakers and people familiar with the locality.

For bulky waste pickup, edit the city's or county's file in [data/bulky](data/bulky). Record the review date, official sources and bilingual preparation and pickup instructions. In each `[[channel]]`, use `online` for a service that accepts requests, `phone` for a callable number, `in_person` for an office visit, and `directory` for a reference or contact list. Explain whether a phone line books pickups or gives advice. Set `district` and `district_en` on township-specific contacts, or `exclude_districts` on a service with published exceptions. The app reads these entries locally. A municipal booking link opens only when a resident chooses it. Use shared item types to connect a dictionary entry to the bulky guide and add a local `[[item_rule]]` when the procedure differs by item or township. [Item types](data/bulky-types.toml) · [Examples and official sources](docs/bulky-waste.md)

For guided item lookups and unlisted searches, edit [the municipality’s sorting guide](data/sorting-guides). A `[[choice]]` has a stable `id` and bilingual `label`. Set `parent` to nest a material, condition or locality under another choice. A final choice needs bilingual `guidance` and a `source_url` listed in the source records. Keep the instruction short and name any township restriction. Add `action = "bulky"` or `"trucks"` when that service is the next step. If a booking instruction applies to one township, set `action_district` to the district name from its bulky service contacts. Update the guide’s `reviewed` date when verifying its rules. Keep `verdicts_from` as the start of documented item coverage. Use a dated item rule for a documented change. If a municipality defines its own complete set of condition choices for an item, include its ID in the guide’s `complete_conditions` list.

Every guide choice has `tags` describing its topic. Residents can follow these tags to other items and guide sections in the same jurisdiction. A final choice with a sourced verdict uses `stream`. Add `match_tags` when the publication covers a class of items. For example, a rule with `match_tags = ["soft-fruit", "raw-leaves"]` applies to an item carrying either tag. Adding a fruit to the dictionary then connects it to each jurisdiction’s published rule for soft fruit. Keep tags intrinsic to the object. Record cleanliness, township and effective dates on the rule when they change the answer. [Bilingual tag vocabulary](data/item-tags.toml) · [Guava entry](data/items/guava.toml)

Use `listed_items` for the items explicitly named by the publication. Use `items` for a narrower inference where the evidence supports only specific items. Each such item must share a characteristic with the choice’s `tags` or `match_tags`. Within a locality and condition, a named item takes priority over a narrow inference, which takes priority over a class-wide match. Standalone item rules in `data/rules/` also carry the relevant subset of the item’s tags. Local sources take priority over national guidance. The original bilingual instructions and citations belong on the rule. Use `action_kind = "consult"` when the handoff needs confirmation and a `check` verdict when the collection stream itself depends on local confirmation. [Municipal sorting guides](data/sorting-guides) · [National material guidance](data/national-sorting.toml)


Municipal directory inputs live in `data/municipal-items/`. The weekly importer uses the public result pages for Taipei, Taoyuan, Taichung and Changhua and the structured material guides for Yilan, Kaohsiung, Pingtung and Kinmen. It proposes changed rows, compares supporting publication editions and preserves the last complete source on retrieval failure. Preserve the source’s category, actual handoff and township or component qualifications when reviewing a change. Check image bytes for every listed photo and test supported inline hosts from the deployed app origin. [Sources and image policies](docs/municipal-item-directories.md) · [Weekly importer](scripts/weekly_municipal_items.py)

## Review a New Taipei city item

The weekly job checks New Taipei’s full catalog and original photos. Review the source-name mapping, English labels, aliases, guidance and reminders under `data/new-taipei-items/`. Every municipality contributes physical objects to the shared nationwide list. Keep the same ID for an existing object. Historical prefixes such as `ntpc-` identify the original entry and remain valid in any city. A merged ID redirects to its canonical item. Review equivalent objects in `data/shared-item-review.toml`, intrinsic characteristics in `data/shared-item-tags.toml`, and physical examples under local guide headings in `data/shared-guide-members.toml`. Use `list_names` for a singular display name when a publisher lists synonyms. When a row names different objects, record their individual IDs in `data/shared-item-splits.json`. Add a source digest only when the row’s instructions apply to those members. Retain qualifications about condition, material, components and size on the published instruction. [Catalog integration](docs/new-taipei-recycling-catalog-plan.md)

After checking the city text and source links, set the mapping’s `reviewed` date and run `python3 scripts/new_taipei_catalog.py 'LED檯燈'` with the exact reviewed label. Put that result under the matching label in `review-digests.json`. The build withholds the old pickup action if the publisher changes its instructions before review. For photos, keep original links in publisher order. Add an attributed same-origin thumbnail to the publication manifest only after checking the image and its reuse notice. [Editorial mappings](data/new-taipei-items) · [Thumbnail publication manifest](data/new-taipei-recycling-thumbnails.json)

Run `python3 scripts/weekly_update.py shared-items` after changing shared identities or source mappings. Inspect `target/weekly-details/shared-items.json` for additions, redirects, withdrawals and reading coverage, and `shared-rules.json` for each municipality’s comparison with its tag rules. Commit the generated `data/shared-item-identities.json` alongside the changes. The weekly proposal runs the same reconciliation.

### Review a municipal rule for a narrower item

Keep the item’s stable ID and record its known physical characteristics under `[facts]` in `data/rule-scopes/`. A municipal `[[scope]]` identifies the original entry and edition, and requires every fact in its `requires` list. Record an exclusion when the source distinguishes a component, material or condition. A changed source edition needs a new review. When a source gives different directions for different conditions, cite the applicable clause in `[scope.determination]` and retain the original directions, locality and handoff. [Handcart example](data/rule-scopes/handcart.toml)

Run `python3 scripts/audit_rule_scopes.py target/rule-scopes.json` to discover candidates. Review the source, applicable dates, physical qualifiers and the proposed handoff for each city. Record the decision, reason and reviewed fingerprints in `data/rule-scope-reviews.json`, then run the audit with `--check`. An `insufficient` decision records which fact the publication leaves open. After building the site, run `node scripts/audit-resolved-items.mjs dist YYYY-MM-DD target/resolved-items.json` to compare item cards across all jurisdictions at a fixed date. Repeat with the same sources and date after every change, including changes made during review.

## Run the release checks

The repository pins Rust and its WebAssembly target in `rust-toolchain.toml`. With Rustup available, run the following from the repository root. The validator uses the committed municipal snapshots.

```sh
cargo run --locked -p trash-data -- validate
cargo test --locked --workspace
cargo test --locked -p trash-core --test search -- --nocapture
```

The third command reports top-three recall with the phonetic matcher enabled and disabled. For the browser run, install Node 24, Chrome or Chromium, Python 3.11 or newer, and the matching Wasm tools.

```sh
cargo install --locked wasm-bindgen-cli --version "$(python3 scripts/wasm-bindgen-version.py)"
CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUNNER=wasm-bindgen-test-runner cargo test --locked -p trash-core --target wasm32-unknown-unknown --tests
./scripts/build-web.sh
node --test tests/*.test.mjs
```

Use `CHROME_BIN` for a Chrome executable outside the usual macOS or Linux location. The browser audit starts a temporary local server, loads the release index in both interface languages, checks unfinished and committed IME input, and compares city guidance after the resident selects an item. To explore your edit, serve `dist/` with `python3 -m http.server --directory dist 8000` and open localhost on port 8000.

For a dictionary contribution, include the affected queries, what the current app finds, and the expected result. To compare branches, run the same queries in both local builds and include the observed change in the pull request. Mention another item sharing the same alias so reviewers can verify the chooser.

## Review sources and versions

Edit the authored TOML and keep `schema_version = 1` for compatible changes. The build generates the search index and offline manifest from these files. A change to the wire format needs coordinated updates to the Rust reader and serializer, CLI, browser, fixtures and version checks. The build’s content digest versions the offline assets.

Pronunciation patterns are editable in `data/search/zhuyin.toml`. Each initial or final pair applies in both directions. Cover committed Han, directly typed Zhuyin, competing exact matches and an unrelated query in tests when proposing a change. To replace the pinned CNS character table, record the publisher's version and checksums and regenerate it with the offline converter. [Pronunciation provenance and reproduction](data/search/CNS.md)

Record each official evidence URL once in [data/source-records.toml](data/source-records.toml). The release build checks that the sources used by sorting rules, bulky services, schedules and local directories have records. Use Taiwan civil dates for the following fields.

| Field | What to record |
| --- | --- |
| `publisher_published` / `publisher_updated` | Use the article’s stated publication and revision dates, when available. If the publication gives only the year and month, use `publisher_publication_month = "YYYY-MM"`. Omit a date if only a site footer or a retrieval date is available. For a dated file or dataset catalogue, set `date_basis` to `resource` or `catalog` respectively. |
| `app_updated` | The day the guide adopted the source or last changed its use of the information. Bump it when correcting guidance derived from this source. |
| `app_checked` | The day someone last reviewed the source for this guide. An unchanged review advances this date alone. |

For an approved snapshot, the build also reads the last import and the most recent successful check from `data/snapshots/`. The source screen identifies the imported file. Editorial pages stay on manual review unless their registry policy permits automated retrieval.

For a municipal feed contribution, update `data/sources.toml` with the publisher, exact resource, evidence for machine access, reuse terms, attribution and allowed hosts. Review the proposed adapter and a representative fixture. The full weekly job uses these approved municipal resources and the published releases named in the weekly service and reference importers. It proposes validated data and retains per-source diagnostics. Run `scripts/weekly_update.py` with the dependencies in `scripts/weekly-requirements.txt` to exercise the same workflow locally. Pull-request checks use local data. Source policy or endpoint changes need maintainer review before they enter the default branch. [Source registry](data/sources.toml) · [Weekly refresh workflow](.github/workflows/weekly.yml)


For a new edition of the Ministry route directory, save every public index page from the same edition as `1.html`, `2.html` and so on. Run `python3 scripts/import-collection-route-directory.py <saved-pages>`. The offline import checks pagination, edition dates and distinct official timetable links and records each original page's digest. The build publishes a directory per jurisdiction and matches local previews by their cited Ministry timetable URL. [Official index](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=ROUTE) · [Source declaration](https://www.moenv.gov.tw/announcement/publicdeclare/913.html)

To update the Ministry’s material weekdays, save each reviewed public route timetable (LINEINFO) with its original observation date. Create a JSON array with one object per page, for example `{"file":"J30220008.html","checked":"2026-12-03"}`. Run `python3 scripts/ministry_route_weekdays.py manifest.json --output data/collection-route-weekdays` using the complete set of source pages for that release. Each area file retains the source page numbers, original review day and SHA-256 digests. A partial route supplies only its reviewed rows. A later route edition replaces earlier pages. Collection dates come from separate general-waste, food-scrap and recycling columns. The table supplies one printed time for matching the diagram. A stop-specific timetable or local correction takes precedence. [Public Ministry timetable](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=ROUTE) · [Ministry’s reuse declaration](https://www.moenv.gov.tw/announcement/publicdeclare/913.html)

For Ministry route diagrams, save each public LINEPIC document as `<dbid>.html`. Run `python3 scripts/import-route-diagrams.py <folder> --receipts <receipts.jsonl>` to check the route identity, stop order and source digest and produce one snapshot per area. Each receipt identifies the official route ID, the time of retrieval with its timezone, and the SHA-256 of the saved response. Use `--area <area-id>` to stage a single area and `--report <path>` to see which route IDs still need a diagram. Validate the resulting edition with `npm run build:cloudflare`. The resident directory loads the selected municipality and caches it for offline use. [Ministry route directory](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=ROUTE)

### Staging public Ministry route pages

The opt-in capture tool pins the route directory edition and its SHA-256 to an archive. Seed a timetable archive using the original dated input manifest, or seed a diagram archive with a published receipt log and its sibling `html/` folder. Archives for the two publications are separate. Both use the same origin gate when fetching.

```sh
python3 scripts/capture_ministry_routes.py seed <timetable-archive> --seed-manifest <reviewed-pages.json>
python3 scripts/capture_ministry_routes.py plan <timetable-archive> --phase districts
python3 scripts/capture_ministry_routes.py fetch <timetable-archive> --phase districts --limit 25 --gate <shared-gate.json>
python3 scripts/ministry_route_weekdays.py <timetable-archive>/manifest.json --output data/collection-route-weekdays
```

`--phase districts` prioritizes one route per currently uncovered municipality/district pair. Use `--phase all` for the remaining routes. Each fetch has a request cap. Repeat the command to resume accepted pages. `--priority-id` moves a specific reviewed route to the front. `--priority-failures <other-source-receipts.jsonl>` prioritizes directory routes with recorded HTTP failures in the companion publication. To capture diagrams, add `--kind diagram` to the commands for that archive. The output for the diagram importer is `html/<dbid>.html` and `receipts.jsonl`. The publisher response log and per-page digests retain the original observation dates. The importer manifest or diagram receipts are checkpointed every 25 requests that end in a saved page and at the end of each batch.

All simultaneous Ministry capture processes must share one gate path. The tool makes one public GET at a time and spaces request starts by at least 1.8 seconds. Wait for any independent collector that does not use this gate. Only visible same-route pager links supply additional timetable URLs. Redirects and unavailable routes go to `review.json`. An origin backoff survives a restart. The default pauses the batch on a publisher backoff. `--wait-retry` allows a bounded fetch to wait and retry HTTP 429 and 503. [Public Ministry directory](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=ROUTE)

For a repeated stop number, the weekday importer keeps the route in the capture review log. After staging the route diagrams, run `python3 scripts/ministry_repeated_weekdays.py --capture <timetable-archive>` to check these exceptions. To review a separately saved page, use `--page <route-dbid> <original-Taiwan-date> <saved-HTML>`. Certification requires one complete timetable and an independently checked diagram observed on the same or adjacent dates. Every stop number, complete address and printed clock must match exactly one official stop-card ID in both publications. The build uses the original timetable date and rechecks the diagram digest and card identities. Local timetable corrections retain precedence. [Public Yanchao timetable](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6971473739) · [Yanchao route diagram](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEPIC&dbid=6971473739)

For a manually reviewed clothing-bin directory, maintain its `data/snapshots/<area>-clothing-bins.json` file and its `weekly = "manual"` entry in `data/sources.toml`. Preserve stable site IDs and bilingual coverage and access notes. Cite the individual registers and their editions, compare changes in street placements and access, and retain credible addresses with paired null coordinates when a point is uncertain. Update the source dates, then run `cargo run -p trash-data -- build-catalog` and `cargo run -p trash-data -- validate`. The weekly job preserves these inventories and makes no requests to their editorial sources. [Municipal survey](docs/clothing-bin-survey.md)
