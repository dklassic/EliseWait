# Taiwan Mandarin character readings

The offline search includes a pinned derivative of the Ministry of Digital Affairs’ CNS11643 character mappings and Mandarin phonetic properties. The dictionary editor can supply a reviewed phrase reading to disambiguate a polyphonic character.

**Attribution** — 數位發展部，CNS11643中文標準交換碼全字庫網站，https://www.cns11643.gov.tw. The character data is used under the Taiwan Open Government Data License, version 1.0. This project selected Unicode Han entries, joined the two tables and encoded their readings. [Dataset](https://data.gov.tw/dataset/5961) · [Publisher’s licensing and attribution](https://www.cns11643.gov.tw/pageView.jsp?ID=59&SN=&lang=en) · [OGDL 1.0](https://data.gov.tw/license)

The weekly job downloads the Unicode and phonetic ZIP distributions listed in the government catalogue, checks the licence, and runs the project's converter. The [current import record](../weekly/cns-character-readings.json) contains the source URLs, SHA-256 digests, reading count and resulting binary digest.

To reproduce the table from an extracted edition:

```sh
cargo run -q --locked -p trash-core --example import_cns -- Mapping/Unicode Properties/CNS_phonetic.txt > new-cns-readings.bin
```

Each eight-byte record contains the big-endian Unicode scalar followed by four bytes for initial, medial, final and tone. The three phonetic components store offsets from U+3100 with zero for an absent component. Tones 1–5 include neutral tone at 5. Sorted records allow binary search directly in the offline table. The crate includes this file at compile time, so build the replacement into a separate output file before replacing the existing one.
