#!/usr/bin/env python3
"""Render the home-screen icons from icons/icon.svg (designed in Figma, "Bruin Swipe redesign").

iOS ignores SVG for apple-touch-icon and applies its own squircle mask, so these are
full-bleed PNGs with no transparency. Rendered in headless Chrome so the SVG is the one
source of truth.

    python3 tools/make_icons.py      # needs: pip install playwright (uses installed Chrome)
"""
from pathlib import Path
from playwright.sync_api import sync_playwright

ICONS = Path(__file__).resolve().parent.parent / "icons"


def main():
    svg = (ICONS / "icon.svg").read_text()
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome")
        pg = b.new_page()
        for px, name in [(180, "apple-touch-icon.png"), (192, "icon-192.png"),
                         (512, "icon-512.png"), (32, "favicon-32.png")]:
            pg.set_viewport_size({"width": px, "height": px})
            pg.set_content(f'<body style="margin:0">{svg.replace("width=\"512\" height=\"512\"", f"width=\"{px}\" height=\"{px}\"")}</body>')
            out = ICONS / name
            pg.locator("svg").screenshot(path=str(out), omit_background=False)
            print(f"  {name:22} {px}x{px}  {out.stat().st_size / 1024:.1f} KB")
        b.close()


if __name__ == "__main__":
    main()
