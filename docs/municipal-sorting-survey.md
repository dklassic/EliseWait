# Municipal sorting survey

The [5 December full-catalog survey and improvement plan](municipal-sorting-coverage-plan.md) covers all 1,814 individually searchable items in the deployed app. The review below records the earlier 246-entry dictionary.

Reviewed on 3 December 2026. The offline dictionary contains 246 household items in all 22 cities and counties. Each lookup gives the source, the reason for the verdict and any condition or township that changes the answer. Each municipality also has a guide for items people cannot find by name. Items and guide sections share bilingual tags. For example, the soft-fruit tag connects a guava to a municipality’s rule for edible fruit, while a mango stone carries the separate fruit-parts tag. [Item dictionary](../data/items) · [Municipal guides](../data/sorting-guides)

New Taipei now adds a municipal catalog to the shared dictionary. On 4 December 2026 the city published 970 rows. Their rules cover 218 existing nationwide item IDs and 772 additional city-specific IDs. The table below records the earlier review of the shared dictionary. [New Taipei catalog coverage](new-taipei-recycling-catalog-plan.md#implemented-coverage-on-4-december-2026)

## Coverage

The release audit checked 5,412 municipality–item combinations. In 3,696 combinations it found a municipal item rule or a matching local material rule in at least one applicable case. The remaining 1,716 use national material guidance or a nationwide take-back program. Across both groups, 99 combinations require local confirmation for every documented case. The final column includes these combinations. [Offline browser audit](../tests/municipal-verdicts-acceptance.mjs) · [National material rules](../data/national-sorting.toml)

Each row counts an item once. “Named” includes item-specific rules and items the local publication names. “Inferred” connects an item’s material or use to a municipal rule. “National” means the review found only national material guidance or a nationwide take-back program. An item with several outcomes is counted under its strongest available evidence, even if that outcome applies only in one township. “Confirm type” overlaps with the other columns.

| Municipality and official guide | Named | Inferred | National | Confirm type | Evidence reviewed |
| --- | ---: | ---: | ---: | ---: | --- |
| [Taipei City](https://dep-recycle.gov.taipei/page/recycle/index.aspx) | 193 | 37 | 16 | 0 | Bilingual item dictionary and the city’s flat and solid recycling lists. |
| [New Taipei City](https://recycle.ntpc.gov.tw/Article/Index/category16) | 192 | 12 | 42 | 0 | Searchable items and the city table of commonly confused materials. |
| [Taoyuan City](https://recycle.tyoem.gov.tw/E_Recycling_Dictionary.aspx) | 169 | 46 | 31 | 3 | Municipal recycling dictionary and material-specific collection notices. |
| [Taichung City](https://recycle.epb.taichung.gov.tw/recying/resource.asp) | 120 | 87 | 39 | 1 | Bilingual household-item table and recycling-category guides. |
| [Tainan City](https://web.tainan.gov.tw/epb/cp.aspx?n=16262) | 73 | 74 | 99 | 2 | Compulsory sorting guide, food-waste notices and instructions for intact or tempered glass. |
| [Kaohsiung City](https://recycle.ksepb.kcg.gov.tw/StaticPage/classify) | 65 | 79 | 102 | 4 | Item and material tables covering food scraps, electronics and packaging. |
| [Keelung City](https://exlaw.klcg.gov.tw/LawContent.aspx?id=GL000659) | 20 | 141 | 85 | 2 | City collection ordinance specifying cooked food scraps and recyclable materials. |
| [Hsinchu City](https://www.hccepb.gov.tw/service-03-detail.php?Fid=1306) | 142 | 80 | 24 | 1 | City sorting chart and replies to residents about mixed materials and suitcases. |
| [Chiayi City](https://www.gpes.cy.edu.tw/uploads/1569829153385ZTyBmXKM.pdf) | 68 | 86 | 92 | 9 | Municipal sorting handbook, item examples and separate clean and dirty straw rules. |
| [Yilan County](https://opendata.e-land.gov.tw/dataset/117011-2016-12-20-1482211887) | 120 | 79 | 47 | 1 | County recyclable-material inventory, food-waste list and bulky collection references. |
| [Hsinchu County](https://www.esco-reduction.com/%E8%AA%8D%E8%AD%98%E5%9B%9E%E6%94%B6/) | 106 | 83 | 57 | 5 | County-linked public recycling guide and published answers. |
| [Miaoli County](https://law.miaoli.gov.tw/GLRSNEWSOUT/LawContent.aspx?id=FL033541) | 37 | 97 | 112 | 3 | County sorting ordinance, food-waste notices and Toufen’s local recycling guide. |
| [Changhua County](https://www.chepb.gov.tw/Custom/z6Recycle.aspx) | 102 | 65 | 79 | 1 | Numbered item directory with handoff instructions and named township exceptions. |
| [Nantou County](https://www.ntepb.gov.tw/sub/news/Details.aspx?Parser=9,19,333,320,,,15730) | 59 | 119 | 68 | 6 | County collection notices and material definitions covering containers, foam and identifiable plastics. |
| [Yunlin County](https://www.ylepb.gov.tw/form/index-1.asp?Parser=3,3,24,,,,4233,1156,,,2) | 42 | 115 | 89 | 3 | County recycling standards and local instructions for Baozhong, Cihtong and Linnei. |
| [Chiayi County](https://cyepb.cyhg.gov.tw/cp.aspx?n=3992) | 39 | 76 | 131 | 11 | County sorting posters and township evidence for food scraps and household materials. |
| [Pingtung County](https://recycledpt.com/index.php/about-recycle) | 77 | 61 | 108 | 14 | County sorting tables and local collection qualifications for kitchen scraps. |
| [Taitung County](https://ttepb.taitung.gov.tw/News.aspx?n=15185&sms=13355) | 40 | 113 | 93 | 4 | County food-waste chart and furniture booking rules, with separate Taitung City instructions. |
| [Hualien County](https://www.hlepb.gov.tw/cht/index.php?article_id=317&code=list&flag=detail&ids=142) | 39 | 78 | 129 | 10 | County guide for meat, edible fruit and kitchen scraps, plus packaging and household recycling. |
| [Penghu County](https://www.penghu.gov.tw/phepb/home.jsp?act=view&dataserno=11510220004&id=52) | 42 | 80 | 124 | 6 | County food-waste exclusions and household recycling materials. |
| [Kinmen County](https://kepb.kinmen.gov.tw/News_Content.aspx?n=AD685BA70CE9DD0C&s=660F5BAE2FFCFDB9&sms=A2C62D68901B977C) | 68 | 87 | 91 | 5 | County recycling tables, including lightweight ponchos and heavy raincoats. |
| [Lienchiang County](https://www.matsu-news.gov.tw/news/article/245380) | 98 | 90 | 58 | 8 | County bureau’s updated food-waste instructions and the separate Nangan bag collection. |

## How the guide determines an answer

- **Guava.** Hualien names guava among the fruits accepted for food-waste collection. Keelung specifies cooked food scraps, so the local guide assigns raw guava to general waste. Typing 菝仔 or 拔辣 selects the same fruit in either place. [Hualien guide](../data/sorting-guides/hualien.toml) · [Keelung collection rules](https://exlaw.klcg.gov.tw/LawContent.aspx?id=GL000659)
- **Suitcases.** Changhua’s directory names eight townships and cities where a suitcase goes to recycling. Elsewhere in the county it goes to general waste. Taoyuan asks about the shell instead. An ABS or polycarbonate case needs a bulky booking. A soft fabric case has its detachable parts sorted and the fabric goes to the garbage truck. [Changhua item list](https://www.chepb.gov.tw/Custom/z6Recycle.aspx?pagen=22) · [Taoyuan suitcase notice](https://recycle.tyoem.gov.tw/A_news_Page.aspx?id=314)
- **Glass.** When the municipality gives no more specific ruling, the national guide names ordinary glassware and sheet glass as recyclable. The app asks whether a vessel is ordinary, tempered or heat-resistant. A resident with unidentified glass sees what to tell the cleaning crew. [Ministry of Environment material guide](https://hwms.moenv.gov.tw/dispPageBox/pubweb/pubwebCP.aspx?dbid=4852921145&ddsPageID=RESOURCEANDRESOURCES)

## Official inventories and remaining gaps

The inventory review covered 1,032 Taipei entries across 104 pages, 298 Taoyuan entries across 24 categories, 229 Taichung entries across 23 pages, and 262 Changhua entries across 27 pages. These are publisher entries, which can include separate conditions, materials or variants of the same object. The offline dictionary covers common items shared across Taiwan. The municipal directory link on the browse screen opens the publisher’s full listing or guidance. [Taipei](https://dep-recycle.gov.taipei/page/recycle/index.aspx) · [Taoyuan](https://recycle.tyoem.gov.tw/E_Recycling_Dictionary.aspx) · [Taichung](https://recycle.epb.taichung.gov.tw/recying/resource.asp) · [Changhua](https://www.chepb.gov.tw/Custom/z6Recycle.aspx)

The table below lists entries for which the guide could establish no concrete collection stream in that municipality. A separate handoff question can also arise for an item with a known stream, such as a recyclable aquarium requiring an appointment. Select the item for the specific reason and local contact.

| Municipality | Items requiring confirmation of type |
| --- | --- |
| Taoyuan City | Ethernet cable, Fish bones, Glass cooking pot |
| Taichung City | Glass cooking pot |
| Tainan City | Extension cord, Glass cooking pot |
| Kaohsiung City | Ethernet cable, Extension cord, Glass cooking pot, Suitcase |
| Keelung City | Ethernet cable, Extension cord |
| Hsinchu City | Glass cooking pot |
| Chiayi City | Bamboo shoot husk, Corn cob, Corn husk, Extension cord, Glass cooking pot, Pineapple crown, Pomelo peel, Shrimp shells, Sugarcane pulp |
| Yilan County | Ethernet cable |
| Hsinchu County | Ethernet cable, Extension cord, Glass cooking pot, Peanut shell, Suitcase |
| Miaoli County | Ethernet cable, Extension cord, Glass cooking pot |
| Changhua County | Ethernet cable |
| Nantou County | Corn cob, Ethernet cable, Extension cord, Glass cooking pot, Pineapple crown, Suitcase |
| Yunlin County | Glass cooking pot, Shrimp shells, Suitcase |
| Chiayi County | Corn cob, Corn husk, Crab shell, Ethernet cable, Extension cord, Glass cooking pot, Peanut shell, Rice dumpling wrapper leaf, Shrimp shells, Sugarcane pulp, Suitcase |
| Pingtung County | Animal bones, Bamboo shoot husk, Corn cob, Corn husk, Ethernet cable, Extension cord, Fish bones, Glass cooking pot, Mango stone, Pomelo peel, Rice dumpling wrapper leaf, Shrimp shells, Sugarcane pulp, Suitcase |
| Taitung County | Ethernet cable, Extension cord, Glass cooking pot, Suitcase |
| Hualien County | Crab shell, Eggshell, Ethernet cable, Extension cord, Fish bones, Glass cooking pot, Peanut shell, Pineapple crown, Shrimp shells, Suitcase |
| Penghu County | Ethernet cable, Extension cord, Fish bones, Glass cooking pot, Peanut shell, Suitcase |
| Kinmen County | Extension cord, Glass cooking pot, Peanut shell, Pineapple crown, Suitcase |
| Lienchiang County | Bamboo shoot husk, Corn cob, Corn husk, Ethernet cable, Extension cord, Glass cooking pot, Peanut shell, Pineapple crown |
