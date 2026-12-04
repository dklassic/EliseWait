# Disposal item search in Traditional Chinese and English

In *Elise, Wait!* the first feature to validate is item lookup. A resident should be able to type `手機`, `行動電話`, `cellphone`, or `mobile phone` in either interface language, select the same item, and read the instructions for their location. Taichung’s Environmental Protection Bureau publishes all four names in a single entry. Its local disposal instructions belong to that entry’s Taichung rule. [Taichung item 229](https://recycle.epb.taichung.gov.tw/recying/resource.asp?Page=23)

## Search behavior

1. **Index names once per item.** Build one nationwide index from the curated TOML entries, municipal directories and shared identity history. Record ground-truth names for `zh-Hant-TW` and `en`, accepted aliases, and a distinct list of common typos in each language. Aliases include local terms, English plurals, and mixed-script names such as `PET瓶`. Permit one alias to identify several items. Keep material, part, and condition explicit so that a phone, phone case, and phone battery can lead to different instructions. [Editable dictionary entry](../data/items/pet-bottle.toml)
2. **Rank familiar names first.** For the 50-item pilot, search a small versioned dictionary on the device. Parse direct Zhuyin spans before normalizing surrounding text with Unicode NFKC. Fold Latin case and normalize spacing and separators. Keep the original display text. Search both languages regardless of the UI setting. Rank exact labels and exact aliases first, then prefix and substring matches. Compare whole Han names without requiring spaces. Match meaningful English words in any order, keeping qualifiers such as “cap” in the query. Deduplicate candidates by item ID. [Unicode normalization](https://www.unicode.org/reports/tr15/)
3. **Offer spelling suggestions.** Start with a one-character insertion, deletion, substitution, or adjacent transposition for English words of four or more letters and Han terms of three or more characters. Compare against individual aliases. Keep one- and two-character Han queries available for exact and partial matches. Offer recorded typos after exact names and aliases. For committed Han, also compare Taiwanese Mandarin syllables so previously unseen homophones and near-homophones can match. Put inferred corrections below meaningful literal matches and label them **你是不是想找… / Did you mean…**. Wait for Chinese IME composition to finish before replacing the suggestions. Tune the thresholds against resident queries. [Rust phonetic matching and tests](implementation.md#zhuyin-matching-in-rust)
4. **Resolve the local answer after selection.** If a term identifies several items, offer choices with the distinguishing material or part visible in both languages. For an unknown query, offer category browsing and the local cleaning team. Once someone chooses an item, use the selected area, date, and item condition to retrieve the rule. Translate the approved instructions, preparation, waste category, and pickup or booking action together. Preserve the municipal source link and original Chinese wording. Changing UI language retains the selection. Changing area recomputes the answer.

## Search pilot and release checks

Run these cases in **both interface languages** before building the map and reminder features. The expected results below are product requirements.

| Query or action | Expected result |
| --- | --- |
| `手機`, `行動電話`, `cellphone`, `mobile phone` | All four find the same mobile-phone item first. The user’s selected language controls the answer. |
| `寶特瓶`, `保特瓶`, `PET bottle`, `ＰＥＴ瓶` | The name, recorded typo, English label, and width variant identify the same bottle. Display the recorded typo as a correction. `寶特瓶蓋` ranks the cap first. |
| `寶特平`, `battrey` | Suggest the PET bottle and battery choices respectively. The resident confirms an item before receiving instructions. |
| `保特平`, with that spelling held out of the dictionary | The Taiwan Mandarin reading suggests `寶特瓶` even though two characters differ. An exact competing item still ranks first. |
| `寶特貧` or `ㄅㄠˇ ㄊㄜˋ ㄆㄧㄣˊ` | Suggest `寶特瓶` (ㄆㄧㄥˊ) within the first three results. An exact reading takes priority. |
| `臉棚` or `ㄌㄧㄢˇ ㄆㄥˊ` | Suggest `臉盆` (ㄆㄣˊ) within the first three results. Run both nasal-final cases with their query spellings absent from the aliases and typo lists. [MOE reading for 臉盆](https://dict.revised.moe.edu.tw/dictView.jsp?ID=64322&la=0&powerMode=0) |
| `電池`, `battery`, `batteries` | Offer battery types where their rules differ. Keep the selected city visible while the resident chooses. |
| `筍殼`, `bamboo shoot husks`, then change city | Both queries select the same item. Taipei gives food-scrap instructions. New Taipei gives designated-bag garbage instructions. Both the text and collection action update in the selected language. [Taipei guidance](https://www.dep.gov.taipei/News_Content.aspx?n=D2AB82D610F8791F&s=7639C0E0E67DAFFE) · [New Taipei guidance](https://recycle.ntpc.gov.tw/Article/Index/category15) |
| An unrelated query or an unfinished phonetic composition | An unrelated query leads to browse/help. Uncommitted input leaves the resident’s composition intact. Neither opens an item automatically. |

Use held-out phrases supplied by Traditional Chinese and English speakers as well as these fixed checks. Report the correct item at rank one for unambiguous names, recall in the first three suggestions for typos, and incorrect disposal answers for ambiguous or unknown queries. Report each language separately and check mixed-script queries. Ship when every fixed case passes, every pilot item and its supported municipal instructions have reviewed text in both languages, and every ambiguity case requires an item choice before an instruction appears.

## Taiwanese and Hakka lookup

In either interface language, `芭樂`, `菝仔`, `pua̍t-á`, `puat8-a2`, and the colloquial spelling `拔辣` lead to the same guava item. The Taiwanese headword is 菝仔. Its Hakka names include 朳仔 and 拉朳仔. The dictionary entry keeps each headword together with its readings. The selected municipality determines how to sort the fruit. [Guava entry](../data/items/guava.toml) · [教育部臺灣台語常用詞辭典](https://sutian.moe.edu.tw/zh-hant/su/8936/) · [教育部臺灣客語辭典](https://hakkadict.moe.edu.tw/search_result/?id=22103)

Search accepts tone marks, numbered syllables, capital letters, and joined, spaced or hyphenated spellings. Four letters can complete a reading by prefix or suggest an adjacent transposition. At five or more letters, a one-letter insertion, deletion or substitution can also produce a suggestion. Whole-word readings include regional variants. For other written terms with at least two Han characters, the engine can infer a reading when every character has a Taiwanese or Sixian Hakka reading. That fallback also accepts committed Han homophones and labels the result as a suggestion. Each comparison stays within one language.

The Ministry of Education publishes both reference dictionaries under CC BY-ND 3.0 TW. The offline character table records tone-independent search keys. Its Taiwanese column draws on headword attestations in the publisher’s Han-to-romanization table, plus the recorded name readings of 烤 and 皿. Its Hakka column draws on Sixian dictionary words with one syllable per written character. The Sixian character readings for 瓶, 鍋, 沐, 蛋, 碳 and 傘 come from the Ministry’s name lookup. These individual character readings contribute to inferred suggestions. [Taiwanese download](https://sutian.moe.edu.tw/zh-hant/siongkuantsuguan/) · [Hakka downloads](https://hakkadict.moe.edu.tw/resource_download/) · [Hakka character lookup for 瓶](https://hakkadict.moe.edu.tw/name_search/?name=瓶) · [Taiwanese terms](https://sutian.moe.edu.tw/zh-hant/piantsip/pankhuan-singbing/) · [Hakka terms](https://hakkadict.moe.edu.tw/directions/%E7%AD%94%E5%AE%A2%E5%95%8F/%E7%89%88%E6%AC%8A%E6%8E%88%E6%AC%8A/)

The Sources & licenses page lists the items with verified whole-word readings for each language. Open either list to see the headwords and spellings, then select an item for local disposal instructions. Additional Hakka readings for apple and socks come from the Hakka Affairs Council’s basic Sixian vocabulary and the Ministry dictionary’s clothing appendix. [Sixian vocabulary, entry 8-23](https://elearning.hakka.gov.tw/hakka/files/downloads/508.pdf#page=177) · [Clothing vocabulary](https://hakkadict.moe.edu.tw/appendix/服飾部位名稱表/)

Some modern product names, including LED tubes and toner cartridges, have no verified whole-word entry in the dictionaries reviewed here. Their search suggestions use character readings of written names such as 發光二極體燈管. The Ministry of Environment uses 發光二極體 for LED. The Food and Drug Administration records 白鐵 as a common name for stainless steel, which also allows searches for household items such as 白鐵鍋. [LED terminology](https://recycle1.moenv.gov.tw/sys/Business/ebook/led.aspx) · [Stainless steel terminology](https://www.fda.gov.tw/TC/siteListContent.aspx?id=51204&sid=13694)

The [weekly edition record](../data/weekly/regional-readings.json) lists both current publisher downloads, their checksums and the digest of the generated character keys. To reproduce that edition locally, download the two files and run the converter with Python 3.11 or later.

```sh
python3 scripts/import-regional-readings.py kautian.ods 四縣腔詞條詞目文字.ods > data/search/regional-characters.tsv
```

### Regional vocabulary survey

On 4 December 2026 we checked the nationwide inventory, including items contributed by all 22 municipal directories. We compared complete Chinese item names and reviewed alternative names against the dictionaries, their Mandarin glosses, and published examples with romanization. A blank language field means the survey has yet to verify a complete name for that item. The character-based search suggestions remain available independently.

| Catalog | Items | Taiwanese | Hakka | Both | Either |
| --- | ---: | ---: | ---: | ---: | ---: |
| Core dictionary | 246 | 118 | 77 | 74 | 121 |
| Additional shared items | 1,664 | 207 | 99 | 92 | 214 |
| Total | 1,910 | 325 | 176 | 166 | 335 |

A reading must name the object a resident will discard. For example, Taiwanese *ham-á-khak* identifies a clam shell and *ô-á-khak* identifies an oyster shell. In Hakka, *za55 pog2* identifies the pulp left after sugarcane is pressed. Component and material words alone give insufficient evidence for entries such as a PET bottle cap. Search 塑膠罐仔 for the PET bottle and 電蚊燈 for the electric insect trap. [MOE examples for 殼](https://sutian.moe.edu.tw/zh-hant/su/8522/) · [MOE Hakka dictionary editions](https://hakkadict.moe.edu.tw/resource_download/) · [Hakka Affairs Council entry for 寶特瓶](https://elearning.hakka.gov.tw/hakka/mooc/new_vocabulary.php?type=8&word=寶特瓶)

Core item files cite sources next to new readings. Entries in the municipal vocabulary file carry a source for each word and its spellings. Hakka tone numbers follow the relevant Ministry dictionary edition and Hakka tone marks follow the cited Council or school publication. The Sources & licenses screen lists the verified names. Export every item, including those with open gaps, from a built index with the following command. [Core items](../data/items/) · [Municipal vocabulary](../data/search/item-readings.toml)

```sh
python3 scripts/regional_item_readings.py dist/data/search.json > regional-vocabulary.tsv
```

- 盧廣誠’s 《華台對照詞典》 and the National Academy for Educational Research corpus provide item names and romanized examples. The corpus attests 弓蕉皮 and the dictionary illustrates 塗豆殼. [NAER source guide](https://tggl.naer.edu.tw/instructions) · [Banana peel](https://tggl.naer.edu.tw/corpora?type=kanji&text=弓蕉皮) · [Peanut shell](https://tggl.naer.edu.tw/chinese_taiwanese_words?type=word&text=花生殼)
- The Hakka Affairs Council’s teaching materials and vocabulary exchange cover common objects and newer terms, including 阿路米包 for a foil-lined drink carton. [Council vocabulary](https://elearning.hakka.gov.tw/hakka/download-files) · [Drink carton](https://elearning.hakka.gov.tw/hakka/mooc/new_vocabulary.php?type=8&word=鋁箔包)
- Public Television Service’s Taiwanese vocabulary covers dragon fruit and plastic wrap. The Ministry of Agriculture and Miaoli County Wenshan Elementary School document the Taiwanese and Hakka names for broccoli. [PTS dragon fruit](https://taigiwords.taigitv.org.tw/zh_tw/dic/-54149142) · [PTS plastic wrap](https://www.taigitv.org.tw/taigi-words/820) · [Ministry of Agriculture](https://fae.moa.gov.tw/map/food_item.php?id=277&type=AS08) · [Wenshan lesson, page 25](https://www.inarts.world/wp-content/uploads/2022/03/苗栗縣文山國小─文山好食多.pdf#page=25)
- 《台文華文線頂辭典》 supplies further Taiwanese headwords and Ministry romanizations. 鄭良偉 provided the original data, and 楊允言 and volunteer editors and proofreaders developed the edition distributed by ChhoeTaigi. The entries drawn from this source are shared under CC BY-SA 4.0. [Edition and attribution](https://github.com/ChhoeTaigi/ChhoeTaigiDatabase#1-2002-台華線頂對照典) · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
