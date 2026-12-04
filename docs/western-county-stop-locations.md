# Pingtung and Miaoli scheduled-stop map references

On 4 December 2026, 78 of Pingtung’s 557 scheduled visits and 59 of Miaoli’s 469 visits had an independently verified county house-number reference. All 1,026 pre-existing visit identifiers, printed locations, schedules and material weekdays were retained. Each preview credits both the source timetable and the county register. [Pingtung County register](https://data.gov.tw/dataset/170847) · [Miaoli County register](https://data.gov.tw/dataset/178083) · [Open Government Data License 1.0](https://data.gov.tw/license)

| County | Mapped scheduled visits by township | Printed side |
| --- | --- | --- |
| Pingtung | Pingtung City 30, Nanzhou 19, Gaoshu 13, Jiuru 4, Jiadong 4, Liuqiu 4, Zhutian 2, Chaozhou 2 | 11 in front |
| Miaoli | Zhunan 48, Tongxiao 9, Zhuolan 2 | 6 in front, 1 beside |

The 78 Pingtung visits use 77 distinct township/address labels. Miaoli’s 59 visits have 59 distinct labels. Liuqiu’s scheduled 17:00 pickup at 三民路104號前 is in front of the house. Zhunan’s 17:00 pickup at 維新路116號旁 is beside the house. For both, the map labels the reference house and the walking destination uses the full printed pickup location. Dashed lines connect successive mapped timetable entries as scheduled stop order. The evidence here concerns addresses and schedules. [Pingtung township timetable directory](https://www.ptepb.gov.tw/News9.aspx?CategorySN=2249&n=6B27569C255F6B27) · [Miaoli operator directory](https://happy-resources.mlepb-aetc.tw/page/about/index.aspx?kind=1363&lang=TW)

## Reproduction and weekly refresh

Match the timetable’s stated township and complete house address against one county record. Preserve the sub-number, lane, alley and any printed village or neighbourhood. Full-width digits and numbered road sections are normalized. Unresolved intersections, ranges, multiple places, combined directions and duplicate houses remain unpinned. Convert the registers’ TWD97 TM2 central meridian 121° to WGS84, then check the coordinate against the named township, including offshore Liuqiu. The indices store each source URL, SHA-256 and dates. [Address schema](https://schema.nat.gov.tw/lists/161) · [NLSC township boundaries](https://data.gov.tw/dataset/7441) · [Crosswalk](../scripts/western_house_numbers.py)

The weekly address-register phase checks the national catalogue for a single licensed county CSV, validates the publisher, rebuilds these two reference indices and applies them to the existing timetable snapshots. For Miaoli, each half-year receives a new dataset identifier. Once the next half-year has ended, use the national catalogue’s machine-readable dataset list to discover the latest edition, then verify it against the county and its registered download host. A failed or substantially smaller candidate preserves the previous published data. [National catalogue API documentation](https://data.gov.tw/m2m) · [Weekly refresh implementation](../scripts/weekly_reference.py)

To reproduce the reviewed Pingtung edition, download the CSV from the `resource` URL in the checked-in index and use that index as the release metadata. The builder verifies its SHA-256 before matching.

```sh
uv run --script scripts/western_house_numbers.py pingtung /path/to/register.csv --release data/stop-locations/pingtung.json
cargo run --locked -p trash-data -- apply-locations pingtung-reviewed-stop-schedule
cargo run --locked -p trash-data -- build-catalog
```

Kouhu Township in Yunlin publishes five route timetables. Its current linked edition supplies weekday-specific stop minutes. An earlier 2023 edition printed coordinates, but the current table omits those columns. The existing Kouhu calendar links the township’s current timetable. The national open-data directory review found no corresponding current geocoded stop download for these western counties. The countywide Yunlin app remains available for residents. [Kouhu Township’s current route publication](https://kouhu.yunlin.gov.tw/News_Content.aspx?n=22590&s=548551) · [Yunlin county app](https://linnei.yunlin.gov.tw/News_Content.aspx?n=5564&s=268163) · [National dataset directory](https://data.gov.tw/dataset/6564)
