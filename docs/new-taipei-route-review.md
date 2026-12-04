# New Taipei garbage-route review, 4 December 2026

Three reads of the city’s published full CSV, taken five minutes apart during Friday afternoon collection, contained 149, 149, 146 vehicle rows. The union covered 150 line IDs. **25 routes across 6 districts** met the live-position and stop-order criteria below. The last column lists the next scheduled sequence after the most recent matched fix. The observations establish a vehicle’s proximity to a scheduled location. Independent stop-arrival events are still needed to measure arrival accuracy. [Vehicle dataset](https://data.ntpc.gov.tw/datasets/28ab4122-60e1-4065-98e5-abccb69aaca6) · [Official order and times](https://data.gov.tw/dataset/125664)

The app displays the most recent position of a sole reporting truck after a time and location match to the active run. A second, distinct matching observation can show the number of scheduled stops remaining. Service dates with a different stop list, recycling and food-scrap visits keep their independent timetables. No ETA model was enabled in this review. [Route matcher](../crates/trash-web/static/new-taipei-live.js) · [Route registry](../data/areas.toml)

## Acceptance

- Match the exact six-digit city line ID, service date in Taiwan and published garbage weekday. Validate increasing stop sequence and nondecreasing schedule times for a single named run.
- For each qualifying fix, require one eligible vehicle, a fix at most five minutes old, and one nearest stop within 35 metres and ten minutes of its schedule. The next candidate must be at least 15 metres farther away.
- Require consecutive reads with the same plate and two different, increasing stop sequences. Both pairs of GPS and scheduled positions must be at least 30 metres apart. Require increasing observation times within ten minutes and fifteen seconds, and plausible travel between them.
- Review the complete sample for plate substitutions, a plate reporting multiple lines, inconsistent positions at one timestamp and backwards movement. Hold any route with a contradictory fresh position outside its scheduled route or time.
- Serve progress only while the current day’s garbage stops match the reviewed Friday stop list. Pause it on missing, stale or ambiguous fixes. The city’s reuse notice and source links are in the release catalog. [Evaluation CLI](../scripts/review-new-taipei-routes.mjs) · [Release catalog](../data/snapshots/catalog.json)

## Matched routes

Each observation shows the scheduled sequence, municipal GPS time in Taiwan and rounded distance to that stop. A dash means the read supplied no qualifying stop match.

| District and line ID | Read 1 | Read 2 | Read 3 | Next scheduled visit |
| --- | --- | --- | --- | --- |
| 板橋區 220013 | #23 · 14:03:25 · 8 m | #28 · 14:08:05 · 34 m | #31 · 14:13:05 · 12 m | #32 · 14:18 |
| 板橋區 220014 | — | #19 · 14:07:46 · 13 m | #21 · 14:13:03 · 26 m | #22 · 14:20 |
| 板橋區 220016 | #15 · 14:03:37 · 24 m | #20 · 14:08:03 · 35 m | — | #21 · 14:10 |
| 板橋區 220022 | #25 · 14:03:25 · 12 m | #28 · 14:08:04 · 3 m | #32 · 14:13:05 · 20 m | #33 · 14:22 |
| 板橋區 220029 | #22 · 14:03:34 · 18 m | #24 · 14:07:55 · 10 m | #29 · 14:12:54 · 7 m | #30 · 14:16 |
| 板橋區 220034 | #14 · 14:03:36 · 18 m | #16 · 14:07:57 · 22 m | — | #17 · 14:11 |
| 板橋區 220039 | #16 · 14:03:37 · 5 m | #19 · 14:08:03 · 11 m | #23 · 14:13:03 · 7 m | #24 · 14:19 |
| 板橋區 220040 | — | #19 · 14:07:52 · 20 m | #25 · 14:13:10 · 26 m | #26 · 14:15 |
| 板橋區 220043 | — | #25 · 14:08:02 · 16 m | #30 · 14:13:02 · 14 m | #31 · 14:19 |
| 板橋區 220107 | #17 · 14:03:40 · 11 m | #20 · 14:08:01 · 10 m | #27 · 14:13:01 · 1 m | #28 · 14:08 |
| 板橋區 220108 | #22 · 14:03:38 · 10 m | #28 · 14:08:06 · 23 m | #33 · 14:12:51 · 11 m | #34 · 14:18 |
| 新店區 231001 | — | #13 · 14:08:08 · 26 m | #15 · 14:13:08 · 25 m | #16 · 14:13 |
| 新店區 231005 | #10 · 14:03:29 · 14 m | #12 · 14:08:09 · 11 m | #15 · 14:13:09 · 8 m | #16 · 14:16 |
| 新店區 231012 | #13 · 14:03:30 · 23 m | #18 · 14:08:10 · 16 m | #20 · 14:13:07 · 25 m | #21 · 14:18 |
| 永和區 234015 | #44 · 14:03:21 · 13 m | #47 · 14:08:01 · 4 m | — | #48 · 14:08 |
| 永和區 234025 | #16 · 14:03:22 · 26 m | #16 · 14:08:01 · 21 m | #17 · 14:13:01 · 20 m | #18 · 14:15 |
| 永和區 234036 | #49 · 14:03:23 · 17 m | #51 · 14:08:03 · 18 m | — | #52 · 14:14 |
| 永和區 234040 | — | #58 · 14:08:02 · 12 m | #64 · 14:13:04 · 8 m | #65 · 14:12 |
| 永和區 234048 | #31 · 14:03:37 · 31 m | #37 · 14:07:58 · 23 m | #40 · 14:13:02 · 5 m | #41 · 14:22 |
| 永和區 234066 | — | #55 · 14:08:07 · 34 m | #58 · 14:13:07 · 15 m | #59 · 14:22 |
| 永和區 234068 | #43 · 14:03:33 · 23 m | #45 · 14:08:08 · 12 m | #47 · 14:13:08 · 18 m | #48 · 14:17 |
| 永和區 234078 | #71 · 14:03:24 · 9 m | #72 · 14:08:04 · 10 m | — | #73 · 14:04 |
| 中和區 235009 | — | #14 · 14:07:55 · 26 m | #16 · 14:13:05 · 24 m | #17 · 14:15 |
| 土城區 236074 | #7 · 14:03:23 · 13 m | #10 · 14:08:05 · 27 m | — | #11 · 14:12 |
| 蘆洲區 247001 | #3 · 14:03:34 · 21 m | #4 · 14:07:55 · 18 m | #4 · 14:12:55 · 14 m | #5 · 14:19 |

## Inconclusive routes

125 observed line IDs did not qualify. Counts can overlap when a route fails more than one check.

| Reason | Routes |
| --- | ---: |
| No consecutive qualifying advance | 120 |
| Fresh fix outside active route or timetable | 72 |
| Unverified stop order or service day | 2 |

Across the three reads the evaluator found 0 plates assigned to multiple line IDs and 0 exact duplicate fresh observations.

## Replay and source revisions

Use the three original CSV files and a JSON array with a `csv` filename, a timezone-qualified `retrieved_at` value and the file’s `sha256` for each read. The command verifies the hashes and reads local files. The public review retains the matched sequences and aggregate results. [Official full CSV](https://data.ntpc.gov.tw/api/datasets/28ab4122-60e1-4065-98e5-abccb69aaca6/csv/file)

```sh
node scripts/review-new-taipei-routes.mjs data/snapshots/new-taipei-stop-schedule.json samples.json
```

| Read | Receipt UTC | Raw CSV SHA-256 |
| --- | --- | --- |
| 1 | 2026-12-04T06:03:58.095+00:00 | `a3744cb2fe7113c139525c1509a7b866bdf1b20423a66ab613567bf00bbcca50` |
| 2 | 2026-12-04T06:09:07.765+00:00 | `0a1f6d7be5e72c5fc9ac8b072567d900e8968dff952dcf34f245c3ae952a0201` |
| 3 | 2026-12-04T06:14:13.057+00:00 | `56acce2d981ddbcdf38c7795ce96003b9d91e6b4165d197139f5bc9b22f6461a` |

The published stop file used for this crosswalk contains 26,521 visits, SHA-256 `c33c3342a10cdf680e1b46906edacc21b0ca946c388975482421afba5464e83c`.
