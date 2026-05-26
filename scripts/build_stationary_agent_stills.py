#!/usr/bin/env python3
"""Create non-walking stationary UI stills from the generated agent GIFs."""

from pathlib import Path
from PIL import Image, ImageSequence

from fix_stationary_agent_gifs import CANVAS_SIZE, keep_subject

ROOT = Path(__file__).resolve().parents[1]
SOURCE_ROOT = ROOT / "dist" / "assets" / "agents"
TARGET_ROOT = ROOT / "public" / "assets" / "agents"


def make_still(src: Path, dst: Path) -> None:
    image = Image.open(src)
    frame = next(ImageSequence.Iterator(image))
    isolated, bbox, anchor = keep_subject(frame)
    canvas = Image.new("RGBA", CANVAS_SIZE, (0, 0, 0, 0))
    if bbox and anchor:
        crop = isolated.crop(bbox)
        anchor_center_in_crop = ((anchor[0] + anchor[2]) / 2) - bbox[0]
        anchor_bottom_in_crop = anchor[3] - bbox[1]
        x = round(CANVAS_SIZE[0] / 2 - anchor_center_in_crop)
        y = round(CANVAS_SIZE[1] - 18 - anchor_bottom_in_crop)
        canvas.alpha_composite(crop, (x, y))
    dst.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(dst)


def main() -> None:
    for src in sorted(SOURCE_ROOT.glob("*/*-ui-preview.gif")):
        dst = TARGET_ROOT / src.relative_to(SOURCE_ROOT).with_name(src.name.replace("-ui-preview.gif", "-ui-still.png"))
        make_still(src, dst)
        print(dst.relative_to(ROOT))


if __name__ == "__main__":
    main()
