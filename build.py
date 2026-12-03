#!/usr/bin/env python3
"""Build Chrome and Firefox extension packages into dist/."""

import json
import os
import zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join(ROOT, "dist")
FILES = [
    "background.js",
    "popup.html",
    "popup.css",
    "popup.js",
    "icons/icon16.png",
    "icons/icon48.png",
    "icons/icon128.png",
    "LICENSE",
]


def build_zip(target: str, manifest: dict):
    version = manifest["version"]
    out_path = os.path.join(DIST, f"history-sync-for-soundcloud-{target}-{version}.zip")
    with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("manifest.json", json.dumps(manifest, indent=2) + "\n")
        for rel in FILES:
            zf.write(os.path.join(ROOT, rel), rel)
    size_kb = os.path.getsize(out_path) / 1024
    print(f"Built {out_path} ({size_kb:.1f} KB)")


def main():
    os.makedirs(DIST, exist_ok=True)
    with open(os.path.join(ROOT, "manifest.json")) as f:
        chrome_manifest = json.load(f)

    # 1. Chrome / Edge / Brave / Chromium build
    build_zip("chrome", chrome_manifest)

    # 2. Firefox (AMO) MV3 build
    ff_manifest = json.loads(json.dumps(chrome_manifest))
    ff_manifest["background"] = {"scripts": ["background.js"]}
    ff_manifest["browser_specific_settings"] = {
        "gecko": {
            "id": "history-sync-for-soundcloud@nymori.com",
            "strict_min_version": "121.0",
        }
    }
    build_zip("firefox", ff_manifest)


if __name__ == "__main__":
    main()
