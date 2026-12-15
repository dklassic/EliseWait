//! Public link contract. Installation and reminder credentials never enter links.
use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use url::Url;

pub const HOST: &str = "elise-wait.chosenconcept.workers.dev";

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Item,
    Route,
    Stop,
    Facility,
    Places,
    Agenda,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct Destination {
    pub area: String,
    pub kind: Kind,
    pub id: String,
    pub date: Option<String>,
    pub stream: Option<String>,
    pub language: Option<String>,
    pub district: Option<String>,
    pub item: Option<String>,
    pub condition: Option<String>,
    pub village: Option<String>,
    pub days: Option<String>,
}

impl Kind {
    fn slug(self) -> &'static str {
        match self {
            Self::Item => "item",
            Self::Route => "route",
            Self::Stop => "stop",
            Self::Facility => "facility",
            Self::Places => "places",
            Self::Agenda => "agenda",
        }
    }
}

impl Destination {
    fn valid(&self) -> bool {
        !self.area.is_empty()
            && self.area.len() <= 32
            && self
                .area
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c == b'-')
            && !self.id.is_empty()
            && self.id.encode_utf16().count() <= 160
            && !matches!(self.id.as_str(), "." | "..")
            && !self
                .id
                .chars()
                .any(|c| c.is_control() || "/\\?#".contains(c))
            && (self.kind != Kind::Item || self.item.is_none())
            && match self.kind {
                Kind::Places => matches!(
                    self.id.as_str(),
                    "schedule" | "clothing_bins" | "bins" | "facilities"
                ),
                Kind::Agenda => self.id == "day",
                _ => true,
            }
            && [&self.item, &self.condition, &self.village]
                .into_iter()
                .flatten()
                .all(|value| {
                    !value.is_empty()
                        && value.chars().count() <= 160
                        && !value.chars().any(char::is_control)
                })
            && self.days.as_deref().is_none_or(|days| {
                days.len() <= 13
                    && days
                        .split(',')
                        .all(|day| matches!(day, "1" | "2" | "3" | "4" | "5" | "6" | "7"))
            })
            && self
                .date
                .as_ref()
                .is_none_or(|date| date.parse::<crate::rules::LocalDate>().is_ok())
            && self
                .stream
                .as_deref()
                .is_none_or(|s| matches!(s, "garbage" | "general" | "food" | "recycling"))
            && self
                .language
                .as_deref()
                .is_none_or(|s| matches!(s, "en" | "zh-Hant-TW"))
            && self
                .district
                .as_ref()
                .is_none_or(|s| s.chars().count() <= 40 && !s.chars().any(char::is_control))
    }

    pub fn from_url(url: &str) -> Option<Self> {
        let url = Url::parse(url).ok()?;
        if url.scheme() != "https"
            || url.host_str() != Some(HOST)
            || url.port().is_some()
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return None;
        }
        if let Some(fragment) = url.fragment() {
            if url.path() != "/" || url.query().is_some() {
                return None;
            }
            let (page, query) = fragment.split_once('?')?;
            let mut fields = std::collections::BTreeMap::new();
            for (key, value) in url::form_urlencoded::parse(query.as_bytes()) {
                if fields.insert(key, value).is_some() {
                    return None;
                }
            }
            let area = fields.remove("area")?;
            let (kind, id) = match page {
                "guide" => (Kind::Item, fields.remove("item")?),
                "schedule" => (Kind::Agenda, "day".into()),
                "bins" => (Kind::Places, "bins".into()),
                "clothing-bins" => (Kind::Places, "clothing_bins".into()),
                "trucks" => {
                    if let Some(id) = fields.remove("stop") {
                        (Kind::Stop, id)
                    } else if let Some(id) = fields.remove("facility") {
                        (Kind::Facility, id)
                    } else if let Some(id) = fields.remove("line") {
                        (Kind::Route, id)
                    } else {
                        (Kind::Places, "schedule".into())
                    }
                }
                _ => return None,
            };
            let context = Self {
                area: area.into_owned(),
                kind,
                id: id.into_owned(),
                stream: fields.remove("stream").map(|v| {
                    if v == "general" {
                        "garbage".to_owned()
                    } else {
                        v.into_owned()
                    }
                }),
                date: fields.remove("date").map(|v| v.into_owned()),
                language: fields.remove("lang").map(|v| v.into_owned()),
                district: fields.remove("district").map(|v| v.into_owned()),
                item: fields.remove("item").map(|v| v.into_owned()),
                condition: fields.remove("condition").map(|v| v.into_owned()),
                village: fields.remove("village").map(|v| v.into_owned()),
                days: fields.remove("days").map(|v| v.into_owned()),
            };
            return context.valid().then_some(context);
        }
        let segments = url.path_segments()?.collect::<Vec<_>>();
        let ["open", area, kind, id] = segments.as_slice() else {
            return None;
        };
        let kind = match *kind {
            "item" => Kind::Item,
            "route" => Kind::Route,
            "stop" => Kind::Stop,
            "facility" => Kind::Facility,
            "agenda" => Kind::Agenda,
            "places" => Kind::Places,
            _ => return None,
        };
        let id = percent_decode_str(id).decode_utf8().ok()?.into_owned();
        let mut result = Self {
            area: area.to_string(),
            kind,
            id,
            date: None,
            stream: None,
            language: None,
            district: None,
            item: None,
            condition: None,
            village: None,
            days: None,
        };
        for (name, value) in url.query_pairs() {
            let dest = match name.as_ref() {
                "date" => &mut result.date,
                "stream" => &mut result.stream,
                "lang" => &mut result.language,
                "district" => &mut result.district,
                "item" => &mut result.item,
                "condition" => &mut result.condition,
                "village" => &mut result.village,
                "days" => &mut result.days,
                _ => continue,
            };
            if dest.replace(value.into_owned()).is_some() {
                return None;
            }
        }
        result.valid().then_some(result)
    }

    pub fn web_fragment(&self) -> Option<String> {
        if !self.valid() {
            return None;
        }
        let (page, key) = match self.kind {
            Kind::Item => ("guide", Some("item")),
            Kind::Route => ("trucks", Some("line")),
            Kind::Stop => ("trucks", Some("stop")),
            Kind::Facility => ("trucks", Some("facility")),
            Kind::Places => (
                match self.id.as_str() {
                    "clothing_bins" => "clothing-bins",
                    "bins" => "bins",
                    _ => "trucks",
                },
                None,
            ),
            Kind::Agenda => ("schedule", None),
        };
        let mut pairs = url::form_urlencoded::Serializer::new(String::new());
        pairs.append_pair("area", &self.area);
        if let Some(key) = key {
            pairs.append_pair(key, &self.id);
        }
        for (key, value) in [
            ("date", &self.date),
            ("stream", &self.stream),
            ("lang", &self.language),
            ("district", &self.district),
            ("item", &self.item),
            ("condition", &self.condition),
            ("village", &self.village),
            ("days", &self.days),
        ] {
            if let Some(value) = value {
                let value = if key == "stream" && value == "garbage" {
                    "general"
                } else {
                    value
                };
                pairs.append_pair(key, value);
            }
        }
        Some(format!("/#{page}?{}", pairs.finish()))
    }

    pub fn public_url(&self) -> Option<String> {
        if !self.valid() {
            return None;
        }
        let mut url = Url::parse(&format!("https://{HOST}/")).ok()?;
        url.path_segments_mut().ok()?.clear().extend([
            "open",
            &self.area,
            self.kind.slug(),
            &self.id,
        ]);
        for (key, value) in [
            ("date", &self.date),
            ("stream", &self.stream),
            ("lang", &self.language),
            ("district", &self.district),
            ("item", &self.item),
            ("condition", &self.condition),
            ("village", &self.village),
            ("days", &self.days),
        ] {
            if let Some(value) = value {
                url.query_pairs_mut().append_pair(key, value);
            }
        }
        Some(url.into())
    }
}
