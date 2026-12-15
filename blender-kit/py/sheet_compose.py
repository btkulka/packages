"""
blender-kit sheet, the compositing half (system Python with Pillow, not Blender): the views sheet_render.py wrote,
four to a row under a title line (name, triangles, size, files, warnings), saved as one JPEG. Ported from toejam's
tools/blender.py sheet().

    python sheet_compose.py <manifest.json> <out.jpg> [--tile 480]
"""
import json
import os
import sys

def sheet(man, out, tile=480, pad=8, head=44):
    from PIL import Image, ImageDraw, ImageFont
    try:
        font, small = ImageFont.truetype('arial.ttf', 20), ImageFont.truetype('arial.ttf', 15)
    except OSError:
        font = small = ImageFont.load_default()
    views = man.get('views', [])
    cols, rows = 4, (len(views) + 3) // 4
    im = Image.new('RGB', (cols * (tile + pad) + pad, head + rows * (tile + pad) + pad), (11, 10, 9))
    d = ImageDraw.Draw(im)
    w, h, z = man['size']
    title = '%s   %s tris   %.2f x %.2f x %.2f m (wide, tall, deep)   %d files   %d warnings' % (
        man['model'], format(man['tris'], ','), w, h, z, len(man['files']), len(man['warnings']))
    d.text((pad + 4, 12), title, fill=(235, 225, 200), font=font)
    for i, p in enumerate(views):
        x, y = pad + (i % cols) * (tile + pad), head + (i // cols) * (tile + pad)
        try:
            t = Image.open(p).convert('RGB').resize((tile, tile))
        except OSError:
            continue
        im.paste(t, (x, y))
        label = os.path.splitext(os.path.basename(p))[0][len(man['model']) + 1:].replace('_', ' ')
        d.rectangle((x, y + tile - 24, x + 9 * len(label) + 12, y + tile), fill=(11, 10, 9))
        d.text((x + 6, y + tile - 21), label, fill=(235, 225, 200), font=small)
    im.save(out, quality=90)
    return out


if __name__ == '__main__':
    args = sys.argv[1:]
    tile = 480
    if '--tile' in args:
        i = args.index('--tile')
        tile = int(args[i + 1])
        del args[i:i + 2]
    man = json.load(open(args[0], encoding='utf-8'))
    out = sheet(man, args[1], tile=tile)
    w, h, z = man['size']
    print('%s: %s tris, %.2f x %.2f x %.2f (wide, tall, deep), vertex colours %s, textured %s' % (
        man['model'], format(man['tris'], ','), w, h, z, man['vertex_colors'], man.get('textured', False)))
    print(out)
