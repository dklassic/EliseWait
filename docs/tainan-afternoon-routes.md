# Tainan afternoon route assignments, 4 December 2026

The city’s GPS feed identifies vehicles by plate. Its numeric `linid` does not match the city timetable’s route number. The selected-stop preview therefore needs a published vehicle assignment as well as an independently matched stop sequence. The site evaluates the plate, weekday, service date, observation time and location each time a resident opens a run. [City GPS](https://data.tainan.gov.tw/Resource/2c8a70d5-06f2-4353-9e92-c40d33bcd969) · [City stop dataset](https://data.tainan.gov.tw/DataSet/Detail/57aaa860-bb03-43c2-a797-73971d6cc73d)

## Rende route 11

The national operator register assigns AAQ-008 to `D71710003` on Wednesdays and Fridays. All 25 addresses, sequence numbers, collection times and garbage weekdays in that register match city timetable route `仁德區-461`. The city’s signed bulletin also publishes dwell windows. Visits 1 through 22 agree, from 14:18–14:20 at 德崙路565巷口 to 18:15–18:20 at 中正路二段801號. All reviewed stops are more than 120 metres apart. [Operator and vehicle assignment](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=6111490119&ddsPageID=LINEINFO) · [Bureau bulletin, page 37](https://w3fs.tainan.gov.tw/001/Upload/159/ckfile/57a1545f-d781-4c71-a6c2-1ed77cbbb0bc.pdf#page=37)

Visit 23 illustrates why the live sequence stops at 22. The bulletin gives 18:27–18:30 at 義林9街11號旁. The municipal dataset and national register give 18:30. The app retains the timetable for the final three visits while the interpretation of that time is unresolved. The bureau issued its bulletin on 28 April 2025. The national entry was retrieved on 4 December 2026. Its originating district supplied the regular plate, with the backup field empty. [Municipal stop data](https://data.tainan.gov.tw/Resource/84df8cd6-8741-41ed-919c-5105a28ecd6d) · [National entry](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=6111490119&ddsPageID=LINEINFO)

## Rende observations

| Receipt in Taiwan | Vehicle fix | Rende route evidence |
| --- | --- | --- |
| 14:23:18 | 14:19:28 | AAQ-008 was 15 m from stop 1 during its 14:18–14:20 window. The feed named that stop. The fix was already 3 min 50 s old when received. |
| 14:30:16 | 14:24:58 | The truck was on 中正路一段 between scheduled visits. Its fix was 5 min 18 s old. |
| 14:36:36 | 14:29:58 | AAQ-008 was 5 m from stop 2, two seconds before the 14:30–14:33 window. The feed named the stop. Its fix was 6 min 38 s old. |
| 14:42:29 | 14:34:58 | The truck was travelling on 保安路一段, 215 m from stop 3. Its fix was 7 min 31 s old. |
| 14:48:16 | 14:44:58 | The truck was 12 m from stop 4 during its 14:40–14:45 window. The feed named the stop. Its fix was 3 min 18 s old. |

The full responses carried 56, 39, 41, 42 and 41 vehicles. The same assigned plate advanced across three independently published sites. All five fixes exceeded the display age limit on receipt. These samples would yield timetable-only previews.

The preview only shows a GPS marker for a fix at most two minutes old, within 60 metres of exactly one reviewed stop and within two minutes of its published window. A switch to a different vehicle, route conflict, stale fix, closed collection day or unmatched stop suppresses progress. Two successive fixes at adjacent visits of the same run can show how many scheduled stops remain. Each assignment has its own switch and review end date. A route with an unknown replacement vehicle falls back to its timetable. [Matcher](../crates/trash-web/static/tainan-live.js) · [Assignment controls](../data/areas.toml)

## Jiali route 6, first departure

The national register lists 089-UT as the regular vehicle for route `D72210011`. Page 15 of the city bulletin independently names that plate for the first departure. All 22 municipal visits on `佳里區-153` agree with both publications on order and start time, from 14:07–14:12 to 16:35–16:37. Garbage runs on Mondays, Tuesdays, Wednesdays, Fridays and Saturdays. Recycling follows a separate schedule. Stops 19 and 20 share a departure and arrival minute of 16:24. Their site coordinates distinguish the visits. [National operator register](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=6971490533&ddsPageID=LINEINFO) · [Bureau bulletin, page 15](https://w3fs.tainan.gov.tw/001/Upload/159/ckfile/5ab961e9-d326-45a4-8190-4832b146de55.pdf#page=15)

| Receipt in Taiwan | Vehicle fix | Jiali route evidence |
| --- | --- | --- |
| 14:36:36 | 14:29:50 | 089-UT was 18 m from stop 3 during its published 14:28–14:35 window. The observation was 6 min 46 s old when received. |
| 14:42:29 | 14:34:50 | The truck was travelling on 新生路 between visits. |
| 14:48:16 | 14:44:50 | 089-UT was 29 m from stop 5 on 中和街, 70 s before its published 14:46–14:47 window. The observation was 3 min 26 s old when received. |

These observations validate the regular assignment and sequence. Both stop matches had expired by the time the city delivered them. [City GPS](https://data.tainan.gov.tw/Resource/2c8a70d5-06f2-4353-9e92-c40d33bcd969)

## Other service-period candidates

- **Anding.** The daytime operator register identifies KET-3230 on route `D74520009`. Its 14:24:50 observation was 53 m from municipal visit 29 and 59 m from visit 28. That reading cannot establish a unique scheduled place. The same plate also has a separate evening assignment. [Daytime assignment](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=6731491957&ddsPageID=LINEINFO) · [Evening assignment](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=6611491969&ddsPageID=LINEINFO)
- **Xinshi.** A 250-UT fix was 57 m from visit 1 on route 455. The current national entry for `D74420010` lists the time and street but leaves the vehicle field empty. Its GPS address also identifies the return visit on the opposite side of the street. [Current operator register](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=6611491864&ddsPageID=LINEINFO)
- **Madou.** A 371-UT fix was 29 m from 紀安國小 at 14:19:47, near the Friday run’s published 14:20 stop. The current Friday route entry does not name the primary plate. An earlier operator listing named 371-UT as a backup for 210-UT. [Current Friday entry](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=6111145611&ddsPageID=LINEINFO)

The observations establish proximity to published visits. Measuring arrival error requires independently timestamped stop arrivals.
