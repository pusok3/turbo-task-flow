#!/usr/bin/env python3
"""Generates Turbo Task Flow launcher/splash/notification icons.

The supplied sticker artwork is never regenerated or modified. This script
draws a simple CRT + check launcher motif in the app's yellow/charcoal palette.
Requires Pillow. Run from the project root:
  python3 scripts/generate-launcher-icons.py
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "images"
YELLOW = (245, 198, 61, 255)
CHARCOAL = (24, 24, 22, 255)
WHITE = (245, 242, 235, 255)


def crt(check=YELLOW):
    img = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    x0, y0, x1, y1 = 170, 220, 854, 690
    d.rounded_rectangle([x0, y0, x1, y1], radius=64, fill=CHARCOAL)
    d.rounded_rectangle([x0 + 58, y0 + 52, x1 - 58, y1 - 72], radius=36, fill=CHARCOAL)
    d.rounded_rectangle([x0 + 78, y0 + 72, x1 - 78, y1 - 92], radius=25, outline=(70, 70, 66, 255), width=10)
    cx, cy = (x0 + x1) // 2, (y0 + y1 - 20) // 2
    pts = [(cx - 118, cy + 2), (cx - 36, cy + 88), (cx + 138, cy - 104)]
    d.line(pts, fill=check, width=62, joint="curve")
    for px, py in (pts[0], pts[2]):
        d.ellipse([px - 31, py - 31, px + 31, py + 31], fill=check)
    d.rounded_rectangle([440, 690, 584, 770], radius=14, fill=CHARCOAL)
    d.rounded_rectangle([350, 766, 674, 812], radius=20, fill=CHARCOAL)
    for i in range(7):
        xx = 370 + i * 40
        d.rounded_rectangle([xx, 780, xx + 18, 794], radius=6, fill=(56, 56, 52, 255))
    d.arc([x0 + 20, y0 + 18, x1 - 20, y1 - 18], 200, 250, fill=(80, 80, 75, 255), width=10)
    return img


def centered_mark(img, size=720):
    cropped = img.crop(img.getbbox())
    cropped.thumbnail((size, size), Image.LANCZOS)
    canvas = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    canvas.alpha_composite(cropped, ((1024 - cropped.width) // 2, (1024 - cropped.height) // 2))
    return canvas, cropped


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    background = Image.new("RGBA", (1024, 1024), YELLOW)
    icon = Image.alpha_composite(background, crt())
    icon.resize((1024, 1024), Image.LANCZOS).save(OUT / "icon.png")

    foreground, cropped = centered_mark(crt())
    foreground.save(OUT / "android-icon-foreground.png")

    mono = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    white = Image.new("RGBA", cropped.size, WHITE)
    white.putalpha(cropped.getchannel("A"))
    mono.alpha_composite(white, ((1024 - cropped.width) // 2, (1024 - cropped.height) // 2))
    mono.save(OUT / "android-icon-monochrome.png")
    mono.resize((96, 96), Image.LANCZOS).save(OUT / "notification-icon.png")
    icon.resize((196, 196), Image.LANCZOS).save(OUT / "favicon.png")
    print(f"Wrote launcher icons to {OUT}")


if __name__ == "__main__":
    main()
