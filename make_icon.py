"""Generate a clean, minimal monochrome Aphelion icon (aphelion.ico + aphelion-logo.png).

Pure Python PNG-in-ICO generator (no Pillow required).
Design: Rounded charcoal square with one crisp white open arc and a single apex dot.
"""

from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path


def _png_chunk(tag: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)


def _clamp(v: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return lo if v < lo else hi if v > hi else v


def _dist_to_segment(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
    dx, dy = bx - ax, by - ay
    denom = dx * dx + dy * dy
    t = 0.0 if denom < 1e-9 else _clamp(((px - ax) * dx + (py - ay) * dy) / denom)
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def render_aphelion_png(size: int) -> bytes:
    raw = bytearray()
    cx = (size - 1) / 2.0
    cy = (size - 1) / 2.0
    scale = size / 256.0
    aa = max(1.1, 1.4 / max(scale, 0.25))

    # Minimal geometric parameters (in 256x256 space)
    ring_r = 66.0
    stroke_half = 11.5
    gap_center = -math.pi / 4.0  # upper-right opening where apex dot sits
    gap_half = 0.62  # radians
    dot_r = 18.0
    dot_cx = ring_r * math.cos(gap_center)
    dot_cy = ring_r * math.sin(gap_center)

    # Rounded square corner radius
    half_box = size * 0.46
    corner_r = size * 0.24

    for y in range(size):
        raw.append(0)
        for x in range(size):
            # Rounded square SDF
            rx = abs(x - cx) - (half_box - corner_r)
            ry = abs(y - cy) - (half_box - corner_r)
            sdf_bg = math.hypot(max(rx, 0.0), max(ry, 0.0)) + min(max(rx, ry), 0.0) - corner_r
            bg_a = _clamp(0.5 - sdf_bg)
            if bg_a <= 0.0:
                raw.extend((0, 0, 0, 0))
                continue

            # Solid calm charcoal tile (#1C1C1C)
            r, g, b = 28.0, 28.0, 28.0

            # Subtle inner hairline border (#FFFFFF at 10%)
            border_a = _clamp(1.0 - abs(sdf_bg + 1.0 * scale) / (1.3 * scale)) * 0.11
            r = r * (1.0 - border_a) + 255.0 * border_a
            g = g * (1.0 - border_a) + 255.0 * border_a
            b = b * (1.0 - border_a) + 255.0 * border_a

            px = (x - cx) / scale
            py = (y - cy) / scale

            # Open circular arc with rounded caps
            ang = math.atan2(py, px)
            # Shortest angular distance from gap_center
            diff = (ang - gap_center + math.pi) % (2.0 * math.pi) - math.pi
            if abs(diff) >= gap_half:
                arc_dist = abs(math.hypot(px, py) - ring_r)
            else:
                cap1_a = gap_center + gap_half
                cap2_a = gap_center - gap_half
                d1 = math.hypot(px - ring_r * math.cos(cap1_a), py - ring_r * math.sin(cap1_a))
                d2 = math.hypot(px - ring_r * math.cos(cap2_a), py - ring_r * math.sin(cap2_a))
                arc_dist = min(d1, d2)

            fg_a = _clamp((stroke_half - arc_dist) / aa + 0.5)

            # Single crisp dot at the aphelion apex
            dot_dist = math.hypot(px - dot_cx, py - dot_cy)
            dot_a = _clamp((dot_r - dot_dist) / aa + 0.5)

            mark_a = max(fg_a, dot_a)
            # Crisp near-white mark (#F5F5F5)
            r = r * (1.0 - mark_a) + 245.0 * mark_a
            g = g * (1.0 - mark_a) + 245.0 * mark_a
            b = b * (1.0 - mark_a) + 245.0 * mark_a

            raw.extend((
                int(_clamp(r, 0, 255)),
                int(_clamp(g, 0, 255)),
                int(_clamp(b, 0, 255)),
                int(_clamp(bg_a * 255.0, 0, 255)),
            ))

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), level=9)
    return b"\x89PNG\r\n\x1a\n" + _png_chunk(b"IHDR", ihdr) + _png_chunk(b"IDAT", idat) + _png_chunk(b"IEND", b"")


def write_assets(ui_dir: Path) -> None:
    ui_dir.mkdir(parents=True, exist_ok=True)
    sizes = [16, 32, 48, 256]
    pngs = [(s, render_aphelion_png(s)) for s in sizes]

    # Save 256x256 PNG (also usable for Discord Developer Portal Rich Presence asset)
    png_out = ui_dir / "aphelion-logo.png"
    png_out.write_bytes(pngs[-1][1])

    # Pack multi-size ICO
    ico_out = ui_dir / "aphelion.ico"
    header = struct.pack("<HHH", 0, 1, len(pngs))
    offset = 6 + 16 * len(pngs)
    entries = bytearray()
    blobs = bytearray()
    for s, blob in pngs:
        dim = 0 if s == 256 else s
        entries.extend(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(blob), offset))
        blobs.extend(blob)
        offset += len(blob)
    ico_out.write_bytes(header + bytes(entries) + bytes(blobs))
    print(f"Wrote {ico_out} ({ico_out.stat().st_size} bytes)")
    print(f"Wrote {png_out} ({png_out.stat().st_size} bytes)")


if __name__ == "__main__":
    write_assets(Path(__file__).parent / "ui")
