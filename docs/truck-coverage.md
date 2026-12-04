# Truck preview coverage report

Each release includes a public [coverage report](https://elise-wait.chosenconcept.workers.dev/data/truck-coverage.json) for all 22 cities and counties. It identifies the timetable publisher, environmental authority, resident lookup and known township map services. The report also lists the remaining inputs and review roles for each area. The Ministry directory identifies the public authority for each jurisdiction. Feed publication, rights to rehost data and the operator of a particular run are separate facts. [Official local authority directory](https://www.moenv.gov.tw/links/local-websites/1174.html)

## Read the counts

| Field | Meaning |
| --- | --- |
| `ministry_diagrams` | Lists checked route diagrams, routes and districts with searchable resident stops, and reasons a checked route has no listed stops. Each stop with an individual material timetable or separate route-table weekdays is counted in its respective field. `ministry_published_stop_cards` counts indexed diagram entries. `ministry_stop_card_previews` counts local timetable visits with one verified link to a Ministry stop card. These counts can overlap with the local schedule. |
| `ministry_material_timetables` | Per-area source inventory and the number of Ministry stop previews with verified material weekdays. The same fields under `totals.ministry_material_timetables` sum the 22 jurisdictions. See the definitions below. |
| `ministry_route_tables` | Fallback routes and stops supplied by a verified material timetable when a diagram is unavailable. The wider source inventory can also cover routes with a diagram. |
| `ministry_junction_candidates` | Ministry-only stops whose printed addresses name a street intersection or numbered lane entrance. A resident can look up that junction. A reference point and walking directions appear when the national survey service returns a unique location in the published municipality and district. |
| `schedule.visits`, `route_ids` | Counts a source timetable visit or pickup window once. Route IDs identify a published route or a run derived from the operator’s route fields. Taichung address/plate groups and Kaohsiung zones with no named trip contribute zero route IDs. Each `district_counts` entry uses the same units. A route may serve several districts. |
| `published_street_paths` | Number of published street geometry variants, count whose dates and weekdays intersect the reporting period, and each variant’s route, departure, material, dates, weekdays and source. These counts describe published paths independently of live GPS coverage. |
| `schedule.mapped_visits`, `house_number_visits` | Visits with a coordinate pair, including approximate municipal house-number pins. Multiple scheduled visits can share the same physical pin. |
| `fleet` | An evidenced municipal fleet source. Browser permission, a whole-fleet map in the app and delivery through a route-scoped relay have separate fields. A resident’s external tracker appears under the area’s official lookup, external services or resident vehicle map. External links count separately from embedded GPS. A named service’s geographic schedule and eligibility counts describe the app’s data in the listed districts. The municipality or data publisher can confirm who operates each run. |
| `capabilities`, `scopes` | Distinct timetable visit IDs passing the static requirements for each feature during the release date and the next six Taiwan civil dates. Each route/material entry shows the applicable weekdays. The GPS, ordered progress, city estimate and app estimate counts can overlap. The report deduplicates visits across weekdays and materials within each feature. |
| `reviewed_bindings` | Identifies configured route lists, trip assignments, fixed-stop reviews and estimator models, including their review dates or documented sample dates. These remain visible when a review expires or a new connector is still being tested. |
| `field_evidence` | Dated samples from municipal records, including GPS sightings, observed sequential fixes, returned forecast windows, stale-at-receipt readings and raw fleet downloads. An absent sample means the report has no such documented field example. Municipal GPS timestamps establish a position. Independent operator events or field observations establish arrival. |
| `interface_replays` | Browser scenarios checked for the listed routes or visits. Each entry identifies recorded or simulated inputs so deterministic UI tests remain distinguishable from field evidence. |
| `review` | The next evidence to check in the authority’s or service’s public releases, followed by the applicable missing inputs. The definitions and roles at the top of the report identify who reviews dispatch, matching and estimator performance. |

Eligibility is conditional. For example, Taichung must receive one fresh matching plate near the doorplate address in the scheduled district, village and time window. Reported GPS eligibility is the number of candidate windows. Individual observed matches appear in `field_evidence`. An area with a city estimate feed may have city windows for a small number of reviewed visits. Expired or schedule-mismatched app models contribute no forecast targets.

The report counts Ministry diagram stops and timetable-only stops separately. Each timetable-only preview carries the source date and page coverage. Material weekdays apply to the selected collection type. The printed route time identifies the scheduled stop and an operator needs to publish a separate observation or forecast for live arrival information.

## Material timetables

- **Ordinary route sources.** `ordinary_routes` counts validated route timetables containing named rows. `complete_ordinary_routes` have every numbered page and `partial_ordinary_routes` have some pages. `printed_ordinary_rows` counts named material rows in those saved pages before cross-checking them against resident stops. These rows may describe institutional service or disagree with the stop diagram. Redirects, blank publisher templates, pages held for identity conflicts and ordinary records superseded by a newer certificate add no ordinary table rows.
- **Repeated stop numbers.** `certified_repeated_routes` and `certified_repeated_cards` count the independently matched certificates in use for that release. Each certificate ties the complete material timetable to the current diagram and its individual card IDs. These counts describe source evidence and may overlap the resident counts.
- **Resident calendars.** `diagram_cards_with_route_weekdays` and `timetable_only_stops_with_weekdays` count displayed calendars sourced from a route timetable. `individual_cards_with_weekdays` counts calendars supplied by checked stop-specific details, which take precedence. `resident_stops_with_material_calendars` counts each route and stop-card pair once across these three fields. A published “no service” for a material is a verified answer. A preview that directs the resident to a revised local timetable contributes no Ministry calendar to this count. These figures measure published calendar coverage across the directory, independent of live GPS availability or a particular selected date. Older built sites without the source inventory report its fields as `null`.

## Inspect a release

```sh
npm run build:cloudflare
jq '.totals.ministry_material_timetables' dist/data/truck-coverage.json
jq '.areas[] | {name, ministry_material_timetables}' dist/data/truck-coverage.json
jq '.areas[] | select(.id == "kaohsiung") | {fleet,capabilities,scopes,field_evidence,review}' dist/data/truck-coverage.json
```

To evaluate the built bundle for another week, copy the build directory and run the coverage generator with the first Taiwan civil date. The file retains that bundle’s source revision and an explicit seven-day eligibility period. Historical evidence remains dated to the captured review.

```sh
node scripts/build-truck-coverage.mjs PATH_TO_BUILT_SITE 2026-12-04
```

The report uses the same service-day rules and New Taipei/Tainan/Taichung matchers as the pickup preview. Reviewed observations and municipal authority publications live in the coverage evidence register. Update this register when adding a field sample or a new externally published source. [Evidence register](../data/truck-coverage-evidence.json) · [Operator export format](municipal-operator-exports.md)
