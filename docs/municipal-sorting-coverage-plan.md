# Where municipal sorting answers fall short

On **5 December 2026**, **19,997 of 39,908 item–municipality pairs (50.1%)** gave residents only the standard instruction to confirm the material and handoff with the cleaning team. Another **8,270 (20.7%)** had nationwide guidance as their strongest evidence. Together, **28,267 pairs (70.8%)** lacked a municipal rule for the item or its material. A nationwide take-back instruction can still give a resident a complete answer. The first priority is the 19,997 lookups that give them no sorting decision. [Filterable item inventory](../outputs/municipal-sorting-survey-20261205/municipal-sorting-coverage.xlsx)

## Results after implementation

We reran the same 39,908 lookups on 5 December using the locally built application. **1,011 of the original 19,997 ask-only pairs gained sourced guidance.** Municipal sources supplied 260 of those answers and nationwide sources supplied 751. Another 118 pairs with nationwide answers gained municipal evidence. No pair moved to a weaker evidence tier.

| Strongest evidence before selecting a locality or condition | Survey baseline | Updated build |
| --- | ---: | ---: |
| Generic confirmation | 19,997 | 18,986 |
| Nationwide guidance | 8,270 | 8,903 |
| Municipal material rule | 6,124 | 6,301 |
| Municipal item rule | 5,517 | 5,718 |

**285 of the 287 priority pairs were addressed.** Individual lookups now use the applicable group evidence in 91 of 93 cases. All 160 cases that buried municipal instructions under generic confirmation now lead with those instructions. All 35 primary English placeholders and all 222 source-language flags are gone. The Changhua and Taichung translations follow the original publisher wording and preserve township and quantity differences.

