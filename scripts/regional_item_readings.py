"""Attach sourced whole-item readings to the shared dictionary before compilation."""

import tomllib
from urllib.parse import urlsplit


def apply_regional_readings(data_dir, items, redirects):
    """Merge readings in place, following the reconciled catalog's flattened redirects."""
    index = {item["id"]: item for item in items}
    with (data_dir / "search" / "item-readings.toml").open("rb") as stream:
        reviewed = tomllib.load(stream)
    for item_id, languages in reviewed.items():
        canonical_id = redirects.get(item_id, item_id)
        if canonical_id not in index:
            raise ValueError(f"Unknown regional-reading item {item_id}")
        item = index[canonical_id]
        for language, entries in languages.items():
            if language not in {"taiwanese", "hakka"} or not isinstance(entries, list) or not entries:
                raise ValueError(f"Invalid regional-reading group on {item_id}: {language}")
            headwords = item.setdefault(language, {})
            for entry in entries:
                word, readings, source = entry["word"], entry["readings"], entry["source"]
                url = urlsplit(source) if isinstance(source, str) else None
                if (not isinstance(word, str) or not word.strip()
                        or not isinstance(readings, list) or not readings
                        or not all(isinstance(r, str) and r.strip() for r in readings)
                        or not url or url.scheme != "https" or not url.hostname):
                    raise ValueError(f"Invalid sourced {language} reading on {item_id}: {word}")
                headwords[word] = list(dict.fromkeys([*headwords.get(word, []), *readings]))


if __name__ == "__main__":
    import argparse
    import csv
    import json
    import sys
    from pathlib import Path

    parser = argparse.ArgumentParser(description="List whole-word vocabulary coverage in a published item index.")
    parser.add_argument("index", type=Path, help="Path to the compiled data/search.json")
    args = parser.parse_args()
    entries = json.loads(args.index.read_bytes())["items"]
    report = csv.writer(sys.stdout, delimiter="\t")
    report.writerow(["id", "zh-Hant-TW", "en", "taiwanese", "hakka"])
    for item in sorted(entries, key=lambda row: row["id"]):
        groups = [
            " / ".join(f"{word} ({', '.join(readings)})" for word, readings in sorted(item.get(language, {}).items()))
            for language in ("taiwanese", "hakka")
        ]
        report.writerow([item["id"], item["names"]["zh-Hant-TW"], item["names"]["en"], *groups])
