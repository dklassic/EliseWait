# New Taipei garbage-route review, 4 December 2026

Four Friday reviews qualified **39 garbage routes in 11 districts**, covering 2,044 scheduled Friday visits. A different weekday is eligible when its complete general-waste stop order matches the reviewed run. [Release registry](../data/areas.toml)

## Initial afternoon review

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

## Afternoon follow-up

Three further city CSV reads at 15:16:44, 15:21:46, 15:26:48 Taiwan time contained 61, 56, 51 rows, covering 64 distinct reporting lines. 8 routes outside the initial pilot produced an eligible consecutive advance. Replaying the earlier and later CSV files together left **2 new routes** across 2 districts, with 92 Friday garbage visits. The five-minute freshness, unique-vehicle, spatial separation and ordered-stop criteria above applied to both windows. The hour between the two windows cannot provide a consecutive advance. [Official full CSV](https://data.ntpc.gov.tw/api/datasets/28ab4122-60e1-4065-98e5-abccb69aaca6/csv/file) · [Official timetable](https://data.gov.tw/dataset/125664)

Columns give the matched sequence, device time and distance in metres for each later read. The next visit is the next published stop following the latest match. The final column lists weekdays with the same complete general-waste visit list as Friday, using Monday = 1.

| District and line ID | Read 1 | Read 2 | Read 3 | Next scheduled visit | Eligible weekdays |
| --- | --- | --- | --- | --- | --- |
| 新店區 231013 | #27 · 15:15:25 · 30 m | #28 · 15:21:05 · 20 m | #30 · 15:26:05 · 12 m | #31 · 15:33 | 1, 2, 4, 5, 6 |
| 土城區 236029 | #36 · 15:15:03 · 5 m | #41 · 15:21:03 · 12 m | #43 · 15:26:03 · 24 m | #44 · 15:19 | 1, 2, 4, 5, 6 |

6 additional lines passed the later window but had conflicting evidence in the full six-read review. These were 220112, 231003, 231028, 231034, 236013, 236016. They retain scheduled previews.

The earlier Tucheng pilot 236074 also illustrates the runtime fallback. At 15:15:23 the assigned vehicle was outside the stop matcher’s 100 m radius. At 15:21:03, near the start of a 34-minute timetable gap, its reported location was about 1.6 km from the nearest published site on that run. Neither reading establishes progress for that stop preview.

| Follow-up read | Receipt UTC | Raw CSV SHA-256 |
| --- | --- | --- |
| 1 | 2026-12-04T07:16:44.567+00:00 | `e05a6028174013d2f567e4b203c4e0536620249a0fb208f08a193ef1d96ea1e8` |
| 2 | 2026-12-04T07:21:46.736+00:00 | `0867197f178e6c9260370f7101c4f98ac18f377a5919ceaca46666dded3cbb6c` |
| 3 | 2026-12-04T07:26:48.865+00:00 | `e4229d7d0f63d0f0abfb3880f18c61d5226a96147f36baad379d341b0bd03ff6` |

To repeat the cross-check, run the same offline command on the three later files, then on all six files in receipt order. New lines passed both evaluations.

When two consecutive public fleet reads are already available, a newly opened pickup can show progress immediately. The relay keeps one preceding unique report per approved line in memory and returns it only alongside the same plate on the same civil day. The browser checks both receipts and device times, matches both reports to the selected weekday’s stop order and suppresses progress on a gap or ambiguous match. If the relay restarts between reads, it can recover the current municipal publication until its original five-minute refresh deadline. The receipt and device timestamps stay the same. A fresh browser session needs two qualifying fixes to show stops remaining. [Relay](../cloudflare/new-taipei.mjs) · [Resident preview matcher](../crates/trash-web/static/new-taipei-live.js)

## Evening collection

The municipality supplied 102, 102, 109 vehicle records at 17:09:09, 17:14:11, 17:19:12 Taiwan time. In the evening sample, 4 routes showed forward progress under the criteria above. After checking all nine receipts from the day, 2 additional routes qualified for 56 scheduled Friday visits. A change between the afternoon and evening receipts was too far apart in time to count as an advance. [City GPS exchange](https://data.gov.tw/dataset/122972) · [City stop order](https://data.gov.tw/dataset/125664)

| District and line | First receipt | Second receipt | Third receipt |
| --- | --- | --- | --- |
| 三重區 241015 | — | #8 · 17:13:03 · 26 m | #9 · 17:18:43 · 15 m |
| 三重區 241018 | #11 · 17:08:33 · 7 m | #12 · 17:13:13 · 19 m | #13 · 17:18:33 · 15 m |

A Chromium replay opened stop 11 on line 241015 and stop 14 on line 241018. On each route, the first real fix showed the assigned truck's position and the second showed two scheduled stops remaining. Both previews displayed separate device times and the published timetable. [Line 241015 stop 11](https://elise-wait.chosenconcept.workers.dev/#trucks?area=new-taipei&stop=241015-11&date=2026-12-04&stream=general&lang=en) · [Line 241018 stop 14](https://elise-wait.chosenconcept.workers.dev/#trucks?area=new-taipei&stop=241018-14&date=2026-12-04&stream=general&lang=en)

2 other evening lines had conflicting evidence in the cumulative replay and retain their timetable previews.

| Receipt (UTC) | Original city CSV SHA-256 |
| --- | --- |
| 2026-12-04T09:09:09.997+00:00 | `f9888691603d13c488a09e40aecccbf97293d8a90a08d3693979d8c8c1f0e23b` |
| 2026-12-04T09:14:11.298+00:00 | `704a589b1397a337f8932e5e8a3f7190489551b5380676196a3d8234cd0705eb` |
| 2026-12-04T09:19:12.611+00:00 | `9d783f26df10d58247dcc58ab50af24e94ab47ed0c564dd9304e0dc08ac3a7e8` |

## Late evening collection

The municipality supplied 261, 270, 271 vehicle records at 18:57:54, 19:02:55, 19:07:56 Taiwan time. In the evening sample, 47 routes showed forward progress under the criteria above. After checking all twelve receipts from the day, 10 additional routes qualified for 435 scheduled Friday visits. A change between the afternoon and evening receipts was too far apart in time to count as an advance. [City GPS exchange](https://data.gov.tw/dataset/122972) · [City stop order](https://data.gov.tw/dataset/125664)

| District and line | First receipt | Second receipt | Third receipt |
| --- | --- | --- | --- |
| 金山區 208001 | — | #19 · 19:01:31 · 26 m | #23 · 19:07:11 · 9 m |
| 金山區 208002 | #37 · 18:56:55 · 32 m | #39 · 19:01:35 · 5 m | — |
| 深坑區 222002 | #13 · 18:57:14 · 27 m | #14 · 19:01:34 · 19 m | — |
| 新店區 231049 | #1 · 18:57:13 · 25 m | #5 · 19:01:41 · 26 m | #8 · 19:07:13 · 29 m |
| 新店區 231055 | #9 · 18:57:14 · 30 m | #10 · 19:01:32 · 28 m | — |
| 永和區 234061 | #1 · 18:57:18 · 29 m | #1 · 19:01:37 · 20 m | #5 · 19:06:58 · 5 m |
| 泰山區 243010 | #1 · 18:57:04 · 1 m | #3 · 19:01:44 · 9 m | #5 · 19:07:08 · 19 m |
| 泰山區 243012 | #1 · 18:56:59 · 16 m | #2 · 19:01:39 · 13 m | #4 · 19:07:01 · 24 m |
| 泰山區 243016 | #1 · 18:57:14 · 9 m | #2 · 19:01:38 · 22 m | #5 · 19:07:14 · 27 m |
| 五股區 248010 | #26 · 18:57:03 · 25 m | #28 · 19:01:43 · 29 m | #28 · 19:07:03 · 29 m |

37 other evening lines had conflicting evidence in the cumulative replay. Their route maps show the city’s reported vehicles while their individual pickup previews retain the timetable.

| Receipt (UTC) | Original city CSV SHA-256 |
| --- | --- |
| 2026-12-04T10:57:54.297+00:00 | `8c08496f2d6b8915923e37ef6f0f87f88cf3f10134b6eec5e5a33cdc1c94e7c9` |
| 2026-12-04T11:02:55.508+00:00 | `c89873ff0a193c4c028725969d5b3f3a156289d44c30a90af8f3b93e044504ed` |
| 2026-12-04T11:07:56.740+00:00 | `af642b308b6520efaa13a80aa68b470a94e9a63cc63ab5122eee58377a1ff2b7` |

Each progress-enabled line retains a SHA-256 of its reviewed Friday stop IDs, order, street labels, coordinates and pickup times. During a weekly timetable update, a change to those fields withdraws that line’s stop progress while residents can still open its vehicle map and new timetable. The coverage report identifies lines awaiting another review. The original city source digest records the timetable edition. [Per-line review](../data/vehicle-reviews/new-taipei-routes.json) · [Review and verification script](../scripts/new_taipei_routes.py)
