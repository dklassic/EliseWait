//! Taiwanese and Hakka lookup keys. Reviewed whole words take precedence over
//! compositional readings of written names.
use crate::{one_edit, zhuyin::han, MatchKind};
use std::{collections::BTreeMap, sync::OnceLock};
use unicode_normalization::{char::is_combining_mark, UnicodeNormalization};

pub(crate) struct Query {
    literal: String,
    roman: Option<String>,
    han_paths: HanPaths,
}

impl Query {
    pub(crate) fn new(text: &str) -> Self {
        Self {
            literal: text.trim().nfc().flat_map(char::to_lowercase).collect(),
            roman: roman_key(text),
            han_paths: HanPaths::new(text.trim()),
        }
    }
}

/// Syllable boundaries and tone notation vary between keyboards. Restrict this
/// folding to phonetic input so digits in item names such as CR2032 survive.
fn roman_key(text: &str) -> Option<String> {
    let mut key = String::new();
    let mut can_tone = false;
    let mut digits = 0;
    // POJ superscript nasal n has a compatibility decomposition to a single n.
    for c in text.replace('ⁿ', "nn").nfkd().flat_map(char::to_lowercase) {
        match c {
            'a'..='z' => {
                key.push(c);
                can_tone = true;
                digits = 0;
            }
            '0'..='9' if can_tone && digits < 3 => digits += 1,
            // POJ o͘ corresponds to Taiwanese Romanization oo.
            '\u{0358}' if key.ends_with('o') => key.push('o'),
            c if is_combining_mark(c) && can_tone => (),
            'ˊ' | 'ˇ' | 'ˋ' | '˙' | 'ˉ' | '^' | '+' if can_tone => (),
            '-' | '‐' | '‑' | '–' | '\'' | '’' => can_tone = false,
            c if c.is_whitespace() => can_tone = false,
            _ => return None,
        }
    }
    (!key.is_empty()).then_some(key)
}

#[derive(Clone, Debug)]
pub(crate) struct Reading {
    pub(crate) display: String,
    literal: String,
    key: String,
}

impl Reading {
    pub(crate) fn new(text: &str) -> Option<Self> {
        if text.trim() != text || text.chars().count() > 160 {
            return None;
        }
        Some(Self {
            display: text.to_owned(),
            literal: text.nfc().flat_map(char::to_lowercase).collect(),
            key: roman_key(text)?,
        })
    }

    pub(crate) fn score(&self, query: &Query, phonetics: bool) -> Option<MatchKind> {
        if self.literal == query.literal {
            return Some(MatchKind::ExactAlias);
        }
        let key = query.roman.as_deref().filter(|_| phonetics)?;
        if self.key == key {
            return Some(MatchKind::Pronunciation);
        }
        if key.len() >= 4 && self.key.starts_with(key) {
            return Some(MatchKind::Prefix);
        }
        // Common short English words share letters with short readings (bare vs
        // bad e). Only accept an adjacent transposition for four-letter keys.
        let short_swap = key.len() == 4
            && self.key.len() == 4
            && key
                .bytes()
                .zip(self.key.bytes())
                .filter(|(a, b)| a != b)
                .count()
                == 2;
        if (short_swap || (key.len() >= 5 && self.key.len() >= 5))
            && one_edit(key.as_bytes(), self.key.as_bytes())
        {
            return Some(MatchKind::RegionalNear);
        }
        None
    }
}

type Sounds = &'static [&'static str];
type CharacterMap = BTreeMap<char, [Vec<&'static str>; 2]>;

fn characters() -> &'static CharacterMap {
    static MAP: OnceLock<CharacterMap> = OnceLock::new();
    MAP.get_or_init(|| {
        include_str!("../../../data/search/regional-characters.tsv")
            .lines()
            .map(|row| {
                let mut columns = row.split('\t');
                let ch = columns.next().unwrap().chars().next().unwrap();
                let sounds = std::array::from_fn(|_| {
                    columns
                        .next()
                        .unwrap()
                        .split_whitespace()
                        .filter(|s| *s != "-")
                        .collect()
                });
                (ch, sounds)
            })
            .collect()
    })
}

#[derive(Clone, Debug, Default)]
pub(crate) struct HanPaths([Vec<Sounds>; 2]);

impl HanPaths {
    pub(crate) fn new(text: &str) -> Self {
        if text.chars().count() < 2 || !text.chars().all(han) {
            return Self::default();
        }
        let dict = characters();
        Self(std::array::from_fn(|language| {
            text.chars()
                .map(|c| {
                    let sounds = &dict.get(&c)?[language];
                    (!sounds.is_empty()).then_some(sounds.as_slice())
                })
                .collect::<Option<_>>()
                .unwrap_or_default()
        }))
    }

    pub(crate) fn matches(&self, query: &Query) -> bool {
        self.0.iter().enumerate().any(|(language, item)| {
            if item.is_empty() {
                return false;
            }
            if let Some(key) = &query.roman {
                return key.len() >= 4 && matches_roman(item, key);
            }
            let input = &query.han_paths.0[language];
            input.len() == item.len()
                && item
                    .iter()
                    .zip(input)
                    .all(|(a, b)| a.iter().any(|sound| b.contains(sound)))
        })
    }
}

// Track reachable offsets in the query. Polyphonic names can have exponentially
// many pronunciations, but the number of reachable offsets is bounded by its length.
fn matches_roman(syllables: &[Sounds], key: &str) -> bool {
    let mut current = vec![0];
    let mut next = Vec::new();
    for sounds in syllables {
        next.clear();
        for &at in &current {
            for &sound in *sounds {
                if key[at..].starts_with(sound) {
                    let end = at + sound.len();
                    if !next.contains(&end) {
                        next.push(end);
                    }
                }
            }
        }
        if next.is_empty() {
            return false;
        }
        std::mem::swap(&mut current, &mut next);
    }
    current.contains(&key.len())
}
