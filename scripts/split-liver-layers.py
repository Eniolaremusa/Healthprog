import sys, colorsys
from PIL import Image, ImageFilter, ImageDraw, ImageChops
src, outdir = sys.argv[1], sys.argv[2]
im = Image.open(src).convert('RGBA'); W,H = im.size; px = im.load()

# 1. Gallbladder + cystic duct by hue (olive green), cleaned and hole-filled.
gb = Image.new('L',(W,H),0); g = gb.load()
for y in range(H):
    for x in range(W):
        r,gg,b,a = px[x,y]
        if a < 8: continue
        h,s,v = colorsys.rgb_to_hsv(r/255,gg/255,b/255)
        if 0.12 <= h <= 0.40 and s > 0.25 and gg > r*0.85: g[x,y] = 255
gb = gb.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.MinFilter(5))   # close
gb = gb.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.MaxFilter(3))   # open: drop specks
# fill holes (specular highlight): flood the outside, invert
f = gb.copy(); ImageDraw.floodfill(f, (0,0), 128)
fp = f.load(); g = gb.load()
for y in range(H):
    for x in range(W):
        if fp[x,y] == 0: g[x,y] = 255
gb = gb.filter(ImageFilter.MaxFilter(3))  # cover the antialiased rim

# 2. Gallbladder cut-out: original pixels inside a soft mask.
soft = gb.filter(ImageFilter.GaussianBlur(0.8))
cut = im.copy(); ca = ImageChops.multiply(im.getchannel('A'), soft); cut.putalpha(ca)
cut.save(f'{outdir}/liver-gallbladder.png', optimize=True)

# 3. Liver base: gallbladder removed; where the liver plausibly continues underneath
#    (inside a morphological closing of the liver silhouette) paint liver texture in.
alpha = im.getchannel('A')
liver_only = ImageChops.subtract(alpha.point(lambda a: 255 if a > 8 else 0), gb)
# body of the gallbladder only (an opening removes the thin duct), plus a fringe margin
body = gb.filter(ImageFilter.MinFilter(15)).filter(ImageFilter.MaxFilter(21))
wide = gb.filter(ImageFilter.MaxFilter(7))
solid = alpha.point(lambda a: 255 if a > 200 else 0).filter(ImageFilter.MinFilter(5))
closed = ImageChops.multiply(body, solid)
gb_remove = gb
cp = closed.load(); gp = gb_remove.load(); lp = liver_only.load()
base = im.copy(); bp = base.load()
todo = set()
for y in range(H):
    for x in range(W):
        if gp[x,y]:
            if cp[x,y] > 128: todo.add((x,y))
            bp[x,y] = (0,0,0,0)
# fill with real liver texture from the neighbouring lobe, nearest offset that lands on liver
orig = im.load()
def liver_px(x, y):
    if 0 <= x < W and 0 <= y < H:
        c = orig[x, y]
        if c[3] > 200 and not gp[x, y] and c[0] > c[1] * 1.6:
            return c
    return None
for (x, y) in todo:
    for dx, dy in ((-110, -20), (-90, -60), (-130, 10), (40, -120), (-70, -110), (0, -150)):
        c = liver_px(x + dx, y + dy)
        if c:
            bp[x, y] = (int(c[0] * 0.8), int(c[1] * 0.8), int(c[2] * 0.8), 255)
            break
patch = Image.new('L', (W, H), 0); pp = patch.load()
for (x, y) in todo: pp[x, y] = 255
blur = base.filter(ImageFilter.GaussianBlur(1.5))
base = Image.composite(blur, base, patch.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(2)))
base.save(f'{outdir}/liver-base.png', optimize=True)
print('ok', W, H)
