# Ministry route diagram review, 4 December 2026

The Ministry directory listed 4,102 route IDs across 22 jurisdictions. The archive contains 4,072 diagram documents. Each saved document matched its receipt’s SHA-256 digest and its own Ministry route link. Of these, 4,044 diagrams contributed 131,033 searchable stop cards. A card records the operator’s published location and any printed timetable clock. One location may have several visits. Material calendars and truck observations use separate sources. [Ministry directory](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=ROUTE) · [Release coverage](https://elise-wait.chosenconcept.workers.dev/data/truck-coverage.json)

| Jurisdiction | Directory route IDs | Saved diagrams | Diagrams with resident stops | Stop cards |
| --- | ---: | ---: | ---: | ---: |
| New Taipei City | 649 | 649 | 649 | 26,670 |
| Taipei City | 188 | 188 | 188 | 4,012 |
| Taoyuan City | 268 | 268 | 268 | 5,347 |
| Taichung City | 452 | 450 | 450 | 19,837 |
| Tainan City | 370 | 370 | 370 | 14,186 |
| Kaohsiung City | 386 | 385 | 385 | 19,943 |
| Yilan County | 91 | 91 | 91 | 1,589 |
| Hsinchu County | 143 | 143 | 143 | 2,492 |
| Miaoli County | 145 | 145 | 144 | 3,917 |
| Changhua County | 311 | 301 | 300 | 8,803 |
| Nantou County | 105 | 99 | 95 | 3,668 |
| Yunlin County | 157 | 157 | 155 | 2,634 |
| Chiayi County | 155 | 144 | 144 | 2,532 |
| Pingtung County | 220 | 220 | 209 | 4,675 |
| Taitung County | 80 | 80 | 77 | 444 |
| Hualien County | 81 | 81 | 81 | 2,586 |
| Penghu County | 24 | 24 | 24 | 870 |
| Keelung City | 63 | 63 | 59 | 1,876 |
| Hsinchu City | 139 | 139 | 139 | 3,393 |
| Chiayi City | 39 | 39 | 38 | 980 |
| Kinmen County | 23 | 23 | 22 | 417 |
| Lienchiang County | 13 | 13 | 13 | 162 |

## Routes without resident stop cards

| Observed outcome | Route IDs |
| --- | ---: |
| Public diagram request redirected before a diagram was returned | 30 |
| Route exclusively serves institutions or other restricted groups | 16 |
| Self-linked Ministry diagram template has entirely blank route fields and an empty stop list | 5 |
| Published entries do not identify individual household pickup locations | 4 |
| Directory and diagram disagree on the run name | 2 |
| Conflicting route or stop identity prevents an individual pickup match | 1 |

Two route names conflicted. Miaoli’s K35720006 directory calls the run 第五清運區(夜間) and its diagram says 第五清運區(日間). Changhua’s N50410011 directory lists 安東村長安巷 and its diagram says 1永興巷55弄口. Both keep an official source link. In Pingtung, all route fields and stops were blank for Hengchun IDs `6851492040`, `6731492052`, `6611492064`, `6471492183` and Chaozhou ID `6471476789`. Ten other diagrams printed repeated stop numbers with distinct stop-card IDs. Their individual cards retain those published numbers. [Miaoli diagram](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEPIC&dbid=6351454692) · [Changhua diagram](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEPIC&dbid=6971460732)

On December 4, complete single-page material timetables for Tanzi B42710002 and Yanchao E82420001 matched 32 and 27 independent diagram cards, respectively. Tanzi prints number 1 at 07:00 for both 興華一路243號對面 and 潭興路二段332巷30弄2-1號(石牌公園旁公墓). The two places have separate card IDs. Each lists Monday, Tuesday, Thursday, Friday and Saturday for garbage, food and recycling. The app shows the confirmed material days and preserves the notice that travel order is unconfirmed. [Tanzi timetable](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6471458585) · [Yanchao timetable](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6971473739)

The public diagram request returned HTTP 302 for the following directory IDs. The city, district and route search retains the official Ministry timetable link for each ID. A separately verified timetable can supply stop rows for those routes. The collector did not request individual stop detail pages for this edition.

| Jurisdiction | Redirected route IDs |
| --- | --- |
| Taichung City | `6351457397`, `6351457492` |
| Kaohsiung City | `6971474739` |
| Changhua County | `6091461120`, `6231462106`, `6351462099`, `6471462087`, `6471462182`, `6591462075`, `6591462170`, `6611462168`, `6731462156`, `6971461132` |
| Nantou County | `6091463425`, `6091464025`, `6111463413`, `6231463506`, `6851464049`, `6971464037` |
| Chiayi County | `6111465213`, `6111488217`, `6231465201`, `6231488205`, `6471465182`, `6591465170`, `6591488174`, `6591488279`, `6611488162`, `6851488243`, `6971488231` |

The offline importer validates the route ID, township, city, digest and byte count when present. Each regional source file retains the canonical diagram URL, check date, checksum and original stop-card ID. The app keeps independently reviewed material details on matching stops. [Offline importer](../scripts/import-route-diagrams.py) · [Regional source files](../data/collection-route-diagrams)
