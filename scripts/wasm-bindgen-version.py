"""Print the wasm-bindgen CLI version required by the locked Rust crate."""
from pathlib import Path
import tomllib

lockfile = Path(__file__).resolve().parents[1] / "Cargo.lock"
with lockfile.open("rb") as handle:
    packages = tomllib.load(handle)["package"]
versions = {package["version"] for package in packages if package["name"] == "wasm-bindgen"}
if len(versions) != 1:
    raise SystemExit(f"Expected one locked wasm-bindgen version, found {sorted(versions)}")
print(versions.pop())
