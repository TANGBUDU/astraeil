"""Overview sheet of the model layers on a checkerboard, to eyeball what each layer contains.

Usage: python -I layer_sheet.py <model_dir> <out.jpg> [cell_px]
"""
import json
import os
import sys
from PIL import Image, ImageDraw


def checker(w, h, s=16):
    im = Image.new("RGB", (w, h), (150, 150, 158))
    dr = ImageDraw.Draw(im)
    for y in range(0, h, s):
        for x in range(0, w, s):
            if (x // s + y // s) % 2:
                dr.rectangle([x, y, x + s - 1, y + s - 1], fill=(112, 112, 122))
    return im


def main():
    mdir, out = sys.argv[1], sys.argv[2]
    cell = int(sys.argv[3]) if len(sys.argv) > 3 else 400
    with open(os.path.join(mdir, "model.json"), encoding="utf-8") as f:
        layers = json.load(f)["layers"]
    cols = 4
    rows = (len(layers) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * cell, rows * cell), (0, 0, 0))
    dr = ImageDraw.Draw(sheet)
    for i, L in enumerate(layers):
        im = Image.open(os.path.join(mdir, L["file"])).convert("RGBA")
        k = min((cell - 8) / im.width, (cell - 28) / im.height, 4.0)
        im = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS)
        x, y = (i % cols) * cell, (i // cols) * cell
        bg = checker(cell, cell)
        bg.paste(im, ((cell - im.width) // 2, 24 + (cell - 24 - im.height) // 2), im)
        sheet.paste(bg, (x, y))
        dr.text((x + 6, y + 5), f'{L["name"]}  {L["w"]}x{L["h"]}  mesh {L["nx"]}x{L["ny"]}', fill=(255, 255, 0))
    sheet.save(out, quality=90)
    print(sheet.size, len(layers))


if __name__ == "__main__":
    main()
