use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ZhuyinConfig {
    pub schema_version: u32,
    pub near_initials: Vec<[char; 2]>,
    pub near_finals: Vec<[char; 2]>,
}

impl Default for ZhuyinConfig {
    fn default() -> Self {
        Self {
            schema_version: 1,
            near_initials: vec![['ㄓ', 'ㄗ']],
            near_finals: vec![['ㄣ', 'ㄥ']],
        }
    }
}

impl ZhuyinConfig {
    pub(crate) fn validate(&self) -> Result<(), String> {
        if self.schema_version != 1 {
            return Err("unsupported Zhuyin configuration version".into());
        }
        for (pairs, group) in [(&self.near_initials, 1), (&self.near_finals, 3)] {
            let mut seen = std::collections::BTreeSet::new();
            for &[a, b] in pairs {
                if component(a) != group
                    || component(b) != group
                    || a == b
                    || !seen.insert((a.min(b), a.max(b)))
                {
                    return Err(format!("invalid or repeated Zhuyin pair {a}/{b}"));
                }
            }
        }
        Ok(())
    }
}

fn component(c: char) -> u8 {
    match c {
        'ㄅ'..='ㄙ' => 1,
        'ㄧ'..='ㄩ' => 2,
        'ㄚ'..='ㄦ' => 3,
        _ => 0,
    }
}

fn tone(c: char) -> Option<u8> {
    Some(match c {
        'ˉ' => 1,
        'ˊ' => 2,
        'ˇ' => 3,
        'ˋ' => 4,
        '˙' => 5,
        _ => return None,
    })
}

pub(crate) fn phonetic(c: char) -> bool {
    component(c) != 0 || tone(c).is_some()
}

/// The first three bytes are offsets from U+3100; zero denotes an absent component.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord)]
pub struct Syllable(pub(crate) [u8; 4]);

impl Syllable {
    pub fn parse(value: &str) -> Result<Self, String> {
        parse_one(value, 1)
    }
    /// Compact fixed-width representation used by the pinned CNS map.
    pub fn bytes(self) -> [u8; 4] {
        self.0
    }
}

fn parse_one(value: &str, implicit_tone: u8) -> Result<Syllable, String> {
    let mut parts = [0; 4];
    let mut last = 0;
    let mut has_tone = false;
    for (index, c) in value.char_indices() {
        if let Some(t) = tone(c) {
            if has_tone || (index + c.len_utf8() != value.len() && !(index == 0 && t == 5)) {
                return Err(format!("misplaced tone in {value}"));
            }
            has_tone = true;
            parts[3] = t;
        } else {
            let kind = component(c);
            if kind == 0 || kind <= last {
                return Err(format!("invalid syllable {value}"));
            }
            parts[kind as usize - 1] = (u32::from(c) - 0x3100) as u8;
            last = kind;
        }
    }
    if last == 0 {
        return Err(format!("empty syllable in {value}"));
    }
    if !has_tone {
        parts[3] = implicit_tone;
    }
    Ok(Syllable(parts))
}

/// Written syllables may be joined. Explicit spaces remove ambiguities around vowel-only syllables.
fn direct(value: &str) -> Option<Vec<Unit>> {
    let mut units = Vec::new();
    let mut pending = String::new();
    let mut last = 0;
    for c in value.chars() {
        let kind = component(c);
        if kind > 0 && kind <= last {
            units.push(Unit::Mandarin(vec![parse_one(&pending, 0).ok()?]));
            pending.clear();
        }
        pending.push(c);
        if kind > 0 {
            last = kind;
        } else if last > 0 {
            units.push(Unit::Mandarin(vec![parse_one(&pending, 0).ok()?]));
            pending.clear();
            last = 0;
        }
    }
    if !pending.is_empty() {
        units.push(Unit::Mandarin(vec![parse_one(&pending, 0).ok()?]));
    }
    Some(units)
}

pub(crate) fn han(c: char) -> bool {
    matches!(u32::from(c), 0x3400..=0x4dbf | 0x4e00..=0x9fff | 0xf900..=0xfaff | 0x20000..=0x2ffff | 0x30000..=0x3347f)
}

const CNS: &[u8] = include_bytes!("../../../data/search/cns-readings.bin");
const RECORD: usize = 8;

fn character_readings(c: char) -> Vec<Syllable> {
    let key = u32::from(c);
    let code = |index: usize| {
        let at = index * RECORD;
        u32::from_be_bytes(CNS[at..at + 4].try_into().unwrap())
    };
    let size = CNS.len() / RECORD;
    let (mut low, mut high) = (0, size);
    while low < high {
        let mid = low + (high - low) / 2;
        if code(mid) < key {
            low = mid + 1;
        } else {
            high = mid;
        }
    }
    let mut found = Vec::new();
    while low < size && code(low) == key {
        let at = low * RECORD + 4;
        found.push(Syllable(CNS[at..at + 4].try_into().unwrap()));
        low += 1;
    }
    found
}

