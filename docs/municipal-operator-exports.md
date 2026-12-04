# Municipal operator visit exports, version 1

A city, county, township or authorized collection contractor can supply a JSON export to the municipal liaison. The importer checks the scheduled visits, dated vehicle assignments, GPS reports and independently recorded arrivals. It produces local files for replay and model evaluation. Public tracker coverage is reviewed separately for each run and collection stream.

## Try a published route

This December 4, 2026 example preserves all 94 scheduled visits on New Taipei’s Yonghe route 234078 and three position reports for vehicle 298-R6. The city identified the vehicle and route together at each device timestamp. The example records each assignment for that instant. No independent arrival events were published. The archived schedule keeps the replay reproducible when the weekly city file changes. [Timetable](https://data.gov.tw/dataset/125664) · [Vehicle source](https://data.gov.tw/dataset/122972) · [Open Government Data License](https://data.gov.tw/license)

From the repository root, use Python 3.11 or newer and choose a new output directory.

```sh
python3 scripts/import-operator-visits.py \
  tests/fixtures/municipal-visits-new-taipei.json \
  --schedule tests/fixtures/municipal-visits-new-taipei.schedule.json \
  --out /tmp/new-taipei-234078-replay
```

The command reports one run, three assignments, three fixes and zero explicit arrivals. The output manifest identifies the schedule for that run. The activity file retains the original observation and receipt times. [Example export](../tests/fixtures/municipal-visits-new-taipei.json) · [Archived schedule](../tests/fixtures/municipal-visits-new-taipei.schedule.json)

## Supply a municipal export

Send one file per operator and municipal area. Include concurrent runs in the same file so the importer can find conflicting assignments. Use the municipality’s existing ID, including for township services. For example, a 鼓山區 collection service in Kaohsiung uses `kaohsiung`, and a 竹北 service uses `hsinchu-county`. Record only the vehicle identifiers the operator authorized for the agreed use. [Municipality IDs](../data/areas.toml)

| Field | What the operator supplies |
| --- | --- |
| `version`, `area`, `operator`, `reuse_ref` | Set the version to integer `1`, give the municipality ID and operator name, and cite the authorization or open-data terms. Private dispatch document IDs are accepted as references. |
| `exported_at`, `evidence_kind` | Supply the export time with seconds and a UTC offset. Use `public_sample` for a sampled public feed, `operator_verified` for a verified operational export, or `synthetic` for test data. |
| `runs` | One record per route/run and material. Give it a packet-unique `id`, stable `route` identifying that particular departure, `stream` (`garbage`, `recycling` or `food`), `schedule_source`, `schedule_ref` and `calendar`. Distinct trips on the same public line need distinct route IDs. Use the operator’s actual stream assignment. |
| Run `stops` | Supply the full ordered sequence. Each visit has a unique `id`, consecutive integer `sequence` beginning at 1, `district`, `addr`, Taiwan `time` as HH:MM and `days` keyed by the stream with ISO weekdays 1–7 (Monday–Sunday). Include `end_time` when published. Use paired WGS84 `lat` and `lon` or leave both unknown. Repeated visits to one address receive different visit IDs. |
| Existing normalized schedule | A run can omit `stops` and give `schedule_sha256`, the SHA-256 of the exact schedule file bytes. Pass that file with `--schedule PATH`, repeatable for multiple sources. The importer verifies the file revision, source ID, catalog, municipality and route. |
| Run `calendar` | Give `dates` as Taiwan YYYY-MM-DD, a source `ref`, and `coverage` of `sample` or `complete`. Complete coverage means every service date in the declared study period, including dates with missing telemetry or outcomes. List unresolved attribution problems in `matching_defects`. |
| `assignments` | Each record needs a unique `id`, `run`, `date`, `vehicle`, inclusive `from` and `through` timestamps and source `ref`. Record a substitute as a separate, evidenced interval. Use equal endpoints when a report establishes the assignment only at a single instant. A vehicle expressly assigned to multiple materials on the same route may use identical intervals with the same operator-provided `shared_load_ref` on each assignment. Version 1 uses Taiwan calendar days. Supply separate dated records for overnight duties. |
| `fixes` | Each GPS fix needs an `id`, `assignment`, `observed_at` from the device, `received_at` when received, WGS84 `lat`, `lon` and source `ref`. Include seconds and an offset on both clocks. Delayed reports retain their original timestamps. |
| `arrivals` | Each actual arrival needs a distinct event `id`, `assignment`, scheduled `stop` visit ID, `arrived_at`, `kind` of `operator_stop_event` or `field_observation`, and its own durable `ref`. The event should independently record that the truck arrived at the stop. Leave the array empty when the only evidence is an ETA, timetable or position near the address. |

An operator supplying a new area can use inline stops with its own stable identifiers. For example, this single stop record can appear in the appropriate run’s `stops` array.

```json
{"id":"M-03","sequence":3,"district":"中正區","addr":"示例路三號","time":"16:15","end_time":"16:17","lat":null,"lon":null,"days":{"garbage":[1,2,4,5,6]}}
```

Run the importer against the delivered export, then retain the original and the private output together. Correct reported errors at the source and import into a new directory. Conflicting assignments, duplicate visit sequences, duplicate observation times, observations outside dispatch intervals and mismatched revisions fail the whole import.

```sh
python3 scripts/import-operator-visits.py municipal-export.json --out private-replay
```

## Use observed arrivals for evaluation

The manifest records the input checksum and the generated timetable checksum for each run. The activity file retains every submitted arrival. For a complete operator-verified or synthetic service register with a full start/end timetable, a separate evidence file lists independently confirmed outcomes at eligible downstream stops. Missing outcomes and forecasts remain missing. Dates with missing observations remain in the denominator.

Use the evidence and schedule filenames from the manifest with the existing evaluator. Add prospectively recorded issuance and verified upstream dwell records according to the evaluation protocol. Retain the dispatch, device and independent event references for audit. The existing release thresholds apply to any candidate model. [Arrival evaluation protocol](arrival-evaluation.md) · [Importer](../scripts/import-operator-visits.py)
