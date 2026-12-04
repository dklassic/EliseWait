# Checking an arrival model

The Gushan preview uses the city's own stop window when available. Its app-estimated window uses timetable differences and a confirmed upstream dwell. The shipped model registry starts empty. The evaluation below produces a candidate for a specific area, route and collection stream.

## Prepare observations

The municipal visit importer can prepare a revision-matched schedule and independently logged arrival outcomes from an authorized operator export. It preserves the full service-day register for the study. [Operator export format and working example](municipal-operator-exports.md)

Use the bundled schedule revision and a run assignment verified by the operator. Choose the calibration and evaluation dates before inspecting arrival errors. List every service date in that sampling period, including days with missing GPS or field observations. Keep dispatch or service-calendar evidence for the date list. Use a new evaluation period after changing the model, forecast horizon or matching rules.

The example uses real Gushan stop IDs and illustrative times. Run it from the repository root. Its limited observations exercise the missing-data report. [Example evidence](../tests/fixtures/arrival-evidence.example.json)

```sh
node scripts/evaluate-arrivals.mjs \
  data/snapshots/kaohsiung-gushan-stop-schedule.json \
  tests/fixtures/arrival-evidence.example.json 2026-12-03
```

Provide Taiwan local dates and 24-hour times to the second. Keep operational references in the private evaluation input. The public model contains stop IDs, a timetable signature and calibration bounds.

| Field | How to record it |
| --- | --- |
| `snapshot_source`, `area`, `route`, `stream` | Identify the schedule source, municipality ID, exact run ID and stream, such as `garbage` or `recycling`. Evaluate each stream separately. |
| `service_dates`, `service_calendar_ref` | Supply a complete independently reviewed service-day register and its reference. The evaluator enumerates all eligible downstream visits on those dates. Missing records reduce coverage. |
| `date`, `stop` | Record one prospective forecast opportunity per destination visit and service date. Pick one prospective opportunity for a 5–15 minute forecast using a rule declared in advance and keep that rule throughout. |
| `anchor`, `observed`, `issued`, `anchor_ref` | Supply the upstream visit ID, first qualifying GPS observation there, actual forecast issuance time and durable replay reference. Apply the preview's unique active assignment, adjacent forward movement and dwell checks. Dwell requires two fixes within 20 metres of one another over at least 45 seconds at the same stop. Omit the anchor fields when no prediction could be made. |
| `actual`, `truth_kind`, `truth_ref` | Record arrival from an independent operator stop event (`operator_stop_event`) or timestamped field observation (`field_observation`). Keep a reference to that event. An unchecked arrival has no actual time. City estimates and interpolated fixes do not establish actual arrival. |
| `matching_defects` | Record mistaken runs, collection streams and unresolved assignment errors. Any such defect blocks approval of the affected model. |

## Evaluate a candidate

The estimator adds the observed upstream delay to the target's scheduled start. The earlier calibration days supply the 5th and 95th percentile residuals for two lead-time bands, 5–10 and 10–15 minutes. Each band requires 15 observed visits on three calibration days. Both add half a minute on each side for 10–15 minute forecasts. For each minute beyond the first between the upstream observation and issuance, both add another half minute on each side. The browser and evaluator use the same prospective lead calculation and outward whole-minute rounding. Ranges wider than six minutes are suppressed.

The report lists median and 90th-percentile absolute error in minutes, early arrivals outside the displayed window, the fraction inside it, and median and maximum width. It compares app window midpoints with the scheduled start on the same independently checked visits. It also reports timetable performance for all eligible visits with known arrivals, and coverage across the full eligible set. Eligibility requires an upstream stop at which the configured dwell and 5–15 minute lookahead are possible.

Release requires at least 100 checked held-out visits on five or more days, median improvement over the timetable and at least 85% of arrivals inside the range. To keep a model from qualifying on a small convenient subset, the pilot also requires a forecast on at least half of eligible visits and independent outcomes for 85% of issued forecasts. Every calibrated lead-time band must improve on the timetable and reach 85% within range over at least ten checked visits on three held-out days. Every fitted upstream/destination pair needs a held-out observation. The evaluation retains failed bands in the overall comparison.

For reviewed evidence use `evidence_kind: "operator_verified"`. Pass a previously unused output path as the last argument. A model file is produced only if all release checks pass.

```sh
node scripts/evaluate-arrivals.mjs \
  data/snapshots/kaohsiung-gushan-stop-schedule.json \
  operator-observations.json 2027-01-15 candidate-model.json \
  > arrival-evaluation-report.json
```

After reviewing the report and its independent evidence, add the candidate object to the JSON array in [the model registry](../crates/trash-web/static/arrival-models.json). Replace an older model for the same run and stream. Verify the selected pickup against a foreground replay. The model becomes eligible the day after the final evaluation date, expires after 90 days, and requires the same visit order, scheduled windows, coordinates and service weekdays. Remove its registry entry to withdraw it. Enabling another jurisdiction also requires its own verified live assignment, stop matcher and preview adapter.
