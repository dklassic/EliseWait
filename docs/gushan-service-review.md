# Gushan service-period review

The reviewed Gushan route (鼓山區-三-1) has nine ordered stops from 九如四路1400號前 at 16:05 through the final visit at 16:32–16:35. The city reports separate garbage and recycling assignments. On Friday, 4 December 2026, both streams were scheduled. On Saturday, only garbage was scheduled. [District stop register](https://data.gov.tw/dataset/107056) · [Ministry service calendar](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=5975660537&ddsPageID=LINEINFO)

## Replaying the city files

Run the following command with the saved municipal responses and their receipt log. It uses the checked-in schedule by default. An optional third argument selects an archived schedule from the release under review.

```shell
node scripts/review-kaohsiung-service.mjs /path/to/archive 2026-12-04 > review.json
```

The archive contains the original JSON or gzip files and an `observations.ndjson` manifest. Each successful read has a `source` (`estimates` or `observations`), `issued` and `retrieved` as Unix seconds, a `file` name, a `count` of municipal records and the SHA-256 of the uncompressed response. The review verifies counts and digests. It also reports archived HTTP `server_date` and `last_modified` headers where available. A failed read has its request start and error message, so the replay conservatively invalidates that source from the recorded start.

The report replays what a resident who kept the stop open could see **at the sampled receipts**, using the same citywide plate assignments, exact stop matcher, GPS history and date rules as the app. A fleet download may reuse the previous city file only within ten minutes of its request start. The truck's device time controls position freshness. A fresh matched plate can still be far from the run. The report distinguishes these fleet sightings from pins that appeared at a unique stop and from successive fixes that advanced to the next stop in sequence. Consecutive fixes may be at most 135 seconds apart, with up to six minutes of qualifying history. A missing plate or failed response breaks that history. Opportunities between samples and physical pickup times remain unobserved. [Browser matcher](../crates/trash-web/static/gushan-live.js) · [Review script](../scripts/review-kaohsiung-service.mjs)

The `streams` summaries count distinct qualifying device fixes. Each confirmed advance gives the sequence reached, when the app could first have shown it, and the remaining count for each selected visit. The `city_publications` section records every matched plate and city window even when the UI suppresses an ineligible day or a window that has already ended. Per-receipt records identify the most recent known city and GPS files independently. [City estimates](https://data.gov.tw/dataset/117726) · [City fleet](https://data.gov.tw/dataset/138256)

## Before service on 4 December

At 14:23 Taiwan time the 24,022-row arrival file matched all nine visits for each stream. The garbage windows agreed with the timetable. Recycling windows were two minutes earlier at all nine visits. For 九如四路1400號前 the city published 16:05–16:08 for garbage and 16:03–16:06 for recycling. Eight fleet responses between 14:23 and 14:29 contained the recycling plate KEH-6336, 1,405–1,560 m from the closest pilot stop. The assigned garbage plate KEF-5687 did not appear. At 15:15 a production Chrome session showed the first recycling city window alongside the timetable. Its separate 110-row GPS file had no report for KEH-6336. [Resident stop preview](https://elise-wait.chosenconcept.workers.dev/#trucks?area=kaohsiung&stop=gushan-6af336837a911a97899b&date=2026-12-04&stream=recycling&lang=en) · [City publications](https://data.gov.tw/dataset/117726)

## Reading a rollover

Compare the last city response received on Friday with the first on Saturday and any subsequent sample. The review separately compares the digest of the full citywide file and the exact nine-stop plate/window results for both streams. A different citywide digest can reflect edits elsewhere or a change in serialization. A different matched result identifies the first *sample* where the pilot assignment, window or matching status changed. HTTP dates and receipt times describe the transfer. The published arrival rows omit a service date and prediction issuance time. The Friday afternoon preview is closed on both sides of midnight. A midnight snapshot alone cannot validate a Saturday daytime garbage estimate or establish an observed stop arrival. [City estimate field definitions](https://data.gov.tw/dataset/117726)
