"""Checks applied to municipal calendars during release assembly."""
from datetime import date
import re
import unicodedata
from urllib.parse import urlsplit


def valid_weekdays(days, allowed):
    return (isinstance(days, list) and bool(days) and all(type(day) is int for day in days)
            and set(days).issubset(allowed) and len(set(days)) == len(days))


def valid_streams(streams):
    return (isinstance(streams, list) and bool(streams) and
            all(stream in ("garbage", "food", "recycling") for stream in streams) and
            len(streams) == len(set(streams)))


def bilingual_text(value):
    return isinstance(value, dict) and all(isinstance(value.get(lang), str) and value[lang].strip()
                                           for lang in ("en", "zh-Hant-TW"))


def https_link(value):
    if not isinstance(value, str) or any(c.isspace() for c in value):
        return False
    link = urlsplit(value)
    return link.scheme == "https" and bool(link.hostname)


def validate_facility_hours(hours, label):
    date.fromisoformat(hours["effective_from"])
    if not https_link(hours["source_url"]) or not bilingual_text(hours.get("scope")):
        raise ValueError(f"Missing facility source or service conditions in {label}")
    operators = set()
    time_range = r"(?:[01]\d|2[0-3]):[0-5]\d–(?:[01]\d|2[0-3]):[0-5]\d"
    for rule in hours["rule"]:
        names = rule["operators"]
        if (not names or any(not name.strip() or name in operators for name in names) or
                not rule["note"].strip() or not valid_streams(rule["streams"]) or not rule["period"]):
            raise ValueError(f"Invalid facility rule in {label}")
        operators.update(names)
        days = set()
        for period in rule["period"]:
            if not valid_weekdays(period["days"], range(1, 8)) or days.intersection(period["days"]):
                raise ValueError(f"Overlapping or invalid facility days in {label}")
            days.update(period["days"])
            windows = period["windows"]
            if not windows or any(not re.fullmatch(time_range, w) or w[:5] >= w[6:] for w in windows):
                raise ValueError(f"Invalid facility hours in {label}")


def validate_stop_notes(notes, label):
    if not https_link(notes.get("source_url")) or not notes.get("rules"):
        raise ValueError(f"Missing stop annotation source or rules in {label}")
    seen = set()
    for rule in notes["rules"]:
        day_keys = {"days", "except_days", "extra_days"} & rule.keys()
        flags = {"unconfirmed", "unknown_materials"} & rule.keys()
        if (not rule.get("text") or not (day_keys or flags) or len(day_keys) > 1 or
                rule.keys() - {"text"} - day_keys - flags or
                any(not valid_weekdays(rule[key], range(1, 8)) for key in day_keys) or
                any(rule[key] is not True for key in flags)):
            raise ValueError(f"Invalid stop annotation rule in {label}")
        for text in rule["text"]:
            normalized = unicodedata.normalize("NFKC", text.strip())
            if not normalized or normalized in seen:
                raise ValueError(f"Invalid or duplicate stop annotation in {label}: {text}")
            seen.add(normalized)


def validate_timetable(calendar, label):
    if not https_link(calendar.get("source_url", "")):
        raise ValueError(f"Missing official timetable source for {label}")
    for link in calendar.get("pickup_link", []):
        if not https_link(link.get("source_url")) or not bilingual_text(link.get("label")):
            raise ValueError(f"Invalid pickup timetable link in {label}")
    weekdays = calendar.get("weekdays")
    if weekdays is not None and not valid_weekdays(weekdays, range(1, 8)):
        raise ValueError(f"Invalid weekdays for {label}")
    if ((weekdays is not None and not valid_streams(calendar.get("streams"))) or
            (weekdays is None and ("streams" in calendar or calendar.get("weekday_service") or calendar.get("recycling_group"))) or
            type(calendar.get("partial_week", False)) is not bool or
            type(calendar.get("route_dependent", False)) is not bool or
            (("scope" in calendar or calendar.get("route_dependent")) and not bilingual_text(calendar.get("scope")))):
        raise ValueError(f"Invalid collection streams or area scope for {label}")
    assigned_weekdays = set()
    for service in calendar.get("weekday_service", []):
        if (not valid_weekdays(service.get("days"), weekdays) or assigned_weekdays.intersection(service["days"]) or
                not valid_streams(service.get("streams")) or not bilingual_text(service.get("scope")) or
                not https_link(service.get("source_url"))):
            raise ValueError(f"Invalid weekday service for {label}")
        dates = [date.fromisoformat(service[k]) for k in ("effective_from", "effective_to") if k in service]
        if dates != sorted(dates):
            raise ValueError(f"Reversed service dates for {label}")
        assigned_weekdays.update(service["days"])
    for group in calendar.get("recycling_group", []):
        if (not valid_weekdays(group.get("days"), weekdays) or
                not bilingual_text(group.get("name")) or
                ("examples" in group and not bilingual_text(group["examples"])) or
                not https_link(group.get("source_url"))):
            raise ValueError(f"Invalid recycling group for {label}")
    for event in calendar.get("event", []):
        if not event.get("dates") or not bilingual_text(event.get("note")) or not https_link(event.get("source_url", "")):
            raise ValueError(f"Incomplete collection event in {label}")
        for value in event["dates"]:
            date.fromisoformat(value)
    seen = set()
    for notice in calendar.get("exception", []):
        if (notice["status"] not in ("suspended", "special") or
                not bilingual_text(notice.get("note")) or not https_link(notice.get("source_url"))
                or not notice.get("dates")):
            raise ValueError(f"Incomplete calendar exception in {label}")
        for value in notice["dates"]:
            day = date.fromisoformat(value)
            if day in seen:
                raise ValueError(f"Overlapping exceptions on {day}")
            seen.add(day)


def validate_calendar(calendar, area_ids):
    area = calendar["area"]
    if area not in area_ids:
        raise ValueError(f"Unknown calendar area {area}")
    validate_timetable(calendar, area)
    if "stop_notes" in calendar:
        validate_stop_notes(calendar["stop_notes"], area)
    if "facility_hours" in calendar:
        validate_facility_hours(calendar["facility_hours"], area)
    names = set()
    for district in calendar.get("district", []):
        name = district.get("name")
        if not name or name in names or not district.get("name_en", "").strip():
            raise ValueError(f"Invalid district in calendar {area}")
        names.add(name)
        validate_timetable(district, f"{area}/{name}")
