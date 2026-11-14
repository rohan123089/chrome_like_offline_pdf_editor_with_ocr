#!/usr/bin/env python3
"""Download OFL-licensed woff2 fonts + license files into fonts/.

Rebundle: python scripts/bundle-ofl-fonts.py && python scripts/generate-fonts-css.py

Primary sources:
  - Font binaries: fonts.gstatic.com via the official Google Fonts CSS API
    (User-Agent that requests woff2). OpenDyslexic via Fontsource npm CDN
    (upstream: antijingoist/opendyslexic, OFL-1.1).
  - Licenses: google/fonts OFL.txt / OpenDyslexic OFL.txt.
"""
from __future__ import annotations

import json
import re
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FONTS_DIR = ROOT / "fonts"
UA_CSS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"
    ),
}
UA_GENERIC = {"User-Agent": "Mozilla/5.0 KulaFontBundle/1.0"}
CTX = ssl.create_default_context()

# id, css family query, group, google ofl slug, variable?, wght range or static weights
FAMILIES = [
    ("atkinson-hyperlegible", "Atkinson Hyperlegible", "sans", "atkinsonhyperlegible", False, (400, 700)),
    ("lexend", "Lexend", "sans", "lexend", True, (100, 900)),
    ("source-sans-3", "Source Sans 3", "sans", "sourcesans3", True, (200, 900)),
    ("public-sans", "Public Sans", "sans", "publicsans", True, (100, 900)),
    ("ibm-plex-sans", "IBM Plex Sans", "sans", "ibmplexsans", True, (100, 700)),
    ("instrument-sans", "Instrument Sans", "sans", "instrumentsans", True, (400, 700)),
    ("hanken-grotesk", "Hanken Grotesk", "sans", "hankengrotesk", True, (100, 900)),
    ("source-serif-4", "Source Serif 4", "serif", "sourceserif4", True, (200, 900)),
    ("literata", "Literata", "serif", "literata", True, (200, 900)),
    ("newsreader", "Newsreader", "serif", "newsreader", True, (200, 800)),
    ("lora", "Lora", "serif", "lora", True, (400, 700)),
    ("crimson-pro", "Crimson Pro", "serif", "crimsonpro", True, (200, 900)),
    ("eb-garamond", "EB Garamond", "serif", "ebgaramond", True, (400, 800)),
    ("merriweather", "Merriweather", "serif", "merriweather", True, (300, 900)),
    ("jetbrains-mono", "JetBrains Mono", "mono", "jetbrainsmono", True, (100, 800)),
    ("ibm-plex-mono", "IBM Plex Mono", "mono", "ibmplexmono", False, (400, 700)),
    ("fira-code", "Fira Code", "mono", "firacode", True, (300, 700)),
    ("opendyslexic", "OpenDyslexic", "reading-aid", None, False, (400, 700)),
]


def fetch(url: str, headers: dict | None = None, retries: int = 6) -> bytes:
    headers = headers or UA_GENERIC
    last: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=120, context=CTX) as resp:
                return resp.read()
        except Exception as err:  # noqa: BLE001
            last = err
            wait = 1.5 * (attempt + 1)
            print(f"  retry {attempt + 1}/{retries} after {err} (sleep {wait:.1f}s)")
            time.sleep(wait)
    raise RuntimeError(f"fetch failed for {url}: {last}")


def write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    print(f"  wrote {path.relative_to(ROOT)} ({len(data)} bytes)")


def download_license(slug: str | None, dest: Path) -> None:
    candidates = []
    if slug:
        candidates.append(
            f"https://raw.githubusercontent.com/google/fonts/main/ofl/{slug}/OFL.txt"
        )
        candidates.append(
            f"https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/{slug}/OFL.txt"
        )
    else:
        candidates.append(
            "https://raw.githubusercontent.com/antijingoist/opendyslexic/main/OFL.txt"
        )
        candidates.append(
            "https://cdn.jsdelivr.net/gh/antijingoist/opendyslexic@main/OFL.txt"
        )
    last = None
    data = None
    for url in candidates:
        try:
            data = fetch(url)
            break
        except Exception as err:  # noqa: BLE001
            last = err
            print(f"  license miss {url}: {err}")
    if data is None:
        raise RuntimeError(f"Could not download OFL.txt: {last}")
    if b"Open Font License" not in data and b"SIL OPEN FONT LICENSE" not in data.upper():
        raise RuntimeError(f"License at {dest} does not look like OFL")
    write_bytes(dest, data)