The unresolved group leads are Changhua’s kitchen grater and Kinmen’s bronze object. Changhua’s entry establishes township rules for vegetable peelers. Kinmen’s entry describes bare copper wire and scrap copper. Neither publication establishes the requested item’s route. [Changhua directory](https://www.chepb.gov.tw/Custom/z6Recycle.aspx) · [Reviewed municipal scope decisions](../data/rule-scope-reviews.json)

Of the 18,986 pairs still counted under generic confirmation, **123 now offer a material or type choice** that opens a sourced answer in the same locality and language. A bulb search, for example, can lead directly to the local answer for a tungsten or LED bulb. The evidence totals credit a sorting decision only when there is evidence for the selected object itself. [Reviewed type choices](../data/item-variants.toml)

For unresolved lookups, the card also offers the verified local cleaning-team phone when the resident has selected one of 307 covered districts and townships across 19 municipalities. Countywide lookups can open the location picker. Where the directory has no verified local number, the card retains the national recycling helpline. These contact improvements leave the evidence counts above intact. [Ministry cleaning-team directory](https://data.gov.tw/dataset/6360)

Some changes affect the actual handoff even when the tier stays the same. Toufen sends a small quantity of cat litter for landfill treatment via the recycling truck, and Penghu now gives separate answers for books and foam trays. For an empty aerosol can, Chiayi County specifies a separate labelled bag and a recycling-crew handoff. Hualien directs the resident to their township’s collection procedure. Both counties distinguish cans that still contain product. [Toufen guide](https://www.toufen.gov.tw/News_Content.aspx?n=4927&s=746642) · [Penghu sorting guide](../data/sorting-guides/penghu.toml) · [Chiayi County illustrated guides](https://cyepb.cyhg.gov.tw/cp.aspx?n=3992) · [Hualien county notice](https://www.hlepb.gov.tw/cht/index.php?article_id=5129&code=list&flag=detail&ids=38)

## What the baseline figures measure

We queried the app’s browser resolver for 1,814 searchable individual items in each of Taiwan’s 22 cities and counties, at the Taiwan civil date above, before selecting a district, village or item condition. The deployed sorting assets and a build of main revision `c2cf0c3` produced identical survey results. All 39,908 queries returned at least one candidate. The 474 headings that lead residents to individual items are excluded from the denominator. The [earlier survey](municipal-sorting-survey.md) covered 5,412 pairs from the original dictionary. [Audited revision](https://github.com/dklassic/EliseWait/commit/c2cf0c3de2c964515758f08b158d87c3ce987bbf)

Each pair is counted once using its strongest evidence. **Ask only** means every branch has the generic confirmation and lacks supporting item evidence. **National** includes nationwide rules that name the item. **Local material** means a municipal guide supports an inference for that item. **Local item** includes a municipal directory entry, a listed or authored item rule, or a reviewed rule for a qualified variant. Local evidence can appear beneath a generic first instruction. Another city’s examples and photos do not count toward these totals.

| Municipality | Ask only | National | Local material | Local item | Ask only + national |
| --- | ---: | ---: | ---: | ---: | ---: |
| Penghu County | 997 | 512 | 250 | 55 | 1,509 |
| Chiayi County | 995 | 503 | 258 | 58 | 1,498 |
| Hualien County | 999 | 495 | 268 | 52 | 1,494 |
| Miaoli County | 987 | 481 | 289 | 57 | 1,468 |
| Chiayi City | 987 | 440 | 286 | 101 | 1,427 |
| Pingtung County | 978 | 444 | 183 | 209 | 1,422 |
| Tainan City | 979 | 430 | 286 | 119 | 1,409 |
| Yunlin County | 1,002 | 402 | 347 | 63 | 1,404 |
| Kaohsiung City | 958 | 436 | 267 | 153 | 1,394 |
| Taitung County | 995 | 397 | 364 | 58 | 1,392 |
| Hsinchu County | 990 | 393 | 292 | 139 | 1,383 |
| Kinmen County | 968 | 383 | 330 | 133 | 1,351 |
| Nantou County | 1,001 | 342 | 389 | 82 | 1,343 |
| Hsinchu City | 978 | 353 | 282 | 201 | 1,331 |
| Keelung City | 969 | 346 | 461 | 38 | 1,315 |
| Lienchiang County | 976 | 321 | 385 | 132 | 1,297 |
| Yilan County | 905 | 311 | 262 | 336 | 1,216 |
| Changhua County | 845 | 355 | 235 | 379 | 1,200 |
| Taichung City | 899 | 295 | 290 | 330 | 1,194 |
| Taoyuan City | 858 | 285 | 235 | 436 | 1,143 |
| New Taipei City | 363 | 196 | 49 | 1,206 | 559 |
| Taipei City | 368 | 150 | 116 | 1,180 | 518 |
| **Total** | **19,997** | **8,270** | **6,124** | **5,517** | **28,267** |

The four evidence columns measure what is available somewhere in the returned choices. In **819 additional pairs**, one branch has local evidence and another has only nationwide guidance or the generic confirmation. A township choice can reveal either branch. These pairs belong in the follow-up checks even when their best-evidence column stays the same. The figures describe catalog coverage. Each item has equal weight, and the survey does not estimate search frequency.

## First review batches

The workbook’s **Review queue** identifies 287 distinct pairs across the three queues below. We also checked the English and Traditional Chinese cards for Changhua’s aluminum window, Tainan’s porcelain pot and Taichung’s broken brick.

| Order | Evidence already available | Edit and acceptance check |
| --- | --- | --- |
| 1. Connect individual items to published group entries | **93 ask-only pairs**, covering 75 items in 16 municipalities, have a parent group with an active entry in the **same** municipality. Changhua names *ho fun* in row 230 and gives a blue cooked-food bin. Row 96 treats the screen and frame of an aluminum window separately. Both individual lookups only say to ask. [Changhua noodles](https://www.chepb.gov.tw/Custom/z6Recycle.aspx?pagen=23) · [Changhua windows](https://www.chepb.gov.tw/Custom/z6Recycle.aspx?pagen=10) | Review all 93 against the original row. When it covers every child, approve the edition in the shared split. When it covers a subset or a condition, use a qualified local rule. Start with the two Changhua items. The child should show the applicable bin or both component handoffs in Chinese and English. Record the missing qualifier for each deferred match. [Split approvals](../data/shared-item-splits.json) · [Source-matching logic](../scripts/shared_items.py) |
| 2. Put an existing local instruction first | **160 pairs** have at least one branch that leads with generic confirmation despite different municipal instructions below. **149** return a single candidate. Tainan’s porcelain-pot card does this even though the cited Q&A describes wrapping a **ceramic or porcelain flowerpot** and handing it to the recycling truck for treatment. [Tainan Q&A, page 3](https://w3fs.tainan.gov.tw/Download.ashx?n=5Z6D5Zy%2B5YiG6aGe5rCR55y%2B5ZWP6IiH562UICgyKS5wZGY%3D&u=LzAwMS9VcGxvYWQvMTU5L3JlbGZpbGUvMTc0NzcvNjAzNC9hZmM3YjkzNy0yYzhjLTQ4MDYtYWY1ZC04MDJlMzUwMWU4MmEucGRm#page=3) | Start with single-candidate cards. Check the physical object, encode the published classification and receiving service independently, then verify the first instruction and action button. Tainan’s example needs the flowerpot qualification and the recycling-truck handoff for a nonrecyclable object. When the source gives only an exclusion, lead with that fact and identify the remaining question. [Rule resolver](../crates/trash-core/src/rules.rs) · [Item card](../crates/trash-web/static/app.js) |
| 3. Restore missing English instructions | **35 pairs** have a branch whose primary English instruction merely refers readers to the local authority. **16** have a single result. The broader source-language flag appears in 222 pairs in Taichung and Changhua. Taichung’s broken-brick entry already distinguishes small and large quantities in Chinese. [Taichung directory, page 14](https://recycle.epb.taichung.gov.tw/recying/resource.asp?Page=14) | Translate the 35 primary placeholders first, including quantity, preparation, receiving service and booking where published. Review the remaining source-language flags for untranslated detail. Verify that changing language preserves the same condition and next action. [Municipal catalog importer](../scripts/municipal_item_catalog.py) |

## Expand the local evidence

**Review physical characteristics once, then apply each municipality’s published rule.** Of the 19,997 ask-only pairs, **19,354 (96.8%)** involve items whose tags match no national or municipal guide’s class rule anywhere. The catalog has **27 items** that say to ask in all 22 municipalities and **776** that do so in at least 20. Examples range from mushrooms tagged simply as food to generic cups, light bulbs and paint. A group entry is available somewhere for every one of the 27, covering 35 of their 594 pairs. First review those 35. For other municipalities, identify the distinguishing fact a resident can supply, such as cooked versus uncooked food, container material, or bulb type. Reuse that fact only where a published rule covers it. [Shared item characteristics](../data/shared-item-tags.toml) · [Municipal material rules](../data/sorting-guides)

Electronics (2,903 ask-only pairs), household equipment (2,656) and plastics (2,537) offer the largest tag-based research queues. Items can have several tags, so these counts overlap. Check broad local answers too. Penghu’s single guide paragraph on clean foam, containers and wastepaper appears as a material inference for 62 items, including books and polystyrene cake boxes. Start by splitting the sourced preparation advice by material wherever the publication supports a distinction. A clear national return route can stay in place until a local publication adds a different or more useful handoff. [Penghu guide](../data/sorting-guides/penghu.toml) · [National guidance](../data/national-sorting.toml)

Use these source-backed cases for the next municipal research batch. They cover several of the largest gaps and give reviewers a neighboring locality or closely related item to test.

| Where and what to look up | Current answer | Specific improvement to verify |
| --- | --- | --- |
| Chiayi County and Hualien County · insecticide aerosol can | Ask only in both | Chiayi’s illustrated guides identify the can and specify separate bagging, labeling and recycling-truck handoff for an empty pressure container. Hualien specifies the empty-container condition and directs residents to their township’s announced handoff. Show the difference when switching county. [Chiayi County posters](https://cyepb.cyhg.gov.tw/cp.aspx?n=3992) · [Hualien bureau notice](https://www.hlepb.gov.tw/cht/index.php?article_id=5129&code=list&flag=detail&ids=38) |
| Miaoli County · Ethernet cable, extension cord and mouse pad | National guidance for the cables. Ask only for the mouse pad. | Toufen’s guide sends the network cable and mouse pad to the garbage truck. It accepts extension cords through the recycling truck or an electronics retailer. Add a Toufen choice and test a second Miaoli township to catch accidental countywide coverage. [Toufen cleaning-team guide, page 5](https://www.toufen.gov.tw/News_Content.aspx?n=4927&s=746642) |
| Penghu County · used cooking oil | Nationwide oil guidance | Magong’s cleaning team explicitly lists used cooking oil for recycling. Add the Magong evidence. Verify the receiving service before promising a truck or day, and test an outlying island independently. [Magong cleaning-team service list](https://www.penghu.gov.tw/Cmakun/home.jsp?id=16) |
| Lienchiang County · whiteboard and correction-fluid bottle | Ask only for both | The county handbook includes the whiteboard and correction-fluid bottle in its exclusion columns and defines those exclusions as general waste. Verify pages 1, 2 and 4 together. Defer ambiguous materials where newer bureau guidance gives a different answer. [County sorting handbook](https://www.matsuerb.gov.tw/upload/pdf-20250610140208.pdf) |

## Measure each change

1. **Record the evidence for each proposed change.** Keep the item ID, publisher wording and page, municipality or township, edition and applicable dates. Record the material outcome, preparation, receiving service and conditions separately. For an open question, give the resident the known fact and the specific question for the local team. Preserve a reason when a source cannot support a proposed match.
2. **Test the resident’s path.** Open the individual item in Traditional Chinese and English. Exercise both sides of a material, condition, quantity or component distinction and switch to a neighboring jurisdiction. Check the main sentence, classification, handoff and source together. A successful pickup-calendar lookup measures a different part of the app.
3. **Recount on the same date.** Report how many ask-only pairs gained a sourced decision or a more specific next step, how many primary placeholders remain, and which branches still require confirmation. Inspect any downgrade and any changed pair outside the intended municipality or item family. Closing a review with insufficient evidence is a valid outcome. Reserve a coverage gain for an actual improvement to the answer.

To regenerate the pair-level JSON, build the revision under review and run the survey from that checkout with Node 24 and Chrome. The report includes the revision, bilingual names, tags, municipality totals and each branch’s guide choice, source, stream, handoff and locality. The review flags and parent group IDs identify the first batches.

```sh
./scripts/build-web.sh
node scripts/survey-municipal-sorting.mjs 2026-12-05 target/municipal-sorting-survey.json
jq '.areas.changhua["municipal-bab141eca02874cbcd7f"]' target/municipal-sorting-survey.json
```