#[derive(Clone, Debug)]
pub(crate) enum Unit {
    Mandarin(Vec<Syllable>),
    Literal(String),
}
pub(crate) type Path = Vec<Unit>;
pub(crate) type Phrases = BTreeMap<String, Vec<Vec<Syllable>>>;

pub(crate) fn paths(text: &str, phrases: &Phrases) -> Vec<Path> {
    let mut paths = vec![vec![]];
    let mut chars = text.char_indices().peekable();
    while let Some((at, c)) = chars.next() {
        if c.is_whitespace() || (!c.is_alphanumeric() && !phonetic(c)) {
            continue;
        }
        if han(c) {
            let mut end = at + c.len_utf8();
            for (off, next) in chars.clone().take_while(|(_, ch)| han(*ch)) {
                end = off + next.len_utf8();
            }
            let mut word = &text[at..end];
            while !word.is_empty() && !phrases.contains_key(word) {
                word = &word[..word.char_indices().next_back().unwrap().0];
            }
            if let Some(readings) = phrases.get(word) {
                for _ in 1..word.chars().count() {
                    chars.next();
                }
                let mut expanded = Vec::new();
                for path in &paths {
                    for reading in readings {
                        let mut next = path.clone();
                        next.extend(reading.iter().map(|s| Unit::Mandarin(vec![*s])));
                        expanded.push(next);
                        if expanded.len() == 32 {
                            break;
                        }
                    }
                    if expanded.len() == 32 {
                        break;
                    }
                }
                paths = expanded;
            } else {
                let sounds = character_readings(c);
                if sounds.is_empty() {
                    return Vec::new();
                }
                for path in &mut paths {
                    path.push(Unit::Mandarin(sounds.clone()));
                }
            }
        } else {
            let is_phonetic = phonetic(c);
            let mut end = at + c.len_utf8();
            while let Some(&(index, next)) = chars.peek() {
                if (is_phonetic && !phonetic(next))
                    || (!is_phonetic && (!next.is_alphanumeric() || han(next) || phonetic(next)))
                {
                    break;
                }
                chars.next();
                end = index + next.len_utf8();
            }
            let segment = &text[at..end];
            let units = if is_phonetic {
                let Some(units) = direct(segment) else {
                    return Vec::new();
                };
                units
            } else {
                vec![Unit::Literal(segment.to_owned())]
            };
            for path in &mut paths {
                path.extend(units.clone());
            }
        }
    }
    paths.retain(|p| p.iter().filter(|u| matches!(u, Unit::Mandarin(_))).count() >= 2);
    paths
}

fn paired(a: u8, b: u8, pairs: &[[char; 2]]) -> bool {
    pairs.iter().any(|[x, y]| {
        let x = u32::from(*x) - 0x3100;
        let y = u32::from(*y) - 0x3100;
        (u32::from(a) == x && u32::from(b) == y) || (u32::from(a) == y && u32::from(b) == x)
    })
}

// The score retains both the number of altered components and the number of mismatching tones.
pub(crate) fn distance(a: &Path, b: &Path, cfg: &ZhuyinConfig) -> Option<(u8, u8)> {
    if a.len() != b.len() {
        return None;
    }
    let mut total = (0u8, 0u8);
    for (x, y) in a.iter().zip(b) {
        match (x, y) {
            (Unit::Literal(x), Unit::Literal(y)) if x == y => (),
            (Unit::Mandarin(xs), Unit::Mandarin(ys)) => {
                let mut best = None;
                for Syllable(x) in xs {
                    for Syllable(y) in ys {
                        let changed = match (x[0] == y[0], x[1] == y[1], x[2] == y[2]) {
                            (true, true, true) => 0,
                            (false, true, true) if paired(x[0], y[0], &cfg.near_initials) => 1,
                            (true, true, false) if paired(x[2], y[2], &cfg.near_finals) => 1,
                            _ => continue,
                        };
                        let score = (changed, u8::from(x[3] != y[3]));
                        best = Some(best.map_or(score, |old: (u8, u8)| old.min(score)));
                    }
                }
                let (changed, tones) = best?;
                total.0 += changed;
                total.1 = total.1.saturating_add(tones);
                if total.0 > 1 {
                    return None;
                }
            }
            _ => return None,
        }
    }
    Some(total)
}
