"""The object is what a resident has. A form is the physical version named by a source."""
import re
import tomllib


def physical_forms(data):
    return tomllib.loads((data / "item-properties.toml").read_text())["forms"]


def attach_materials(data, items):
    topics = tomllib.loads((data / "item-tags.toml").read_text())
    vocabulary = topics["materials"]
    properties = physical_forms(data)
    for item in items:
        form = properties.get(item["id"], {})
        # Source imports can supply broad material topics alongside ordinary tags.
        tags = item.get("tags", [])
        materials = set(item.get("materials", [])) | (set(tags) & vocabulary.keys())
        components = form.get("components", {})
        for part, values in components.items():
            if part not in topics["component_labels"] or not values or set(values) - vocabulary.keys():
                raise ValueError(f"Unknown component or material on {item['id']}: {part} {values}")
            for value in values:
                while value:
                    materials.discard(value)
                    value = topics["material_parents"].get(value)
        materials.update(form.get("material", []))
        if materials - vocabulary.keys():
            raise ValueError(f"Unknown materials on {item['id']}: {materials - vocabulary.keys()}")
        if materials:
            item["materials"] = sorted(materials)
        else:
            item.pop("materials", None)
        item["tags"] = [tag for tag in tags if tag not in vocabulary]


def object_index(data, individuals):
    """Each form belongs to exactly one navigable object. A new standalone item is its own object."""
    objects = tomllib.loads((data / "item-objects.toml").read_text())["objects"]
    by_id = {item["id"]: item for item in individuals}
    for ident, props in physical_forms(data).items():
        if ident not in by_id:
            raise ValueError(f"Physical properties reference unknown form: {ident}")
        for key, values in props.items():
            if key == "components":
                continue
            if (key not in {"family", "part", "material", "construction", "condition", "size"}
                    or not isinstance(values, list) or not values or len(set(values)) != len(values)
                    or not all(isinstance(value, str) and value.strip() for value in values)):
                raise ValueError(f"Invalid {key} properties on {ident}")
    assigned = set()
    for key, obj in objects.items():
        forms = obj["forms"]
        if (not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", key)
                or set(obj["names"]) != {"en", "zh-Hant-TW"} or not all(obj["names"].values())
                or ("chooser" in obj and (obj["chooser"] not in forms or len(forms) < 2))
                or not forms or len(set(forms)) != len(forms)
                or set(forms) - by_id.keys() or assigned.intersection(forms)):
            raise ValueError(f"Invalid object or conflicting form membership: {key}")
        assigned.update(forms)
    for ident in sorted(by_id.keys() - assigned):
        if ident in objects:
            raise ValueError(f"Standalone form conflicts with object ID: {ident}")
        objects[ident] = {"names": by_id[ident]["names"], "forms": [ident]}
    return objects
