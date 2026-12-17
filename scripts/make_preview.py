#!/usr/bin/env python3
"""Генерация social-preview (1280x640) для репозитория gphotos-swipe.
Тёмный минимализм в духе UI приложения: карточка-фото, штампы УДАЛИТЬ/ОСТАВИТЬ, пилюля-бар."""
from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H = 1280, 640
BG = (13, 15, 18)
CARD = (20, 22, 26)
BORDER = (34, 38, 44)
RED = (255, 92, 92)
GREEN = (52, 211, 153)
BLUE1 = (47, 111, 235)
BLUE2 = (36, 86, 196)
GRAY = (154, 163, 175)

img = Image.new("RGB", (W, H), BG)
d = ImageDraw.Draw(img)

def font(sz, bold=False):
    paths = [
        "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
    ]
    for p in paths:
        try:
            return ImageFont.truetype(p, sz)
        except OSError:
            continue
    return ImageFont.load_default()

def rrect(draw, box, r, fill, outline=None, width=1):
    draw.rounded_rectangle(box, radius=r, fill=fill, outline=outline, width=width)

# --- фоновая сетка-намёк на фото (размытые цветные блоки) ---
tiles = [(70, 130, 160), (140, 90, 60), (60, 110, 140), (120, 70, 100), (90, 120, 80), (150, 110, 70)]
grid = Image.new("RGB", (W, H), BG)
gd = ImageDraw.Draw(grid)
tw, th = 220, 170
for row in range(4):
    for col in range(7):
        c = tiles[(row * 7 + col) % len(tiles)]
        x0, y0 = col * tw + 10, row * th + 10
        gd.rectangle([x0, y0, x0 + tw - 16, y0 + th - 16], fill=c)
grid = grid.filter(ImageFilter.GaussianBlur(18))
img.paste(grid, (0, 0))
# затемнение фона
veil = Image.new("RGB", (W, H), BG)
img = Image.blend(img, veil, 0.55)
d = ImageDraw.Draw(img)

# --- центральная карточка ---
cw, ch = 460, 460
cx, cy = (W - cw) // 2, (H - ch) // 2 - 10
# тень
sh = Image.new("RGBA", (W, H), (0, 0, 0, 0))
sd = ImageDraw.Draw(sh)
sd.rounded_rectangle([cx - 6, cy + 14, cx + cw + 6, cy + ch + 22], radius=34, fill=(0, 0, 0, 140))
sh = sh.filter(ImageFilter.GaussianBlur(16))
img.paste(sh, (0, 0), sh)
d = ImageDraw.Draw(img)
rrect(d, [cx, cy, cx + cw, cy + ch], 34, CARD, BORDER, 2)
# внутреннее «фото» — градиент
photo = Image.new("RGB", (cw - 24, ch - 24))
pd = ImageDraw.Draw(photo)
for y in range(ch - 24):
    t = y / (ch - 24)
    pd.line([(0, y), (cw - 24, y)], fill=(int(40 + 90 * t), int(50 + 70 * t), int(80 + 100 * (1 - t))))
img.paste(photo, (cx + 12, cy + 12))
d = ImageDraw.Draw(img)

# --- штамп УДАЛИТЬ (слева, наклон) ---
def badge(text, color, bx, by, angle):
    bw, bh = 190, 52
    b = Image.new("RGBA", (bw, bh), (0, 0, 0, 0))
    bd = ImageDraw.Draw(b)
    bd.rounded_rectangle([2, 2, bw - 2, bh - 2], radius=14, outline=color, width=3)
    f = font(26, True)
    tw2 = bd.textlength(text, font=f)
    bd.text(((bw - tw2) / 2, (bh - 34) / 2), text, font=f, fill=color)
    b = b.rotate(angle, expand=True, resample=Image.BICUBIC)
    img.paste(b, (bx, by), b)

badge("УДАЛИТЬ", RED, cx - 90, cy + 40, -12)
badge("ОСТАВИТЬ", GREEN, cx + cw - 110, cy + 40, 12)

# --- стрелки ← → ---
f_big = font(44, True)
d.text((cx - 160, cy + ch - 90), "←", font=f_big, fill=RED)
d.text((cx + cw + 120, cy + ch - 90), "→", font=f_big, fill=GREEN)

# --- пилюля-бар снизу ---
bar_w, bar_h = 340, 60
bx0 = (W - bar_w) // 2
by0 = H - 90
rrect(d, [bx0, by0, bx0 + bar_w, by0 + bar_h], 30, (22, 25, 31), BORDER, 1)
# синяя градиентная кнопка «Собрать» внутри
kw, kh = 160, 44
kx, ky = bx0 + 14, by0 + 8
for x in range(kw):
    t = x / kw
    d.line([(kx + x, ky), (kx + x, ky + kh)], fill=(int(BLUE1[0] + (BLUE2[0] - BLUE1[0]) * t),
                                                int(BLUE1[1] + (BLUE2[1] - BLUE1[1]) * t),
                                                int(BLUE1[2] + (BLUE2[2] - BLUE1[2]) * t)))
rrect(d, [kx, ky, kx + kw, ky + kh], 22, None)
f_btn = font(20, True)
tw3 = d.textlength("Собрать", font=f_btn)
d.text((kx + (kw - tw3) / 2, ky + 10), "Собрать", font=f_btn, fill=(255, 255, 255))
# ручная иконка обновления: дуга со стрелкой (глиф ⟳ отсутствует в системных шрифтах)
ar_cx, ar_cy, ar_r = bx0 + 218, by0 + 30, 13
d.arc([ar_cx - ar_r, ar_cy - ar_r, ar_cx + ar_r, ar_cy + ar_r], start=300, end=240, fill=GRAY, width=3)
d.polygon([(ar_cx + ar_r - 2, ar_cy - ar_r - 3), (ar_cx + ar_r + 6, ar_cy - ar_r + 4), (ar_cx + ar_r - 8, ar_cy - ar_r + 5)], fill=GRAY)
f_sm = font(16)
d.text((bx0 + 252, by0 + 20), "Выйти", font=f_sm, fill=(107, 114, 128))

# --- заголовок сверху ---
f_title = font(30, True)
title = "Photos Swipe"
tw4 = d.textlength(title, font=f_title)
d.text(((W - tw4) / 2, 26), title, font=f_title, fill=(230, 232, 235))
f_sub = font(17)
sub = "свайп влево — корзина · вправо — оставить"
tw5 = d.textlength(sub, font=f_sub)
d.text(((W - tw5) / 2, 64), sub, font=f_sub, fill=GRAY)

img.save("social-preview.png", optimize=True)
print("OK social-preview.png", img.size)