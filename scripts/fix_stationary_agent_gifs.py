#!/usr/bin/env python3
"""Rebuild Hermes_Ani_Agents UI GIFs so agents animate in place.

The source AI sprite sheets contain adjacent-frame fragments and varying x offsets,
which made the dashboard characters look like they were walking horizontally.
This script isolates the main subject in every GIF frame and re-centers it on a
fixed bottom anchor.
"""

from __future__ import annotations

from pathlib import Path
from statistics import median
from PIL import Image, ImageSequence

ROOT = Path(__file__).resolve().parents[1]
AGENT_ROOTS = [ROOT / "public" / "assets" / "agents"]
CANVAS_SIZE = (180, 150)
ALPHA_THRESHOLD = 20
MIN_COMPONENT_PIXELS = 10


def connected_components(alpha: Image.Image):
    w, h = alpha.size
    pix = alpha.load()
    seen = bytearray(w * h)
    comps = []

    for y in range(h):
        for x in range(w):
            idx = y * w + x
            if seen[idx] or pix[x, y] <= ALPHA_THRESHOLD:
                continue

            stack = [(x, y)]
            seen[idx] = 1
            count = 0
            minx = maxx = x
            miny = maxy = y

            while stack:
                cx, cy = stack.pop()
                count += 1
                minx = min(minx, cx)
                maxx = max(maxx, cx)
                miny = min(miny, cy)
                maxy = max(maxy, cy)

                for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                    if 0 <= nx < w and 0 <= ny < h:
                        nidx = ny * w + nx
                        if not seen[nidx] and pix[nx, ny] > ALPHA_THRESHOLD:
                            seen[nidx] = 1
                            stack.append((nx, ny))

            if count >= MIN_COMPONENT_PIXELS:
                comps.append({"pixels": count, "bbox": (minx, miny, maxx + 1, maxy + 1)})

    return sorted(comps, key=lambda c: c["pixels"], reverse=True)


def x_overlap(a, b):
    return max(0, min(a[2], b[2]) - max(a[0], b[0]))


