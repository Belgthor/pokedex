"""Convert the PokeMiners PNG sprites in public/sprites to lossless WebP.

The art is unchanged (lossless), the files are roughly half the size, which keeps
the site light enough to preview and deploy. Requires Pillow:

    python3 -m venv .venv && .venv/bin/pip install pillow
    .venv/bin/python scripts/optimize-sprites.py

Re-run only after re-downloading sprites with scripts/asset-names.txt.
"""
import glob
import os
from concurrent.futures import ProcessPoolExecutor

from PIL import Image


def convert(path: str) -> tuple[int, int]:
    image = Image.open(path).convert('RGBA')
    target = path[: -len('.png')] + '.webp'
    image.save(target, 'WEBP', lossless=True, method=4)
    before = os.path.getsize(path)
    after = os.path.getsize(target)
    os.remove(path)
    return before, after


if __name__ == '__main__':
    files = sorted(glob.glob('public/sprites/*.icon.png'))
    before = after = 0
    with ProcessPoolExecutor() as pool:
        for size_before, size_after in pool.map(convert, files, chunksize=24):
            before += size_before
            after += size_after
    print(f'converted {len(files)} sprites: {before / 1e6:.1f} MB -> {after / 1e6:.1f} MB')
