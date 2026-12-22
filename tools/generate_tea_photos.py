# -*- coding: utf-8 -*-
"""
Временные фотографии для чайного сервиза «Горный пейзаж».

Создаёт assets/products/serviz1.jpg … serviz4.jpg — четыре кадра набора
в тёмной студийной подаче магазина.

Это заглушки: когда появятся настоящие снимки, просто замените файлы
с теми же именами, размер страницы и логика не изменятся.

Запуск из корня проекта:
    python tools/generate_tea_photos.py
"""

from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "products"
OUT.mkdir(parents=True, exist_ok=True)

W, H = 1600, 1200
BG_TOP = (38, 38, 44)
BG_BOTTOM = (19, 19, 23)
CERAMIC = (206, 206, 214)
CERAMIC_DARK = (150, 150, 160)
BAMBOO = (176, 140, 92)
BAMBOO_DARK = (128, 98, 62)
CASE = (44, 44, 52)
CASE_EDGE = (92, 92, 104)
GLOW = (42, 171, 238)


def vertical_gradient(size, top, bottom):
    """Фон с вертикальным градиентом."""
    img = Image.new("RGB", (1, size[1]))
    px = img.load()
    for y in range(size[1]):
        t = y / (size[1] - 1)
        px[0, y] = tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
    return img.resize(size, Image.BILINEAR)


def add_glow(img, center, radius, color, strength=70):
    """Мягкое световое пятно — как в студийной съёмке."""
    # Работаем в RGB: складываем RGB-часть фона и пятно, альфу возвращаем.
    has_alpha = img.mode == "RGBA"
    rgb = img.convert("RGB") if has_alpha else img

    layer = Image.new("RGB", rgb.size, (0, 0, 0))
    draw = ImageDraw.Draw(layer)
    steps = 26
    for i in range(steps, 0, -1):
        r = radius * i / steps
        alpha = int(strength * (1 - i / steps))
        draw.ellipse(
            [center[0] - r, center[1] - r, center[0] + r, center[1] + r],
            fill=tuple(int(c * alpha / 255) for c in color),
        )
    layer = layer.filter(ImageFilter.GaussianBlur(60))
    result = ImageChops.add(rgb, layer)

    if has_alpha:
        result = result.convert("RGBA")
        result.putalpha(img.getchannel("A"))
    return result


def ellipse_shadow(draw, cx, cy, rx, ry, opacity=90):
    """Мягкая тень под предметом."""
    draw.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], fill=(0, 0, 0, opacity))


def bowl(draw, cx, cy, r, color=CERAMIC):
    """Пиала: полусфера."""
    draw.ellipse([cx - r, cy - r * 0.34, cx + r, cy + r * 0.34], fill=color)
    draw.ellipse(
        [cx - r * 0.82, cy - r * 0.26, cx + r * 0.82, cy + r * 0.26],
        fill=tuple(max(0, c - 34) for c in color),
    )


def make_scene(seed):
    """Разные композиции для четырёх кадров."""
    base = vertical_gradient((W, H), BG_TOP, BG_BOTTOM).convert("RGBA")
    base = add_glow(base, (1120, 300), 700, GLOW, 70)
    # Тёплое пятно справа, чтобы керамика читалась
    base = add_glow(base, (520, 420), 620, (255, 240, 220), 48)

    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)

    if seed == 1:
        # Общий вид: чабань с посудой
        ellipse_shadow(d, 800, 900, 520, 70, 120)
        # Бамбуковая чабань
        d.rounded_rectangle([420, 640, 1180, 900], radius=26, fill=BAMBOO_DARK)
        d.rounded_rectangle([440, 660, 1160, 880], radius=18, fill=BAMBOO)
        for x in range(470, 1160, 46):
            d.line([(x, 668), (x, 872)], fill=tuple(max(0, c - 26) for c in BAMBOO), width=3)
        # Гайвань
        d.ellipse([640, 470, 960, 700], fill=CERAMIC)
        d.ellipse([676, 500, 924, 668], fill=CERAMIC_DARK)
        d.rounded_rectangle([740, 430, 860, 470], radius=20, fill=CERAMIC)
        # Чахай
        d.ellipse([1010, 560, 1140, 690], fill=CERAMIC)
        d.ellipse([1026, 576, 1124, 674], fill=CERAMIC_DARK)
        # Пиалы в ряд
        for i, x in enumerate((470, 590, 710)):
            bowl(d, x, 822, 62)

    elif seed == 2:
        # Крупный план гайвани
        ellipse_shadow(d, 800, 980, 420, 56, 120)
        d.ellipse([300, 330, 1300, 1010], fill=CERAMIC)
        d.ellipse([400, 400, 1200, 950], fill=CERAMIC_DARK)
        d.ellipse([480, 470, 1120, 900], fill=tuple(min(255, c + 16) for c in CERAMIC))
        d.rounded_rectangle([700, 240, 900, 340], radius=40, fill=CERAMIC)
        # Надпись-роспись туманных гор (символически)
        d.polygon([(560, 700), (700, 560), (840, 700)], fill=(120, 150, 170))
        d.polygon([(760, 700), (930, 520), (1100, 700)], fill=(96, 126, 148))

    elif seed == 3:
        # Шесть пиал в два ряда
        ellipse_shadow(d, 800, 980, 560, 60, 120)
        for row, y in enumerate((560, 800)):
            for col in range(3):
                x = 420 + col * 380 + (190 if row else 0)
                bowl(d, x, y, 120)
                d.ellipse([x - 74, y - 22, x + 74, y + 22], fill=(250, 250, 252))

    else:
        # Дорожный кейс на молнии
        ellipse_shadow(d, 800, 990, 560, 66, 120)
        d.rounded_rectangle([300, 360, 1300, 960], radius=48, fill=CASE)
        d.rounded_rectangle([330, 390, 1270, 930], radius=40, fill=CASE_EDGE)
        d.rounded_rectangle([360, 420, 1240, 900], radius=32, fill=CASE)
        # Молния по центру
        d.line([(360, 660), (1240, 660)], fill=(120, 120, 132), width=10)
        for x in range(370, 1240, 26):
            d.line([(x, 650), (x, 670)], fill=(170, 170, 182), width=3)
        # Ручка
        d.rounded_rectangle([700, 250, 900, 330], radius=30, fill=CASE_EDGE)
        # Проблеск керамики внутри
        d.ellipse([560, 480, 760, 620], fill=CERAMIC)
        d.ellipse([840, 480, 1040, 620], fill=CERAMIC_DARK)

    composed = Image.alpha_composite(base, layer)

    # Виньетка по краям — премиальная подача
    vignette = Image.new("L", (W, H), 0)
    vd = ImageDraw.Draw(vignette)
    vd.ellipse([-260, -260, W + 260, H + 260], fill=255)
    vignette = vignette.filter(ImageFilter.GaussianBlur(180))
    dark = Image.new("RGBA", (W, H), (0, 0, 0, 110))
    composed = Image.composite(composed, Image.alpha_composite(composed, dark), vignette)

    return composed.convert("RGB")


def main():
    for i in range(1, 5):
        image = make_scene(i)
        path = OUT / f"serviz{i}.jpg"
        image.save(path, "JPEG", quality=88, optimize=True, progressive=True)
        print(f"{path.name}: {path.stat().st_size // 1024} КБ")


if __name__ == "__main__":
    main()
