# Taiwan Mandarin character readings

The offline search includes a pinned derivative of the Ministry of Digital Affairs’ CNS11643 character mappings and Mandarin phonetic properties. The dictionary editor can supply a reviewed phrase reading to disambiguate a polyphonic character.

**Attribution** — 數位發展部，CNS11643中文標準交換碼全字庫網站，https://www.cns11643.gov.tw. The October–November 2026 data is used under the Taiwan Open Government Data License, version 1.0. This project selected Unicode Han entries, joined the two tables and encoded their readings. [Dataset](https://data.gov.tw/dataset/5961) · [Publisher’s licensing and attribution](https://www.cns11643.gov.tw/pageView.jsp?ID=59&SN=&lang=en) · [OGDL 1.0](https://data.gov.tw/license)

| Archive | Publisher’s HTTP last-modified date | SHA-256 |
| --- | --- | --- |
| [MapingTables.zip](https://data.cns11643.gov.tw/opendata/MapingTables.zip) | 2026-10-27 | `605cadc2074cb5399bf03a268ab1f66a52384f08acb27021178c13d041cb87d2` |
| [Properties.zip](https://data.cns11643.gov.tw/opendata/Properties.zip) | 2026-11-04 | `d20fb0ee58a2602b2d9dc1f7a50ef573d33e8fbf52607bc9a30a4fdc3401fb76` |

For a deliberate data update, download these archives, record their dates and hashes, and extract them into separate directories. Regenerate the table using the offline Rust example.

```sh
cargo run -q -p trash-core --example import_cns -- Mapping/Unicode Properties/CNS_phonetic.txt > new-cns-readings.bin
```

The checked-in file holds 97,063 unique character/reading pairs covering 78,462 characters. Its SHA-256 is `c9d9df2b1424d02453e48283d353711536872a417b4321248f5e18accd5f82ad`. Each eight-byte record contains the big-endian Unicode scalar followed by four bytes for initial, medial, final and tone. The three phonetic components store offsets from U+3100 with zero for an absent component. Tones 1–5 include neutral tone at 5. Sorted records allow binary search directly in the offline table. The crate includes this file at compile time, so build the replacement into a separate output file before replacing the existing one.