def parse_gfont_css(css: str) -> list[tuple[int | str, str]]:
    """Return list of (weight_or_range, woff2_url) for latin faces only."""
    parts = re.findall(r"/\*\s*([^*]+?)\s*\*/\s*@font-face\s*\{([^}]+)\}", css)
    results: list[tuple[int | str, str]] = []
    for label, body in parts:
        if label.strip() != "latin":
            continue
        weight_m = re.search(r"font-weight:\s*([^;]+);", body)
        url_m = re.search(r"url\((https://fonts\.gstatic\.com/[^)]+\.woff2)\)", body)
        if not weight_m or not url_m:
            continue
        weight_raw = weight_m.group(1).strip()
        if " " in weight_raw or ".." in weight_raw:
            weight: int | str = weight_raw.replace("..", " ")
        else:
            weight = int(weight_raw)
        results.append((weight, url_m.group(1)))
    return results


def google_css_url(family: str, variable: bool, weights: tuple[int, int]) -> str:
    fam = urllib.parse.quote(family)
    if variable:
        axis = f"wght@{weights[0]}..{weights[1]}"
    else:
        axis = f"wght@{weights[0]};{weights[1]}"
    return f"https://fonts.googleapis.com/css2?family={fam}:{axis}&display=swap"


def download_from_google(family: str, variable: bool, weights: tuple[int, int], dest: Path, fid: str):
    css_url = google_css_url(family, variable, weights)
    css = fetch(css_url, headers=UA_CSS).decode("utf-8")
    faces_meta = parse_gfont_css(css)
    if not faces_meta:
        raise RuntimeError(f"No woff2 faces parsed for {family}. CSS head:\n{css[:400]}")
    faces = []
    # For variable, keep one; for static keep unique weights
    seen = set()
    for weight, url in faces_meta:
        key = str(weight)
        if key in seen:
            continue
        seen.add(key)
        if variable:
            out_name = f"{fid}-variable.woff2"
        else:
            out_name = f"{fid}-{weight}.woff2"
        out = dest / out_name
        write_bytes(out, fetch(url, headers=UA_GENERIC))
        faces.append(
            {
                "file": out_name,
                "weight": weight if isinstance(weight, str) else weight,
                "style": "normal",
                "variable": variable,
            }
        )
        if variable:
            break
    return faces


def download_opendyslexic(dest: Path) -> list[dict]:
    """Fontsource npm package redistributes OpenDyslexic under OFL-1.1."""
    faces = []
    for weight in (400, 700):
        urls = [
            f"https://cdn.jsdelivr.net/npm/@fontsource/opendyslexic@5.3.0/files/opendyslexic-latin-{weight}-normal.woff2",
            f"https://cdn.jsdelivr.net/fontsource/fonts/opendyslexic@5.3.0/latin-{weight}-normal.woff2",
        ]
        data = None
        last = None
        for url in urls:
            try:
                data = fetch(url)
                break
            except Exception as err:  # noqa: BLE001
                last = err
                print(f"  opendyslexic miss {url}: {err}")
        if data is None:
            raise RuntimeError(f"OpenDyslexic {weight} download failed: {last}")
        out_name = f"opendyslexic-{weight}.woff2"
        write_bytes(dest / out_name, data)
        faces.append({"file": out_name, "weight": weight, "style": "normal", "variable": False})
    return faces


def main() -> int:
    FONTS_DIR.mkdir(parents=True, exist_ok=True)
    manifest = []
    for fid, family, group, slug, variable, weights in FAMILIES:
        print(f"\n== {family} ({fid}) ==")
        dest = FONTS_DIR / fid
        dest.mkdir(parents=True, exist_ok=True)
        download_license(slug, dest / "OFL.txt")
        if fid == "opendyslexic":
            faces = download_opendyslexic(dest)
            axes = None
        else:
            faces = download_from_google(family, variable, weights, dest, fid)
            axes = {"wght": {"min": weights[0], "max": weights[1]}} if variable else None
            if variable and faces:
                faces[0]["weight"] = f"{weights[0]} {weights[1]}"
        entry = {
            "id": fid,
            "family": family,
            "group": group,
            "variable": variable,
            "license": "OFL-1.1",
            "axes": axes,
            "faces": faces,
            "cssFamily": family,
            "sample": "The quick brown fox reads a lecture note.",
        }
        manifest.append(entry)
        write_bytes(dest / "manifest.json", (json.dumps(entry, indent=2) + "\n").encode("utf-8"))

    write_bytes(FONTS_DIR / "manifest.json", (json.dumps(manifest, indent=2) + "\n").encode("utf-8"))
    print(f"\nDone: {len(manifest)} families in {FONTS_DIR}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:  # noqa: BLE001
        print(f"\nBUNDLE FAILED: {exc}", file=sys.stderr)
        raise SystemExit(1) from exc
