# Kaohsiung selected-stop city estimate review

## Gushan 一, trip 1, Friday general waste

Six named stops qualified on 4 December 2026. The city supplied a forecast for each exact district, responsibility, trip, material, village, printed address, scheduled start and scheduled end. The same plate, KEH-6238, held an exclusive citywide assignment through each forecast window across four archived downloads. The downloads arrived at 14:23:13, 15:53:04, 16:03:04 and 16:13:06 Taiwan time. The Ministry lists the same regular plate and the individual general-waste weekdays. The house numbers and intersections in four entries appear in a different order between the two registers. The evidence records both wordings, sequence and time. The road segment 中華一路2133巷口至17號前沿線(沿路收) remains outside the stop approval. [City forecast dataset](https://data.gov.tw/dataset/117726) · [Gushan stop register](https://data.gov.tw/dataset/107056) · [Ministry route E80420001](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=6971471539&ddsPageID=LINEINFO)

The city GPS placed KEH-6238 26.5 m from 青海路、美術南二路口(青海路291號) at 16:04:49 and 16:05:49. Those fixes fell inside the printed 16:04–16:06 window. Its city forecast was 16:01–16:03 in the 16:03:04 release. A nearby device observation corroborates the assigned run. It does not measure a completed pickup or forecast accuracy. [Municipal GPS dataset](https://data.gov.tw/dataset/138256)

The 16:03 archive contained 21,181 city rows after 24,022 at 15:53. It withdrew every Gushan and Qianjin recycling row. Neither district gained recycling estimates in this review. The published files omit the service date and prediction issue time. The stop preview shows the current receipt time, requires a new same-day city file at its normal cadence, checks the selected stop and Friday weekday, and suppresses an expired window or a changed, missing, duplicate or conflicting assignment. The six visits have no vehicle marker, ordered progress or app-generated ETA.

## Reproducing the offline review

The checked-in evidence lists the exact approved IDs, four forecast windows per visit in city-file order, file SHA-256 digests, named GPS anchors and Ministry source rows. Gzip archive digests in the collector index refer to the uncompressed response bytes. To review a separately held complete archive using the checked-in timetable, run the command below with local paths. It reads no network resources. Previously approved pilots may also satisfy this audit. [Dated evidence](../data/stop-estimate-reviews/kaohsiung.json)

```sh
node scripts/review-kaohsiung-city-estimates.mjs \
  "$BASELINE_JSON" 2026-12-04T14:23:13+08:00 "$OBSERVATIONS_ARCHIVE" \
  2026-12-04T16:13:20.085+08:00
```
