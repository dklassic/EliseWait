# Gushan service-period review

The reviewed Gushan route (鼓山區-三-1) has nine ordered stops from 九如四路1400號前 at 16:05 through the final visit at 16:32–16:35. The city reports separate garbage and recycling assignments. On Friday, 4 December 2026, both streams were scheduled. On Saturday, only garbage was scheduled. [District stop register](https://data.gov.tw/dataset/107056) · [Ministry service calendar](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=5975660537&ddsPageID=LINEINFO)

## Replaying the city files

Run the following command with the saved municipal responses and their receipt log. It uses the checked-in schedule by default. An optional third argument selects an archived schedule from the release under review.

```shell
node scripts/review-kaohsiung-service.mjs /path/to/archive 2026-12-04 > review.json
```

The archive contains the original JSON or gzip files and an `observations.ndjson` manifest. Each successful read has a `source` (`estimates` or `observations`), `issued` and `retrieved` as Unix seconds, a `file` name, a `count` of municipal records and the SHA-256 of the uncompressed response. The review verifies counts and digests. It also reports archived HTTP `server_date` and `last_modified` headers where available. A failed read has its request start and error message, so the replay conservatively invalidates that source from the recorded start.

The report replays what a resident who kept the stop open could see **at the sampled receipts**, using the same citywide plate assignments, exact stop matcher, GPS history and date rules as the app. A fleet download may reuse the previous city file only within ten minutes of its request start. The truck's device time controls position freshness. A fresh matched plate can still be far from the run. The report distinguishes these fleet sightings from pins at a unique stop, corroborated street reports following a named stop, and observations that established an advance to the next stop in sequence. Consecutive fixes may be at most 135 seconds apart, with up to six minutes of qualifying history. A missing plate or failed response breaks that history. Opportunities between samples and physical pickup times remain unobserved. [Browser matcher](../crates/trash-web/static/gushan-live.js) · [Review script](../scripts/review-kaohsiung-service.mjs)

The `streams` summaries count distinct qualifying device fixes and count each confirmed advance to a stop sequence once per vehicle. They also count later fleet receipts containing a previously assigned plate after its stop assignment disappears from the city file. Each confirmed advance gives the sequence reached, when the app could first have shown it, and the remaining count for each selected visit. The `city_publications` section records every matched plate and city window even when the UI suppresses an ineligible day or a window that has already ended. Per-receipt records identify the most recent known city and GPS files independently. The public evidence includes the SHA-256 of each full city publication. Its fleet-series digest is the SHA-256 of the successful fleet response digests in receipt order, written as lowercase hexadecimal, one per line including a final newline. [City estimates](https://data.gov.tw/dataset/117726) · [City fleet](https://data.gov.tw/dataset/138256)

## Before service on 4 December

At 14:23 Taiwan time the 24,022-row arrival file matched all nine visits for each stream. The garbage windows agreed with the timetable. Recycling windows were two minutes earlier at all nine visits. For 九如四路1400號前 the city published 16:05–16:08 for garbage and 16:03–16:06 for recycling. Eight fleet responses between 14:23 and 14:29 contained the recycling plate KEH-6336, 1,405–1,560 m from the closest pilot stop. The assigned garbage plate KEF-5687 did not appear. At 15:15 a production Chrome session showed the first recycling city window alongside the timetable. Its separate 110-row GPS file had no report for KEH-6336. [Resident stop preview](https://elise-wait.chosenconcept.workers.dev/#trucks?area=kaohsiung&stop=gushan-6af336837a911a97899b&date=2026-12-04&stream=recycling&lang=en) · [City publications](https://data.gov.tw/dataset/117726)

## Service on 4 December

At 15:53:04 the city published nine garbage and nine recycling windows for this run. The first garbage window was 16:04–16:07 and the recycling window was 16:05–16:08. Both assigned plates appeared among 193 vehicles. The nearest pilot stops were 1,518 m from KEF-5687 and 1,560 m from KEH-6336. At 16:03:04 the city file fell from 24,022 to 21,181 rows. The nine garbage assignments remained, now with 16:05–16:08 for the first visit. All nine recycling assignments disappeared. The entire arrival file had no assignment for KEH-6336 even though the separate fleet continued to report that vehicle. The recycling preview returned to the timetable. [City arrival publication](https://data.gov.tw/dataset/117726) · [City GPS publication](https://data.gov.tw/dataset/138256)

KEF-5687 reported 光榮里 九如四路1400號前 at 16:05:00 and 16:06:00, 15 m from the first scheduled stop and outside the 45 m range of every other stop on the run. The two reports reached the archive at 16:05:12 and 16:06:13. The city assigned the plate to this run from 16:05 to 16:35. Its next assignment began at 17:58. In a replay of the original matcher, a pre-service 16:04 fix suppressed both fresh positions. With the history lookup stopped at the assignment boundary, each eligible report displayed the truck at the first stop. Repeated observations at the same stop supplied no forward sequence or stops-remaining count. [Resident garbage preview](https://elise-wait.chosenconcept.workers.dev/#trucks?area=kaohsiung&stop=gushan-6af336837a911a97899b&date=2026-12-04&stream=general) · [Browser matcher](../crates/trash-web/static/gushan-live.js)

Two observations show why proximity alone can mislead a resident. At 16:11 and 16:12 the garbage vehicle was 11 m from stop 2 and 44 m from stop 6. Its published caption named stop 6, 九如四路口1339巷口(九如四路1337號), during stop 2’s timetable window. The preview withheld the marker and the count. The recycling truck reported a position 21 m from stop 1 at 16:06:59 and 16:07:59, after the city had withdrawn its assignment. The recycling page showed the timetable. [City GPS publication](https://data.gov.tw/dataset/138256) · [Stop register](https://data.gov.tw/dataset/107056)

For the resident waiting at the final stop, 新疆路90號(高雄廣播電台)前, the garbage preview could show the following distinct advances. Each row uses the municipal device clock for the endpoint and the receipt clock for the first time a resident using these responses could see the count.

| Observed stops in sequence | Endpoint device time | First receipt showing the count | Stops remaining to stop 9 |
| --- | --- | --- | ---: |
| 3 → 4 | 16:17:00 | 16:17:24 | 5 |
| 7 → 8 | 16:28:00 | 16:28:35 | 1 |

For 3 → 4, the vehicle named stop 3, then reported 翠華路, then named stop 4. Its distance from stop 3 increased from 28 to 58 to 139 m, while its distance to stop 4 fell from 143 to 97 to 5 m. For 7 → 8, a report on 吳鳳路 fell between the two named stops. A local Chromium replay of the original city responses displayed “1 stop remaining by route order” on the stop 9 page. It showed KEF-5687’s 16:28:00 observation, the city estimate of 16:32–16:35 retrieved at 16:23:20, and the separate 16:32–16:35 timetable. The observations establish route order. Neither publication records when a person handed over their trash. [Resident stop 9 preview](https://elise-wait.chosenconcept.workers.dev/#trucks?area=kaohsiung&stop=gushan-deccc361cd53aee28e05&date=2026-12-04&stream=general&lang=en)

At 16:33:23 the city revised the final stop’s forecast to 16:30–16:33. At 16:34:00 the garbage vehicle named the final stop and reported a position 22 m from its pin. That observation fell inside the earlier forecast and the timetable, after the revised forecast had ended. A second local Chromium replay through the 16:34:41 receipt showed the vehicle and its 16:34:00 device time at stop 9, retained the timetable, and removed the expired city forecast. The intervening reports named 九如四路 and did not establish an advance from stop 8 to stop 9. After the visit, the 16:43:18 city file changed its window again to 16:29–16:32. The published GPS supplies no independent pickup timestamp for scoring those forecasts. [City arrival publication](https://data.gov.tw/dataset/117726) · [City GPS publication](https://data.gov.tw/dataset/138256)

### Afternoon capture totals

The archive contains 6 city-arrival publications and 54 GPS fleet responses from 15:53:04 through 16:47:54 Taiwan time, with all 60 requests succeeding. The replay used the integrated matcher at `c1266d0`. A distinct GPS fix is one plate/device-time pair. Subsequent receipts can repeat a fix, and several distinct fixes can show the truck dwelling at one stop.

| Stream | Fleet receipts with current assignment | Fleet receipts with withdrawn plate | Distinct device fixes seen | Distinct fixes displayed | Confirmed advances |
| --- | ---: | ---: | ---: | ---: | ---: |
| Garbage | 54 | 0 | 54 | 19 | 2 |
| Recycling | 9 | 43 | 51 | 0 | 0 |

The garbage preview showed 16 distinct device fixes at six stops (1, 3, 4, 7, 8 and 9). Three additional fixes showed the reported street position after stop 1. Five fleet responses displayed a stops-remaining count, representing the two advances above. Both streams displayed city-provided windows during the capture. Neither stream displayed an app-generated ETA. The public evidence lists each publication, its matching windows for the nine stops, and the remaining count for every selected stop. [Machine-readable evidence](../data/truck-coverage-evidence.json)

## Reading a rollover

Compare the last city response received on Friday with the first on Saturday and any subsequent sample. The review separately compares the digest of the full citywide file and the exact nine-stop plate/window results for both streams. A different citywide digest can reflect edits elsewhere or a change in serialization. A different matched result identifies the first *sample* where the pilot assignment, window or matching status changed. HTTP dates and receipt times describe the transfer. The published arrival rows omit a service date and prediction issuance time. The Friday afternoon preview is closed on both sides of midnight. A midnight snapshot alone cannot validate a Saturday daytime garbage estimate or establish an observed stop arrival. [City estimate field definitions](https://data.gov.tw/dataset/117726)

### Observed overnight on 4–5 December 2026

The city returned 21,181 rows on each of three reads. All 21,181 rows and their order were identical, including the nine garbage visits assigned to KEF-5687. Each of those visits had one matching row, an exclusive plate assignment and a valid city window. The nine recycling visits had no matching rows. The last garbage stop had returned to 16:32–16:35 by the first overnight read, following its 16:29–16:32 window in the 16:43 afternoon publication. [City estimate catalogue](https://data.gov.tw/dataset/117726) · [Full digests, exact windows and replay results](../data/truck-coverage-evidence.json)

| Sample | Request started, Taiwan | Response received, Taiwan | Full response SHA-256 prefix |
|---|---|---|---|
| A · Fri 4 Dec | 23:55:16.264 | 23:55:18.197 | `f7a4e548b79c` |
| B · Sat 5 Dec | 00:03:01.151 | 00:03:02.812 | `95d816e21bbf` |
| C · Sat 5 Dec | 00:13:02.154 | 00:13:03.492 | `a145e66cb3bd` |

| Compared reads | Interval between request starts | Changed in the full response | Citywide rows and order | Raw Gushan rows and matched results |
|---|---:|---|---|---|
| A → B · Across midnight | 464.887 s | Response `id` only | Identical | Identical |
| B → C · After midnight | 601.003 s | Response `id` only | Identical | Identical |
| A → C · First to last | 1,065.890 s | Response `id` only | Identical | Identical |

The planned 23:53 read was delayed after the collection computer slept. A recovery read completed before midnight. Its process supervisor restarted the original collector for the two post-midnight slots. The A → B interval fell below the source’s 600-second polling interval. B → C exceeded that interval, and A → C provides a longer comparison spanning midnight. Each planned slot produced one successful response. Emptying the response’s `id` field makes all three complete responses byte-identical. The source rows carry no forecast issue time or service date.

At the three actual receipt clocks, the offline browser replay opened the final stop for both dates and both materials. Friday retained its garbage and recycling timetable. Saturday showed the garbage timetable and marked recycling outside its published schedule. All 12 selections omitted the city estimate, truck marker and stop count and made zero municipal requests. Replaying each overnight file against Saturday’s 16:05 service also yielded zero live results because the receipt had expired. The overnight archive contains no fleet downloads or independent arrival events. [Friday final-stop preview](https://elise-wait.chosenconcept.workers.dev/#trucks?area=kaohsiung&stop=gushan-deccc361cd53aee28e05&date=2026-12-04&stream=general&lang=en) · [Saturday final-stop preview](https://elise-wait.chosenconcept.workers.dev/#trucks?area=kaohsiung&stop=gushan-deccc361cd53aee28e05&date=2026-12-05&stream=general&lang=en)
