#!/usr/bin/env python3
"""Regenerate the electron-builder icon family from resource/icon.png.

Fixes the corrupted smallest sizes: the previous generator drove sips to
downscale the master, and sips mangled the small outputs (the 16px member
rendered as red/yellow speckle and black corner dots instead of the
artwork; the master itself contains no such pixels). Every size is now
resampled from the actual artwork with Pillow LANCZOS, so no redrawn or
simplified icons are involved.

Two supporting corrections while switching tools:
- the master is 1481x1472, so it is center-cropped to a square first (a
  straight resize used to squash it by ~0.6%);
- RGB under the transparent rounded corners is pre-filled with the plate
  blue before resampling, so corner anti-aliasing cannot pick up the black
  that hides under alpha=0 in the export.

Outputs, all committed (CI never regenerates icons):
- build/icon.icns, build/icon.ico, build/icon.png, build/icons/<size>.png
- resource/electron-icons/ reference set (macos/, windows/, linux/)

Requires macOS (iconutil) and Pillow. Run from the repo root:
    python3 resource/script/generate-build-icons.py
"""

from __future__ import annotations

import shutil
import struct
import subprocess
import tempfile
from pathlib import Path

from PIL import Image

REPO = Path(__file__).resolve().parent.parent.parent
BUILD = REPO / "build"
RESOURCE = REPO / "resource" / "electron-icons"
MASTER = REPO / "resource" / "icon.png"

PLATE_BLUE = (8, 152, 250, 255)  # edge color of the artwork's rounded plate

PNG_SIZES = (16, 32, 48, 64, 128, 256, 512, 1024)
ICO_SIZES = (16, 32, 48, 64, 128, 256)


def square_master() -> Image.Image:
    """Master artwork center-cropped to a square, transparent RGB pre-filled.

    The export hides black under alpha=0 outside the rounded plate; filling
    that region with the plate blue keeps corner anti-aliasing clean when
    the image is resampled.
    """
    im = Image.open(MASTER).convert("RGBA")
    w, h = im.size
    side = min(w, h)
    left = round((w - side) / 2)
    top = round((h - side) / 2)
    im = im.crop((left, top, left + side, top + side))
    cleaned = Image.new("RGBA", im.size, PLATE_BLUE)
    cleaned.paste(im, (0, 0))  # alpha-composites the artwork onto the plate blue
    cleaned.putalpha(im.getchannel("A"))
    return cleaned


def write_ico(path: Path, members: dict[int, Image.Image]) -> None:
    """ICO container with pre-rendered PNG members (PIL's own ICO save would
    naively downscale one base image instead of embedding each member)."""
    blobs = []
    for size in ICO_SIZES:
        buf_path = path.with_suffix(f".{size}.tmp.png")
        members[size].save(buf_path, format="PNG")
        blobs.append(buf_path.read_bytes())
        buf_path.unlink()
    header = struct.pack("<HHH", 0, 1, len(ICO_SIZES))
    entries = b""
    data_offset = 6 + 16 * len(ICO_SIZES)
    for size, blob in zip(ICO_SIZES, blobs):
        dimension = 0 if size == 256 else size  # 256 is stored as 0
        entries += struct.pack(
            "<BBBBHHII", dimension, dimension, 0, 0, 1, 32, len(blob), data_offset
        )
        data_offset += len(blob)
    path.write_bytes(header + entries + b"".join(blobs))


def main() -> None:
    workdir = Path(tempfile.mkdtemp(prefix="icons-"))
    master = square_master()
    every = {s: master.resize((s, s), Image.LANCZOS) for s in PNG_SIZES}

    icons_dir = BUILD / "icons"
    icons_dir.mkdir(parents=True, exist_ok=True)
    for size, im in every.items():
        im.save(icons_dir / f"{size}x{size}.png")
    every[512].save(BUILD / "icon.png")

    iconset = workdir / "icon.iconset"
    iconset.mkdir()
    members = {
        "icon_16x16.png": every[16],
        "icon_16x16@2x.png": every[32],
        "icon_32x32.png": every[32],
        "icon_32x32@2x.png": every[64],
        "icon_128x128.png": every[128],
        "icon_128x128@2x.png": every[256],
        "icon_256x256.png": every[256],
        "icon_256x256@2x.png": every[512],
        "icon_512x512.png": every[512],
        "icon_512x512@2x.png": every[1024],
    }
    for name, im in members.items():
        im.save(iconset / name)
    icns = workdir / "icon.icns"
    subprocess.run(["iconutil", "-c", "icns", "-o", str(icns), str(iconset)], check=True)
    shutil.copy(icns, BUILD / "icon.icns")

    write_ico(BUILD / "icon.ico", every)

    # resource/electron-icons/: regenerate the reference set to match.
    (RESOURCE / "macos").mkdir(parents=True, exist_ok=True)
    (RESOURCE / "windows").mkdir(parents=True, exist_ok=True)
    (RESOURCE / "linux" / "icons").mkdir(parents=True, exist_ok=True)
    shutil.copy(MASTER, RESOURCE / "icon.png")
    shutil.copy(icns, RESOURCE / "macos" / "icon.icns")
    for s in (16, 32, 64, 128, 256, 512, 1024):
        every[s].save(RESOURCE / "macos" / f"{s}x{s}.png")
    for s in (16, 32, 48, 64, 128, 256):
        every[s].save(RESOURCE / "windows" / f"{s}x{s}.png")
    shutil.copy(BUILD / "icon.ico", RESOURCE / "windows" / "icon.ico")
    for s in (16, 32, 48, 64, 128, 256, 512):
        every[s].save(RESOURCE / "linux" / "icons" / f"{s}x{s}.png")

    shutil.rmtree(workdir)
    print("icon family regenerated:")
    print("  - all sizes resampled from the artwork with LANCZOS (no sips, no redrawn icons)")
    print("  - master square-cropped; transparent-region RGB pre-filled with plate blue")
    print("  - icon.icns / icon.ico rebuilt; build/ and resource/electron-icons/ synced")


if __name__ == "__main__":
    main()
