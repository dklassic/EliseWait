# Kinmen and Lienchiang pickup timetables

Reviewed 4 December 2026. Kinmen has 415 scheduled visits on 21 selected routes. Lienchiang has 77 timed visits on six selected routes, plus two older Beigan stop links that open the notice about the revised timetable. All 160 previously published stop identifiers still resolve. These figures count visits by route and stop sequence. Actual arrival and street-by-street vehicle paths require separate evidence. [Ministry route directory](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=ROUTE) · [Reuse declaration](https://www.moenv.gov.tw/announcement/publicdeclare/913.html)

## Kinmen

| Township | Timed visits |
| --- | ---: |
| Jinning 金寧鄉 | 156 |
| Jincheng 金城鎮 | 98 |
| Lieyu 烈嶼鄉 | 58 |
| Jinsha 金沙鎮 | 52 |
| Jinhu 金湖鎮 | 49 |
| Wuqiu 烏坵鄉 | 2 |

The 15 added route publications contribute 320 visits. Each route retains its own ordered sequence, time and material weekdays, including different recycling days. All pages of the long Jinning route were reviewed. Two depot entries, a military facility and a prison were excluded from the added public stops. Four Lieyu street segments carry their published passage times. Wuqiu’s second directory entry repeats its previously listed stops, minutes and weekdays. The county describes its residential collection days, while Jinhu Township also publishes historical route sheets. [County collection service](https://kepb.kinmen.gov.tw/cp.aspx?n=C219D4DEF1A9AB4F) · [Jinhu Township schedules](https://kinhu.kinmen.gov.tw/news.aspx?n=2694357aabb88dca&sms=4fefd09995c4bb81) · [Jinhu West route and its recycling days](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6231475408)

Kinmen Civil Affairs’ 33,169-record release provides 47 house-number map references. Nineteen labels name a house directly. Another 28 specify the pickup side, including 22 in front, five beside and one behind the house. The source match requires one township/address and one distinct village/coordinate result. Coordinates are transformed from TWD97 TM2 zone 119 (EPSG:3825) into WGS84, then checked against the named township boundary. The preview preserves the original location description. Walking directions for 成功48-4號後方 at 18:31 use that full text, and the marker identifies the reference house. The Ministry’s route diagrams establish stop order. [Kinmen open house-number register and licence](https://data.gov.tw/dataset/171571) · [Government address schema](https://schema.nat.gov.tw/lists/161)

## Lienchiang

Seven added Nangan evening coastal stops have a single named public place, including 介壽公車總站 at 20:10. The Xiju entries 6231441702 and 6091441726 publish the same 14 rows. The app uses the first edition for seven identifiable public stops, including 青帆碼頭 at 09:10. Three Xiju entries name a locality. Their preview labels the time accordingly. Unnamed numbered stations, compound locations and institutional routes stay outside the added scope. [County timetable hub](https://www.matsuerb.gov.tw/chhtml/news/4) · [Nangan coastal route](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6851441645) · [Xiju timetable](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6231441702)

Juguang Township announced Friday closure and Sunday service from 1 July 2023. Both the Dongju and Xiju stop tables list Friday and omit Sunday. The stop previews use their common Monday–Thursday and Saturday service days. Sunday stop minutes remain unconfirmed. [Township service change](https://www.chukuang.gov.tw/chhtml/Detail/2569?mcid=85846)

In April 2026 the county newspaper reported Beigan Township’s revised **departure** times. Ten existing Ministry landmarks could be matched, including four changed departures. 塘岐村復興路口 moves from 19:24 to 19:23, 上村 from 19:35 to 19:33, 坂里村 from 19:45 to 19:38 and 白沙村 from 19:50 to 19:45. Existing shared links retain their identifiers and display the current departure. The old unnamed 定點回收站 and the differing village labels 后沃村 / 后澳村 have no verified time crosswalk. Their existing links open the published revision. The added garage and military stop in the article have no Ministry visit crosswalk. [Township announcement reported by Matsu Daily](https://www.matsu-news.gov.tw/news/article/240609) · [Beigan Ministry timetable](https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=6471441683)

## Reproduce the snapshots

Store each reviewed Ministry page listed in the two source registries as `ROUTE.html`, and additional pages as `ROUTE-2.html`, in a local directory. The importer checks the expected county, township, route, edition and pagination, and records each route’s source digest. Its explicit island crosswalk identifies excluded stops, localities, segments, superseded times and material-day corrections. [Registry](../data/sources.toml) · [Island crosswalk](../scripts/island_timetables.py)

The weekly address job checks Kinmen Civil Affairs’ JSON house-number register and rebuilds the exact township/address matches against the local snapshot. If the county download is unavailable, it checks the national quality service’s copy of the same JSON distribution. The point index records the transport, raw and content hashes, catalogue revision and six township counts. The importer preserves reviewed visit identities and citations and flags a lost or ambiguous existing address for review. [County register](https://data.gov.tw/dataset/171571)

To reproduce accepted pins offline, download the house-number JSON listed in the county catalogue. The coordinate builder verifies it against the accepted release and reads stop labels from the local snapshot. When revising the route edition, first import the reviewed pages, rebuild the point index against those stop labels, then import again. Use the timestamp of the actual review for a new edition.

```sh
uv run --python 3.12 --script scripts/build-kinmen-stop-locations.py /path/to/kinmen-house-numbers.json
python3 scripts/import-reviewed-routes.py /path/to/reviewed-pages \
  --source kinmen-reviewed-stop-schedule --source lienchiang-reviewed-stop-schedule \
  --reviewed-at 2026-12-04T17:04:00+08:00
cargo run --locked -p trash-data -- build-catalog
scripts/build-web.sh
node --test tests/island-pickup-browser.test.mjs
```
