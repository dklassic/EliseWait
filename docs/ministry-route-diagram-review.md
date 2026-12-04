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

The public diagram request returned HTTP 302 for the following directory IDs. The city, district and route search retains the official Ministry timetable link for each ID. A separately verified timetable can supply stop rows for those routes. The collector did not request individual stop detail pages for this edition.

| Jurisdiction | Redirected route IDs |
| --- | --- |
| Taichung City | `6351457397`, `6351457492` |
| Kaohsiung City | `6971474739` |
| Changhua County | `6091461120`, `6231462106`, `6351462099`, `6471462087`, `6471462182`, `6591462075`, `6591462170`, `6611462168`, `6731462156`, `6971461132` |
| Nantou County | `6091463425`, `6091464025`, `6111463413`, `6231463506`, `6851464049`, `6971464037` |
| Chiayi County | `6111465213`, `6111488217`, `6231465201`, `6231488205`, `6471465182`, `6591465170`, `6591488174`, `6591488279`, `6611488162`, `6851488243`, `6971488231` |

The offline importer validates the route ID, township, city, digest and byte count when present. Each regional source file retains the canonical diagram URL, check date, checksum and original stop-card ID. The app keeps independently reviewed material details on matching stops. [Offline importer](../scripts/import-route-diagrams.py) · [Regional source files](../data/collection-route-diagrams)

## Material weekdays on routes with repeated stop numbers

The ten diagrams with repeated stop numbers each had a complete, independently published one-page material timetable on 4 December. Every one of the 365 rows matched a unique diagram card by printed number, full address and clock. Nine route tables also agreed with their diagram’s presentation order. A resident can select each card and read the service weekdays printed for that individual location. The truck’s travel order remains unconfirmed. The certificate stores checksums and review dates for both publications. A visible link to another numbered timetable page prevents single-page certification. [Dated certificates](../data/collection-route-repeated-weekdays.json) · [Offline verifier](../scripts/ministry_repeated_weekdays.py)

| Municipality and district | Published run | Confirmed cards | Garbage service | Food service | Recycling service |
| --- | --- | ---: | ---: | ---: | ---: |
| Taichung 潭子區 | [B42710002 · KED-3336](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6471458585) | 32 | 32 | 32 | 32 |
| Taichung 潭子區 | [B42710004 · 046Q3](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6351458597) | 44 | 44 | 44 | 44 |
| Taichung 潭子區 | [B42710006 · 042Q3](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6111458616) | 47 | 47 | 47 | 47 |
| Taichung 潭子區 | [B42710013 · KEE6309](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6971458630) | 40 | 40 | 40 | 40 |
| Taichung 潭子區 | [B42720005 · 047Q3](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6231458604) | 36 | 36 | 36 | 36 |
| Taichung 潭子區 | [B42720009 · KEE6302](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6091458628) | 28 | 28 | 28 | 28 |
| Kaohsiung 小港區 | [E81220006 · 小港六區](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6351472991) | 48 | 48 | 48 | 48 |
| Kaohsiung 燕巢區 | [E82420001 · 第一責任區](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6971473739) | 27 | 27 | 27 | 27 |
| Changhua 鹿港鎮 | [N50520013 · 7號車清運路線G路線1](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6471460782) | 48 | 48 | 48 | 48 |
| Pingtung 里港鄉 | [T90520008 · 土庫 瀰力](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6091476127) | 15 | 15 | 0 | 15 |

On Tanzi B42710013, the timetable prints the two 07:00 number-one stops in the opposite order to the diagram. 大豐路三段40號 and 得天街33號 retain their individual address, clock, card ID and material days. Other repeated numbers on this run also change places between the two publications. The app preserves both named visits and leaves travel order unconfirmed. [Route timetable](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6971458630) · [Route diagram](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEPIC&dbid=6971458630)

The three service columns count cards with at least one published weekday for that material. Ligang’s 15 stops list food collection as 無. Tanzi B42710002 prints number 1 at 07:00 for both 興華一路243號對面 and 潭興路二段332巷30弄2-1號(石牌公園旁公墓). Their separate cards each list Monday, Tuesday, Thursday, Friday and Saturday for all three materials. [Ligang timetable](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6091476127) · [Tanzi timetable](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6471458585)

## Nationwide material timetables checked on 4 and 5 December

The nationwide sweep read public Ministry route timetables from 22:17 on December 4 through 00:58 on December 5, Taiwan time. Its 5,284 requests returned 5,280 HTTP 200 responses and four redirects. The final edition authenticates 5,242 ordinary timetable pages. The review accounted for every linked timetable page on 4,081 routes with unique printed stop numbers. Of these, 4,068 routes contain 136,861 named rows with a printed clock and entries in all three material-weekday columns. The app checks the stop identity and any local operator corrections before displaying the material days. [Ministry route directory](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=ROUTE) · [Example of a multi-page Ministry timetable](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6591465170)

Residents can see material calendars for **135,595 Ministry stop entries**. Of these, 128,543 have a diagram and matching route timetable, 7,030 rely on a route timetable alone, and 22 have an individually checked stop timetable. The 365 cards with repeated numbers are included. In Lugu, the printed timetables for three routes include seven trips back to the same cleaning-team depot. The preview skips those returns and preserves the printed numbers on the intervening public pickups. [Coverage by jurisdiction](https://elise-wait.chosenconcept.workers.dev/data/truck-coverage.json) · [Lugu route timetable](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6091464025)

| Taiwan observation date of the retained ordinary source | Routes with named material rows | Rows |
| --- | ---: | ---: |
| 2026-12-03, previously archived | 580 | 12,299 |
| 2026-12-04 | 2,668 | 53,763 |
| 2026-12-05 | 820 | 70,799 |

| Outcome outside the ordinary named-row total | Directory route IDs |
| --- | --- |
| 10 repeated-number timetables were independently matched to 365 official stop cards. Each is a complete single page. | `6971473739`, `6471458585`, `6351458597`, `6091476127`, `6231458604`, `6111458616`, `6351472991`, `6091458628`, `6971458630`, `6471460782` |
| 5 self-linked forms returned HTTP 200 with all route fields blank and no pickup rows. | `6851492040`, `6731492052`, `6611492064`, `6471492183`, `6471476789` |
| 4 timetable requests returned HTTP 302. | `6111463413`, `6091463425`, `6091461120`, `6971461132` |
| 2 route names disagreed with the published directory. | `6351454692`, `6971460732` |
| 5 complete ordinary timetables left one or more material-weekday columns blank on every row. | `6091463625`, `6111463613`, `6351463594`, `6611466463`, `6971456135` |
| 8 complete ordinary timetables contained only itinerary segments or disposal facilities. | `6091463920`, `6091477127`, `6091478127`, `6111463918`, `6231479703`, `6351465194`, `6611478165`, `6851478141` |

Where a timetable was blank, redirected, or gave a conflicting run name, residents can open the Ministry listing to check for an update. [Yanchao repeated-number timetable](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6971473739) · [Hengchun blank form](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6851492040) · [Tongxiao timetable](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6351454692) · [Changhua timetable](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6971460732)
