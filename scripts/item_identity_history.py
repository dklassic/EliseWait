"""Keep shared item identities and bookmarks when a publisher revises its directory."""
from copy import deepcopy


def reconcile_identities(items, base_ids, redirects, previous):
    if previous.get("schema_version", 1) != 1:
        raise ValueError("Unsupported shared item history version")
    prior = previous.get("items", {})
    active = {item["id"]: item for item in items}
    links = previous.get("redirects", {}).copy()
    # A reviewed row may have never been published as a provisional identity.
    # Only carry a provisional bookmark forward if it appeared in an earlier edition.
    for old, destination in redirects.items():
        if not old.startswith("ntpc-pending-") or old in prior or old in links:
            links[old] = destination
    if set(links) & active.keys():
        raise ValueError("A shared item cannot also redirect to another item")

    # A withdrawn listing can lose its local instructions while its item keeps
    # its national identity. Save names and characteristics, never disposal rules.
    fields = ("names", "aliases", "tags", "materials")
    current = {
        ident: {key: deepcopy(item[key]) for key in fields if key in item}
        for ident, item in active.items() if ident not in base_ids
    }
    retained = sorted(prior.keys() - active.keys() - links.keys())
    for ident in retained:
        identity = prior[ident]
        current[ident] = identity
        active[ident] = {
            **identity, "schema_version": 1, "id": ident,
            "common_typos": {"en": [], "zh-Hant-TW": []},
        }
    for old, destination in links.items():
        path = {old}
        while destination in links:
            if destination in path:
                raise ValueError(f"Shared item redirect cycle at {old}")
            path.add(destination)
            destination = links[destination]
        if destination not in active:
            raise ValueError(f"Shared item redirect {old} has no destination {destination}")
        links[old] = destination
    history = {"schema_version": 1, "items": dict(sorted(current.items())), "redirects": dict(sorted(links.items()))}
    changes = {
        "added": sorted(current.keys() - prior.keys()),
        "changed": sorted(key for key in current.keys() & prior.keys() if current[key] != prior[key]),
        "retained_after_withdrawal": retained,
        "new_redirects": sorted(key for key in links if links[key] != previous.get("redirects", {}).get(key)),
    }
    return sorted(active.values(), key=lambda item: item["id"]), history, changes
