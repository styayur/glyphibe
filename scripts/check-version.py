# SPDX-License-Identifier: MPL-2.0
"""Check all distribution inputs without changing source or touching tags."""
import argparse
import json
from pathlib import Path
import tomllib

from calver import check_release, chrome_version

root = Path(__file__).resolve().parent.parent


def load(name):
    path = root / name
    text = path.read_text(encoding="utf-8")
    return json.loads(text) if path.suffix == ".json" else tomllib.loads(text)


def check():
    parser = argparse.ArgumentParser()
    parser.add_argument("--stable", action="store_true", help="check the publication month")
    parser.add_argument("--expected")
    args = parser.parse_args()
    product = load("Cargo.toml")["workspace"]["package"]["version"]
    numeric = chrome_version(product)
    if args.stable:
        check_release(product)
    versions = {"workspace": product, "requested": args.expected or product}
    packages = {p["name"]: p["version"] for p in load("Cargo.lock")["package"] if "source" not in p}
    for member in sorted((root / "crates").glob("glyphibe-*/Cargo.toml")) + [root / "apps/desktop/src-tauri/Cargo.toml"]:
        spec = load(member)["package"]
        name = spec["name"]
        versions[name] = product if spec["version"] == {"workspace": True} else spec["version"]
        versions[name + "-locked"] = packages[name]
    for app in ("desktop", "extension"):
        prefix = f"apps/{app}/"
        lock = load(prefix + "package-lock.json")
        versions[app] = load(prefix + "package.json")["version"]
        versions[app + "-lock"] = lock["version"]
        versions[app + "-lock-root"] = lock["packages"][""]["version"]
    versions["tauri"] = load("apps/desktop/src-tauri/tauri.conf.json")["version"]
    manifest = load("apps/extension/manifest.json")
    versions["version_name"] = manifest["version_name"]
    if set(versions.values()) != {product} or manifest["version"] != numeric:
        raise SystemExit(f"Version mismatch {versions}, expected Chrome {numeric}")
    print(json.dumps({"product": product, "chrome": numeric, "checked": len(versions)}))


if __name__ == "__main__":
    check()
