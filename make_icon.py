"""Generate a crisp multi-size aphelion.ico using pure Python (PNG-in-ICO, no Pillow needed)."""

from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path


def _png_chunk(tag: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)


def _clamp(v: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return lo if v < lo else hi if v > hi else v


def render_aphelion_png(size: int) -> bytes:
    raw = bytearray()
    cx = (size - 1) / 2.0
    cy = (size - 1) / 2.0
    scale = size / 256.0
    angle = -0.52  # tilted orbital ellipse
    ca, sa = math.cos(angle), math.sin(angle)

    for y in range(size):
        raw.append(0)  # filter type 0
        for x in range(size):
            # Rounded square background SDF
            rx = abs(x - cx) - (size * 0.44 - size * 0.22)
            ry = abs(y - cy) - (size * 0.44 - size * 0.22)
            ox = max(rx, 0.0)
            oy = max(ry, 0.0)
            sdf_bg = math.hypot(ox, oy) + min(max(rx, ry), 0.0) - size * 0.22
            bg_alpha = _clamp(0.5 - sdf_bg)

            if bg_alpha <= 0.0:
                raw.extend((0, 0, 0, 0))
                continue

            # Subtle deep obsidian gradient
            gy = y / max(size - 1, 1)
            r = 16.0 + (10.0 * (1.0 - gy))
            g = 21.0 + (11.0 * (1.0 - gy))
            b = 31.0 + (18.0 * (1.0 - gy))

            # Center ambient glow
            dx = (x - cx) / scale
            dy = (y - cy) / scale
            dist_c = math.hypot(dx, dy)
            glow = math.exp(-((dist_c / 82.0) ** 2)) * 0.28
            r += 72.0 * glow
            g += 134.0 * glow
            b += 245.0 * glow

            # Subtle border sheen
            border = math.exp(-(((sdf_bg + 1.5 * scale) / (1.8 * scale)) ** 2)) * 0.16
            r += 160.0 * border
            g += 190.0 * border
            b += 240.0 * border

            # Tilted elliptical orbit ring
            px = dx * ca - dy * sa
            py = dx * sa + dy * ca
            a_axis, b_axis = 74.0, 31.0
            # Approximate distance to ellipse
            k0 = math.hypot(px / a_axis, py / b_axis)
            k1 = math.hypot(px / (a_axis * a_axis), py / (b_axis * b_axis))
            ring_dist = abs(k0 * (k0 - 1.0) / k1) if k1 > 1e-6 else 999.0
            ring_a = _clamp((9.0 - ring_dist) / 2.2) * (0.94 if py > -8 else 0.52)
            # Cobalt-sky ring
            r = r * (1.0 - ring_a) + 99.0 * ring_a
            g = g * (1.0 - ring_a) + 164.0 * ring_a
            b = b * (1.0 - ring_a) + 255.0 * ring_a

            # Central bright planet core
            core_r = 25.0
            core_a = _clamp((core_r - dist_c) / 1.8)
            core_shade = _clamp(1.0 - math.hypot(dx + 8.0, dy + 8.0) / 36.0)
            cr = 185.0 + 62.0 * core_shade
            cg = 216.0 + 34.0 * core_shade
            cb = 255.0
            r = r * (1.0 - core_a) + cr * core_a
            g = g * (1.0 - core_a) + cg * core_a
            b = b * (1.0 - core_a) + cb * core_a

            # Satellite dot on upper-right orbit arc
            sat_px, sat_py = 52.0, 22.0
            sat_x = sat_px * ca + sat_py * sa
            sat_y = -sat_px * sa + sat_py * ca
            sat_d = math.hypot(dx - sat_x, dy - sat_y)
            sat_a = _clamp((10.5 - sat_d) / 1.8)
            r = r * (1.0 - sat_a) + 110.0 * sat_a
            g = g * (1.0 - sat_a) + 226.0 * sat_a
            b = b * (1.0 - sat_a) + 169.0 * sat_a

            raw.extend((
                int(_clamp(r, 0, 255)),
                int(_clamp(g, 0, 255)),
                int(_clamp(b, 0, 255)),
                int(_clamp(bg_alpha * 255.0, 0, 255)),
            ))

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), level=9)
    return b"\x89PNG\r\n\x1a\n" + _png_chunk(b"IHDR", ihdr) + _png_chunk(b"IDAT", idat) + _png_chunk(b"IEND", b"")


def write_ico(out_path: Path) -> None:
    sizes = [16, 32, 48, 256]
    pngs = [(s, render_aphelion_png(s)) for s in sizes]
    header = struct.pack("<HHH", 0, 1, len(pngs))
    offset = 6 + 16 * len(pngs)
    entries = bytearray()
    blobs = bytearray()
    for s, blob in pngs:
        dim = 0 if s == 256 else s
        entries.extend(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(blob), offset))
        blobs.extend(blob)
        offset += len(blob)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(header + bytes(entries) + bytes(blobs))


if __name__ == "__main__":
    target = Path(__file__).parent / "ui" / "aphelion.ico"
    write_ico(target)
    print(f"Wrote {target} ({target.stat().st_size} bytes)")
