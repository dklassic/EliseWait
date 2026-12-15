//! Shared, offline disposal-item lookup and local rules.
pub mod boundaries;
pub mod calendar;
pub mod destination;
pub mod fleet;
pub mod guidance;
pub mod item_days;
mod regional;
pub mod rules;
pub mod stop_live;
pub mod visits;
mod zhuyin;

use serde::{Deserialize, Deserializer, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use unicode_normalization::UnicodeNormalization;
use zhuyin::{han, paths, phonetic, Path, Phrases};
pub use zhuyin::{Syllable, ZhuyinConfig};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Localized<T> {
    #[serde(rename = "zh-Hant-TW")]
    pub zh: T,
    pub en: T,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Item {
    pub schema_version: u32,
    pub id: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    pub names: Localized<String>,
    pub aliases: Localized<Vec<String>>,
    pub common_typos: Localized<Vec<String>>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub zhuyin: BTreeMap<String, Vec<String>>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub taiwanese: BTreeMap<String, Vec<String>>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub hakka: BTreeMap<String, Vec<String>>,
}

/// Ordered from the strongest to weakest candidate evidence.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MatchKind {
    ExactName,
    ExactHeadword,
    ExactAlias,
    Pronunciation,
    RecordedTypo,
    Prefix,
    Words,
    Substring,
    PhoneticExact,
    PhoneticTone,
    PhoneticNear,
    RegionalInferred,
    RegionalNear,
    Spelling,
}
impl MatchKind {
    pub fn is_suggestion(self) -> bool {
        matches!(
            self,
            Self::RecordedTypo
                | Self::PhoneticExact
                | Self::PhoneticTone
                | Self::PhoneticNear
                | Self::RegionalInferred
                | Self::RegionalNear
                | Self::Spelling
        )
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SearchHit {
    pub item_id: String,
    pub kind: MatchKind,
    pub matched_term: String,
}

#[derive(Clone, Debug)]
struct Term {
    display: String,
    normal: String,
    chars: Vec<char>,
    form: MatchKind,
    paths: Vec<Path>,
    regional: regional::HanPaths,
}

#[derive(Clone, Debug)]
struct ItemTerms {
    words: Vec<Term>,
    readings: Vec<regional::Reading>,
}

#[derive(Clone, Debug)]
pub struct SearchIndex {
    items: Vec<Item>,
    config: ZhuyinConfig,
    phrases: Phrases,
    terms: Vec<ItemTerms>,
    exact_names: BTreeMap<String, Vec<SearchHit>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct IndexInput {
    schema_version: u32,
    items: Vec<Item>,
    zhuyin: ZhuyinConfig,
}
#[derive(Serialize)]
struct IndexOutput<'a> {
    schema_version: u32,
    items: &'a [Item],
    zhuyin: &'a ZhuyinConfig,
}

impl Serialize for SearchIndex {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        IndexOutput {
            schema_version: 1,
            items: &self.items,
            zhuyin: &self.config,
        }
        .serialize(serializer)
    }
}
impl<'de> Deserialize<'de> for SearchIndex {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let input = IndexInput::deserialize(deserializer)?;
        if input.schema_version != 1 {
            return Err(serde::de::Error::custom("unsupported search index version"));
        }
        Self::new(input.items, input.zhuyin).map_err(serde::de::Error::custom)
    }
}

fn normalize(value: &str) -> String {
    let mut rendered = String::new();
    // U+02D9 (neutral tone) decomposes into a space and a combining mark under NFKC.
    let mut start = 0;
    for (at, c) in value.char_indices().filter(|(_, c)| phonetic(*c)) {
        rendered.extend(value[start..at].nfkc().flat_map(char::to_lowercase));
        rendered.push(c);
        start = at + c.len_utf8();
    }
    rendered.extend(value[start..].nfkc().flat_map(char::to_lowercase));
    let mut key = String::new();
    let mut gap = false;
    for c in rendered.chars() {
        if c.is_alphanumeric() || phonetic(c) {
            if gap && !key.is_empty() {
                key.push(' ');
            }
            key.push(c);
            gap = false;
        } else {
            gap = true;
        }
    }
    key
}

fn forms(item: &Item) -> impl Iterator<Item = (&String, MatchKind)> {
    [&item.names.zh, &item.names.en]
        .into_iter()
        .map(|s| (s, MatchKind::ExactName))
        .chain(
            item.taiwanese
                .keys()
                .chain(item.hakka.keys())
                .map(|word| (word, MatchKind::ExactHeadword)),
        )
        .chain(
            item.aliases
                .zh
                .iter()
                .chain(&item.aliases.en)
                .map(|s| (s, MatchKind::ExactAlias)),
        )
        .chain(
            item.common_typos
                .zh
                .iter()
                .chain(&item.common_typos.en)
                .map(|s| (s, MatchKind::RecordedTypo)),
        )
}

fn validate_item(item: &Item, phrases: &mut Phrases) -> Result<(), String> {
    if item.schema_version != 1
        || item.id.is_empty()
        || item.id.split('-').any(|part| {
            part.is_empty()
                || !part
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        })
    {
        return Err(format!("invalid item version or ID: {}", item.id));
    }
    for (name, aliases, typos) in [
        (&item.names.en, &item.aliases.en, &item.common_typos.en),
        (&item.names.zh, &item.aliases.zh, &item.common_typos.zh),
    ] {
        let mut seen = BTreeSet::new();
        for text in std::iter::once(name).chain(aliases).chain(typos) {
            let key = normalize(text);
            if key.is_empty() || key.chars().count() > 160 || !seen.insert(key) {
                return Err(format!(
                    "{}: empty, overlong, or duplicate search form {text:?}",
                    item.id
                ));
            }
        }
    }
    for (headword, readings) in item.taiwanese.iter().chain(&item.hakka) {
        if headword.is_empty()
            || headword.chars().count() > 160
            || !headword.chars().all(han)
            || readings.is_empty()
        {
            return Err(format!(
                "{}: invalid regional headword {headword:?}",
                item.id
            ));
        }
    }
    let valid_forms: BTreeSet<_> = forms(item)
        .filter(|(_, kind)| *kind != MatchKind::RecordedTypo)
        .map(|(text, _)| text.as_str())
        .collect();
    for (name, readings) in &item.zhuyin {
        if !valid_forms.contains(name.as_str()) || !name.chars().all(han) || readings.is_empty() {
            return Err(format!(
                "{}: expected a known Chinese name with a reading: {name}",
                item.id
            ));
        }
        let dest = phrases.entry(name.clone()).or_default();
        for reading in readings {
            let syllables: Vec<_> = reading
                .split_whitespace()
                .map(Syllable::parse)
                .collect::<Result<_, _>>()?;
            if syllables.len() != name.chars().count() {
                return Err(format!("{}: syllable count differs for {name}", item.id));
            }
            if !dest.contains(&syllables) {
                dest.push(syllables);
            }
        }
    }
    Ok(())
}

impl SearchIndex {
    pub fn new(mut items: Vec<Item>, config: ZhuyinConfig) -> Result<Self, String> {
        config.validate()?;
        items.sort_by(|a, b| a.id.cmp(&b.id));
        if items.windows(2).any(|w| w[0].id == w[1].id) {
            return Err("duplicate item ID".into());
        }
        let mut phrases = Phrases::new();
        for item in &items {
            validate_item(item, &mut phrases)?;
        }
        let terms = items
            .iter()
            .map(|item| {
                let words = forms(item)
                    .map(|(s, form)| {
                        let normal = normalize(s);
                        let reading_paths = if form == MatchKind::RecordedTypo {
                            Vec::new()
                        } else {
                            paths(&normal, &phrases)
                        };
                        Term {
                            display: s.clone(),
                            chars: normal.chars().collect(),
                            regional: if form == MatchKind::RecordedTypo {
                                regional::HanPaths::default()
                            } else {
                                regional::HanPaths::new(&normal)
                            },
                            normal,
                            form,
                            paths: reading_paths,
                        }
                    })
                    .collect();
                let readings = item
                    .taiwanese
                    .values()
                    .chain(item.hakka.values())
                    .flatten()
                    .map(|text| {
                        regional::Reading::new(text).ok_or_else(|| {
                            format!("{}: invalid regional pronunciation {text:?}", item.id)
                        })
                    })
                    .collect::<Result<_, _>>()?;
                Ok::<_, String>(ItemTerms { words, readings })
            })
            .collect::<Result<_, _>>()?;
        // Exact names are the highest ranking tier. Keep their deterministic
        // order so a complete name lookup need not scan the nationwide catalog.
        let mut exact_names: BTreeMap<String, Vec<SearchHit>> = BTreeMap::new();
        for item in &items {
            let mut names = [&item.names.zh, &item.names.en];
            names.sort();
            for name in names {
                let hits = exact_names.entry(normalize(name)).or_default();
                if hits.last().is_none_or(|hit| hit.item_id != item.id) {
                    hits.push(SearchHit {
                        item_id: item.id.clone(),
                        kind: MatchKind::ExactName,
                        matched_term: name.clone(),
                    });
                }
            }
        }
        Ok(Self {
            items,
            config,
            phrases,
            terms,
            exact_names,
        })
    }

    pub fn items(&self) -> &[Item] {
        &self.items
    }

    pub fn item(&self, id: &str) -> Option<&Item> {
        self.items
            .binary_search_by(|i| i.id.as_str().cmp(id))
            .ok()
            .map(|index| &self.items[index])
    }

    pub fn search(&self, query: &str, limit: usize) -> Vec<SearchHit> {
        self.search_with_phonetics(query, limit, true)
    }

    pub fn search_with_phonetics(
        &self,
        query: &str,
        limit: usize,
        use_phonetics: bool,
    ) -> Vec<SearchHit> {
        if limit == 0 || query.chars().take(161).count() > 160 {
            return Vec::new();
        }
        let normalized = normalize(query);
        if normalized.is_empty() {
            return Vec::new();
        }
        if let Some(exact) = self.exact_names.get(&normalized) {
            if exact.len() >= limit {
                return exact[..limit].to_vec();
            }
        }
        let chars: Vec<_> = normalized.chars().collect();
        let readings = if use_phonetics {
            paths(&normalized, &self.phrases)
        } else {
            Vec::new()
        };
        let query_sounds = regional::Query::new(query);
        let mut hits = Vec::new();
        for (item, terms) in self.items.iter().zip(&self.terms) {
            let mut best = None;
            for reading in &terms.readings {
                if let Some(kind) = reading.score(&query_sounds, use_phonetics) {
                    let score = (kind, 0, std::cmp::Reverse(0), 0, reading.display.as_str());
                    if best.is_none_or(|prev| score < prev) {
                        best = Some(score);
                    }
                }
            }
            for term in &terms.words {
                if let Some((kind, tones)) = term.score(
                    &normalized,
                    &chars,
                    &readings,
                    &self.config,
                    use_phonetics.then_some(&query_sounds),
                ) {
                    let overlap = chars
                        .iter()
                        .zip(&term.chars)
                        .filter(|(a, b)| a == b)
                        .count();
                    let score = (
                        kind,
                        tones,
                        std::cmp::Reverse(overlap),
                        term.chars.len().abs_diff(chars.len()),
                        term.display.as_str(),
                    );
                    if best.is_none_or(|prev| score < prev) {
                        best = Some(score);
                    }
                }
            }
            if let Some((kind, tones, overlap, length, term)) = best {
                hits.push((
                    (kind, tones, overlap, length, item.id.as_str()),
                    SearchHit {
                        item_id: item.id.clone(),
                        kind,
                        matched_term: term.to_owned(),
                    },
                ));
            }
        }
        hits.sort_by(|a, b| a.0.cmp(&b.0));
        hits.into_iter().take(limit).map(|(_, hit)| hit).collect()
    }
}

impl Term {
    fn score(
        &self,
        query: &str,
        chars: &[char],
        readings: &[Path],
        cfg: &ZhuyinConfig,
        regional: Option<&regional::Query>,
    ) -> Option<(MatchKind, u8)> {
        if self.normal == query {
            return Some((self.form, 0));
        }
        if self.form == MatchKind::RecordedTypo {
            return None;
        }
        if self.normal.starts_with(query) {
            return Some((MatchKind::Prefix, 0));
        }
        if self.normal.contains(query) {
            return Some((MatchKind::Substring, 0));
        }
        if query.contains(' ')
            && query
                .split_whitespace()
                .all(|word| self.normal.split_whitespace().any(|w| w == word))
        {
            return Some((MatchKind::Words, 0));
        }
        if let Some((changes, tones)) = readings
            .iter()
            .flat_map(|a| {
                self.paths
                    .iter()
                    .filter_map(move |b| zhuyin::distance(a, b, cfg))
            })
            .min()
        {
            let kind = match (changes, tones) {
                (0, 0) => MatchKind::PhoneticExact,
                (0, _) => MatchKind::PhoneticTone,
                _ => MatchKind::PhoneticNear,
            };
            return Some((kind, tones));
        }
        if regional.is_some_and(|query| self.regional.matches(query)) {
            return Some((MatchKind::RegionalInferred, 0));
        }
        let eligible = (chars.len() >= 3 && chars.iter().all(|c| han(*c)))
            || (chars.len() >= 4
                && chars.iter().any(|c| c.is_ascii_alphabetic())
                && chars.iter().all(|c| c.is_ascii_alphabetic() || *c == ' '));
        if eligible
            && (one_edit(chars, &self.chars)
                || (!query.contains(' ')
                    && chars.iter().all(|c| c.is_ascii_alphabetic())
                    && self
                        .normal
                        .split_whitespace()
                        .any(|word| one_edit(chars, &word.chars().collect::<Vec<_>>()))))
        {
            return Some((MatchKind::Spelling, 0));
        }
        None
    }
}

/// One insertion, deletion, substitution, or adjacent transposition over Unicode scalar values.
fn one_edit<T: Eq>(x: &[T], y: &[T]) -> bool {
    let (short, long) = if x.len() <= y.len() { (x, y) } else { (y, x) };
    if long.len() - short.len() > 1 {
        return false;
    }
    let first = short
        .iter()
        .zip(long)
        .position(|(a, b)| a != b)
        .unwrap_or(short.len());
    if short.len() != long.len() {
        return short[first..] == long[first + 1..];
    }
    if first == short.len() {
        return false;
    }
    short[first + 1..] == long[first + 1..]
        || (first + 1 < short.len()
            && short[first] == long[first + 1]
            && short[first + 1] == long[first]
            && short[first + 2..] == long[first + 2..])
}