def remove_edge_background(rgba: Image.Image) -> Image.Image:
    """Turn solid AI-preview backgrounds into transparency.

    Some generated previews (notably Zorro) arrived as an opaque dark-green
    rectangle. We flood-fill only edge-connected pixels close to the corner
    colour, so the character itself stays intact.
    """
    w, h = rgba.size
    alpha = rgba.getchannel("A")
    bbox = alpha.getbbox()
    if not bbox:
        return rgba
    bx1, by1, bx2, by2 = bbox
    bw, bh = bx2 - bx1, by2 - by1
    # Only try chroma/flood background removal for large opaque preview slabs.
    if bw < w * 0.72 or bh < h * 0.72:
        return rgba

    pix = rgba.load()
    corner_points = [(bx1, by1), (bx2 - 1, by1), (bx1, by2 - 1), (bx2 - 1, by2 - 1)]
    corner_samples = [pix[x, y] for x, y in corner_points if pix[x, y][3] > 220]
    if len(corner_samples) < 3:
        return rgba
    # If corners disagree strongly, this is probably not a flat background.
    bg = tuple(sum(sample[i] for sample in corner_samples) // len(corner_samples) for i in range(3))
    if max(sum(abs(sample[i] - bg[i]) for i in range(3)) for sample in corner_samples) > 70:
        return rgba

    def close_to_bg(x: int, y: int) -> bool:
        r, g, b, a = pix[x, y]
        if a <= ALPHA_THRESHOLD:
            return False
        # Manhattan distance works well for pixel art palette backgrounds.
        return abs(r - bg[0]) + abs(g - bg[1]) + abs(b - bg[2]) <= 58

    seen = bytearray(w * h)
    stack = []
    for x in range(bx1, bx2):
        stack.extend([(x, by1), (x, by2 - 1)])
    for y in range(by1, by2):
        stack.extend([(bx1, y), (bx2 - 1, y)])

    out = rgba.copy()
    out_pix = out.load()
    while stack:
        x, y = stack.pop()
        idx = y * w + x
        if seen[idx] or not close_to_bg(x, y):
            continue
        seen[idx] = 1
        r, g, b, _ = out_pix[x, y]
        out_pix[x, y] = (r, g, b, 0)
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if 0 <= nx < w and 0 <= ny < h:
                nidx = ny * w + nx
                if not seen[nidx]:
                    stack.append((nx, ny))
    return out


def keep_subject(frame: Image.Image) -> tuple[Image.Image, tuple[int, int, int, int] | None, tuple[int, int, int, int] | None]:
    rgba = remove_edge_background(frame.convert("RGBA"))
    alpha = rgba.getchannel("A")
    comps = connected_components(alpha)
    if not comps:
        bbox = alpha.getbbox()
        return rgba, bbox, bbox

    anchor = comps[0]["bbox"]
    ax1, ay1, ax2, ay2 = anchor
    kept = []

    for comp in comps:
        bbox = comp["bbox"]
        bx1, by1, bx2, by2 = bbox
        cx = (bx1 + bx2) / 2
        vertical_gap = max(0, max(ay1 - by2, by1 - ay2))
        overlaps_anchor = x_overlap(anchor, bbox) >= 8
        centered_on_anchor = ax1 <= cx <= ax2
        close_vertically = vertical_gap <= 34

        # Keep the main body plus disconnected-but-nearby head, hands, paper,
        # desk and feet. Drop far-left/far-right fragments from neighboring AI
        # sprite cells.
        if bbox == anchor or ((overlaps_anchor or centered_on_anchor) and close_vertically):
            kept.append(comp)

    mask = Image.new("L", rgba.size, 0)
    source_alpha = rgba.getchannel("A")
    for comp in kept:
        bbox = comp["bbox"]
        crop = source_alpha.crop(bbox)
        mask.paste(crop, bbox)

    isolated = Image.new("RGBA", rgba.size, (0, 0, 0, 0))
    isolated.paste(rgba, (0, 0), mask)
    return isolated, mask.getbbox(), anchor


def rebuild(path: Path) -> str:
    image = Image.open(path)
    duration = image.info.get("duration", 150)
    loop = image.info.get("loop", 0)

    prepared = []
    anchor_heights = []
    for raw in ImageSequence.Iterator(image):
        isolated, bbox, anchor = keep_subject(raw)
        if anchor:
            anchor_heights.append(anchor[3] - anchor[1])
        prepared.append((isolated, bbox, anchor))

    if not prepared:
        return "skipped-empty"

    target_center_x = CANVAS_SIZE[0] / 2
    target_anchor_bottom_y = CANVAS_SIZE[1] - 18
    if anchor_heights:
        target_anchor_bottom_y = min(CANVAS_SIZE[1] - 18, max(anchor_heights) + 14)

    frames = []
    for isolated, bbox, anchor in prepared:
        canvas = Image.new("RGBA", CANVAS_SIZE, (0, 0, 0, 0))
        if bbox and anchor:
            crop = isolated.crop(bbox)
            anchor_center_in_crop = ((anchor[0] + anchor[2]) / 2) - bbox[0]
            anchor_bottom_in_crop = anchor[3] - bbox[1]
            x = round(target_center_x - anchor_center_in_crop)
            y = round(target_anchor_bottom_y - anchor_bottom_in_crop)
            canvas.alpha_composite(crop, (x, y))
        frames.append(canvas)

    # GIF transparency is palette-based; disposal=2 prevents ghost trails.
    frames[0].save(
        path,
        save_all=True,
        append_images=frames[1:],
        duration=duration,
        loop=loop,
        disposal=2,
        transparency=0,
    )
    return f"{len(frames)} frames"


def main() -> None:
    for root in AGENT_ROOTS:
        for path in sorted(root.glob("*/*-ui-preview.gif")):
            print(path.relative_to(ROOT), rebuild(path))


if __name__ == "__main__":
    main()
