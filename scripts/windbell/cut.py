"""Reconstruct the registered attachments from the two Nano Banana 3 sheets."""
from pathlib import Path
import json
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps

root = Path(__file__).resolve().parents[2]
src = root/'art/windbell'
out = root/'dist/assets/windbell'
pieces = root/'release/Windbell/art'
for folder in (out, pieces):
    folder.mkdir(parents=True, exist_ok=True)


def sheet(name, step):
    im = Image.open(src/('banana3-'+name+'.png')).convert('RGB')
    assert im.size == (2048, 2048)
    rgb = np.asarray(im, dtype=np.float32)
    r, g, b = rgb.transpose(2, 0, 1)
    excess = g - np.maximum(r, b)
    alpha = 1 - np.clip((excess-10)/120, 0, 1)
    alpha[alpha < .05] = 0
    g[:] = np.minimum(g, np.maximum(r, b)+3)
    image = Image.fromarray(np.dstack((rgb, 255*alpha)).clip(0, 255).astype('uint8'))
    return [image.crop((x, y, x+step, y+step)) for y in range(0, 2048, step) for x in range(0, 2048, step)]


def straighten(im, points):
    # Put both joint centers on one axis. A continuous offset keeps thin ink intact.
    x, y = zip(*points)
    shifts = np.interp(np.arange(im.height), y, x)
    a = np.array(im)
    for row, delta in enumerate(shifts):
        base = int(np.floor(delta))
        t = delta-base
        a[row] = np.roll(a[row], base, axis=0)*(1-t)+np.roll(a[row], base+1, axis=0)*t
    return Image.fromarray(a)


def masked(im, points, softness=1):
    m = Image.new('L', im.size)
    ImageDraw.Draw(m).polygon(points, 255)
    return Image.composite(im, Image.new('RGBA', im.size), m.filter(ImageFilter.GaussianBlur(softness)))


def join(im, center, start, length, width):
    # Feather the interior of a joint over its underpainting, preserving the
    # silhouette on the outside of a bent knee or elbow.
    y, x = np.indices((im.height, im.width))
    t = np.clip((y-start)/length, 0, 1)*np.clip((width-np.abs(x-center))/(width*.48), 0, 1)
    rgba = np.array(im)
    rgba[:, :, 3] = rgba[:, :, 3]*(1-t*t*(3-2*t))
    return Image.fromarray(rgba)


art = {}


def put(name, im, box, pivot, pair=False):
    part = im.crop(box)
    x, y, r, b = part.getbbox()
    assert min(x, y, part.width-r, part.height-b) >= 1, name
    art[name] = (part, (pivot[0]-box[0], pivot[1]-box[1]))
    if pair:
        # Cooler values distinguish the far side in silhouette.
        shade = np.asarray(part)*[.75, .75, .9, 1]
        art[name+'_far'] = (Image.fromarray(shade.astype('uint8')), art[name][1])


a, b = sheet('parts', 512), sheet('detail', 683)
put('head', b[0], (70, 114, 598, 602), (340, 536))
# Keep the open face as one permanent attachment. Only the small eye patch fades.
lid = masked(b[1], [(370, 304), (407, 291), (476, 300), (484, 346), (460, 384), (379, 380)], 4)
put('lid', lid, (352, 275, 501, 401), (429, 337))
put('hair', b[2], (43, 126, 640, 548), (404, 285))
put('ear', a[13], (172, 133, 337, 378), (257, 331))
put('chest', b[3], (110, 53, 568, 638), (395, 505))
put('skirt', b[4], (22, 54, 662, 597), (379, 93))
put('lining', b[5], (24, 95, 663, 588), (373, 149))
put('silk', a[3], (6, 161, 506, 366), (468, 191))
train = masked(a[11], [(22, 17), (270, 18), (276, 137), (187, 490), (35, 504)])
put('train', train, (39, 10, 301, 509), (258, 72))
chime = masked(a[14], [(237, 227), (284, 241), (342, 219), (375, 342), (227, 362)])
put('chime', chime, (214, 205, 360, 352), (265, 250))
put('tassel', a[15], (162, 104, 366, 408), (260, 137))
put('knot', b[8], (230, 268, 451, 587), (339, 316))

thigh = join(straighten(b[6], [(-46, 158), (-12, 352), (48, 560)]), 318, 531, 72, 68)
shin = join(straighten(b[7], [(-50, 112), (11, 314), (39, 568)]), 331, 547, 57, 44)
upper = join(straighten(a[4], [(-32, 165), (33, 373)]), 263, 346, 64, 59)
lower = straighten(a[5], [(-13, 105), (0, 432)])
hand = straighten(a[6], [(-20, 144), (14, 293)])
put('thigh', thigh, (192, 53, 444, 638), (318, 139), True)
put('shin', shin, (236, 50, 424, 625), (331, 108), True)
put('foot', a[10], (138, 146, 378, 368), (198, 193), True)
put('upper_arm', upper, (164, 85, 363, 425), (263, 166), True)
put('forearm', lower, (118, 51, 379, 461), (272, 106), True)
put('hand', hand, (193, 105, 313, 407), (261, 159))
put('palm', a[7].transpose(Image.Transpose.ROTATE_270), (186, 99, 325, 414), (243, 158))

page = Image.new('RGBA', (2048, 3072))
frames = {}
x, y, row = 6, 6, 0
for name, (im, pivot) in sorted(art.items(), key=lambda item: -item[1][0].height):
    if x+im.width+6 > page.width:
        x, y, row = 6, y+row+12, 0
    assert y+im.height+6 <= page.height
    im.save(pieces/(name+'.png'))
    page.paste(im, (x, y))
    frames[name] = dict(x=x, y=y, width=im.width, height=im.height, pivot=pivot)
    row = max(row, im.height)
    x += im.width+12
page = page.crop((0, 0, page.width, y+row+6))
page.save(out/'mio.webp', quality=97, method=6)
stage = ImageOps.fit(Image.open(src/'terrace.png'), (1600, 900), Image.Resampling.LANCZOS, centering=(.49, .5))
stage.save(out/'terrace.webp', quality=94, method=6)
meta = dict(width=page.width, height=page.height, frames=frames)
(pieces/'atlas.json').write_text(json.dumps(meta, indent=2), encoding='utf-8')
print('Windbell', page.size, len(frames), 'attachments')
