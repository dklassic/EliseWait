# Four Kaohsiung district timetables

On December 4, 2026, the app added 196 resident-facing timetable entries across the four districts outside Kaohsiung’s 36 city CSV releases. Every entry links its publisher. Coordinates and live progress remain unavailable for these entries.

| District | What a resident can look up |
| --- | --- |
| Shanlin (杉林區) | 79 named entries on the three Ministry routes. The tables list 36, 22 and 25 rows. Four entries on route 2 give only a surname or an unqualified lane number. They are excluded. Every route contains a backwards clock jump, including two apparent starts at 16:20 on route 3. Each retained location keeps its own printed time and material-specific weekdays. A single vehicle path or movement order cannot be established. The city CSV labeled Shanlin contains South Fongshan records. [Route 1](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=6111474915&ddsPageID=LINEINFO) · [Route 2](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=6091474927&ddsPageID=LINEINFO) · [Route 3](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=6971474939&ddsPageID=LINEINFO) |
| Taoyuan (桃源區) | The operator’s November 11, 2025 workbook names 17 fixed sites and 87 curbside locations in eight villages. Its columns specify the **earliest** time on Monday, Wednesday and Friday for garbage and recycling. Twelve rows have an empty Wednesday cell. The other 92 serve all three days. The sheet does not publish a vehicle, run identifier or drive order. Town hall is at 14:00 on the district sheet and 15:00 on the Ministry summary, so the app uses the operator’s sheet. [District notice and workbook](https://tauyuan.kcg.gov.tw/News_Content.aspx?n=7798FAE536E46054&s=92311934BB33DB9E&sms=6AA55A85D10DF9F8) |
| Namasia (那瑪夏區) | Three Ministry timetables publish 19 entries. Eleven named locality visits remain after removing three depot starts and five schools or public offices on the institution and community-outskirts run. That Monday morning route lists five community locations. The other two runs have two and four named localities with their respective weekday flags. The time applies at locality level. [Daka route](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=6351474991&ddsPageID=LINEINFO) · [Monday route](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=6231475008&ddsPageID=LINEINFO) · [Maya–Nansalu route](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=6111475010&ddsPageID=LINEINFO) |
| Maolin (茂林區) | One named itinerary from the representative council to the tourism entrance. The operator gives **one window for the whole route**, Monday, Wednesday and Friday. April–October runs 16:00–19:00. November–March runs 15:00–18:00. The app shows only the applicable seasonal entry on a selected date. The district’s timed individual-stop attachment is explicitly dated April–November 2021. The Ministry’s three village-to-village entries omit the seasonal distinction. [District service, itinerary and dated attachments](https://maolin.kcg.gov.tw/Content_List.aspx?n=94B7354EE1023163) |

## Reproducing the review

Save the six linked Ministry **LINEINFO** pages in a local directory under their route IDs (e.g. `E84620001.html`). Save the unmodified Taoyuan XLSX as `taoyuan.xlsx` and the Maolin district service page as `maolin.html`. Run the following commands from the repository root.

```sh
python3 scripts/import-kaohsiung-townships.py REVIEW_DIRECTORY --reviewed 2026-12-04
cargo run --locked -p trash-data -- build-catalog
cargo run --locked -p trash-data -- validate
```

The offline importer updates the reviewed district file and the combined Kaohsiung snapshot under the weekly refresh lock. Each input carries its URL, SHA-256, publisher, terms and editorial review date. Weekly city CSV refreshes incorporate that local edition without downloading the manually reviewed sources. The combined snapshot preserves the 36 city members’ existing identifiers and distinguishes district publications in `reviewed_sources`. [Reviewed edition](../data/reviewed-stops/kaohsiung.json)
