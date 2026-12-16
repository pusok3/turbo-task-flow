#!/usr/bin/env python3
"""Copies the supplied Turbo Task Flow brand PNGs into Expo asset paths.

The owner-supplied horizontal logo, CSS/SVG sources and icon set live in
`assets/branding/`. The mobile app uses stable paths under `assets/images/`
and the SVG logo component in `src/components/TurboLogo.tsx`.

Run from the project root after replacing a supplied brand source:
  python3 scripts/sync-brand-assets.py
"""
from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parent.parent
BRAND = ROOT / "assets" / "branding"
OUT = ROOT / "assets" / "images"

COPIES = {
    "icon.png": "icon.png",
    "android-icon-foreground.png": "adaptive-icon.png",
    "android-icon-background.png": "adaptive-icon-background.png",
    "android-icon-monochrome.png": "adaptive-icon-monochrome.png",
    "splash-icon.png": "splash-icon.png",
    "favicon.png": "favicon.png",
    "notification-icon.png": "adaptive-icon-monochrome.png",
}


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for target_name, source_name in COPIES.items():
        source = BRAND / source_name
        if not source.exists():
            raise SystemExit(f"Missing supplied brand asset: {source}")
        shutil.copyfile(source, OUT / target_name)
    print(f"Synced brand icon assets into {OUT}")


if __name__ == "__main__":
    main()
