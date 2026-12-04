#!/usr/bin/env python3
"""Make a school's Android notification icon from its app icon (needs Pillow).

Android draws a notification's small icon as a white shape on transparent: only the alpha counts, so a full-color
logo comes out as a plain circle or square. This keeps the logo's colored parts as white and turns its white and
transparent parts into holes, crops to the logo and leaves Android's margin around it.

    python3 scripts/notification_icon.py schools/<id>

reads schools/<id>/assets/adaptive-icon.png and writes schools/<id>/assets/notification-icon.png (512 px; the
expo-notifications plugin, set in the school's app.json, scales it for each screen density).
"""
import sys
from pathlib import Path

from PIL import Image

SIZE = 512
MARGIN = SIZE // 24  # 1 dp of a 24 dp icon (its 22 dp live area)


def main(school_dir: str) -> None:
    assets = Path(school_dir) / 'assets'
    logo = Image.open(assets / 'adaptive-icon.png').convert('RGBA')
    # How far each pixel is from white, times its own alpha: colored ink is solid, white and transparent are holes,
    # and anti-aliased edges stay soft.
    alpha = Image.new('L', logo.size)
    alpha.putdata([min(255, (255 - min(r, g, b)) * 255 // 150) * a // 255 for r, g, b, a in logo.getdata()])
    box = alpha.point(lambda v: 255 if v > 24 else 0).getbbox()
    if not box:
        sys.exit(f'{assets / "adaptive-icon.png"}: no logo found')
    shape = alpha.crop(box)
    inner = SIZE - 2 * MARGIN
    scale = inner / max(shape.size)
    shape = shape.resize((max(1, round(shape.width * scale)), max(1, round(shape.height * scale))), Image.LANCZOS)
    mask = Image.new('L', (SIZE, SIZE), 0)
    mask.paste(shape, ((SIZE - shape.width) // 2, (SIZE - shape.height) // 2))
    icon = Image.new('RGBA', (SIZE, SIZE), (255, 255, 255, 0))
    icon.putalpha(mask)
    out = assets / 'notification-icon.png'
    icon.save(out, optimize=True)
    print(f'{out}: {SIZE}x{SIZE}')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
