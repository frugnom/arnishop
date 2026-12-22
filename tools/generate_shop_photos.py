# -*- coding: utf-8 -*-
"""
Временные фотографии для новых товаров ARNISHOP.

Создаёт недостающие файлы в assets/products/:
    kurtka-black.jpg, kurtka-brown.jpg   — куртка-бомбер
    puer1.jpg, puer2.jpg                 — шу пуэр
    tiguanin1.jpg, tiguanin2.jpg         — Те Гуань Инь
    dahunpao.jpg                         — Да Хун Пао

Это заглушки в тёмной студийной подаче магазина. Когда появятся настоящие
снимки, просто замените файлы с теми же именами.

Запуск из корня проекта:
    python tools/generate_shop_photos.py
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
TIN = (58, 58, 66)
TIN_EDGE = (128, 128, 142)
TEA_DARK = (74, 48, 34)
TEA_LIGHT = (128, 92, 60)
PAPER = (196, 176, 146)
GLOW = (42, 171, 238)


def gradient(size, top, bottom):
    img = Image.new("RGB", (1, size[1]))
    px = img.load()
    for y in range(size[1]):
        t = y / (size[1] - 1)
        px[0, y] = tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
    return img.resize(size, Image.BILINEAR)


def add_glow(img, center, radius, color, strength=70):
    """Мягкое студийное пятно света."""
    has_alpha = img.mode == "RGBA"
    rgb = img.convert("RGB") if has_alpha else img
    layer = Image.new("RGB", rgb.size, (0, 0, 0))
    d = ImageDraw.Draw(layer)
    steps = 26
    for i in range(steps, 0, -1):
        r = radius * i / steps
        alpha = int(strength * (1 - i / steps))
        d.ellipse(
            [center[0] - r, center[1] - r, center[0] + r, center[1] + r],
            fill=tuple(int(c * alpha / 255) for c in color),
        )
    layer = layer.filter(ImageFilter.GaussianBlur(60))
    result = ImageChops.add(rgb, layer)
    if has_alpha:
        result = result.convert("RGBA")
        result.putalpha(img.getchannel("A"))
    return result


def studio():
    base = gradient((W, H), BG_TOP, BG_BOTTOM).convert("RGBA")
    base = add_glow(base, (1150, 280), 700, GLOW, 62)
    base = add_glow(base, (500, 430), 600, (255, 240, 220), 44)
    return base


def shadow(d, cx, cy, rx, ry, opacity=110):
    d.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], fill=(0, 0, 0, opacity))


def draw_jacket(draw, body, body_dark):
    """Куртка-бомбер: силуэт с воротником, молнией и эластичным поясом."""
    light = tuple(min(255, c + 26) for c in body)
    mid = body

    # Рукава — сужаются к манжетам (полигоны, а не прямоугольники)
    draw.polygon([(560, 340), (430, 380), (372, 780), (470, 800), (520, 470)], fill=body_dark)
    draw.polygon([(1040, 340), (1170, 380), (1228, 780), (1130, 800), (1080, 470)], fill=body_dark)

    # Корпус с мягкими плечами
    draw.rounded_rectangle([552, 318, 1048, 890], radius=46, fill=mid)
    # Блик по левому краю корпуса — объём
    draw.rounded_rectangle([566, 340, 660, 872], radius=40, fill=light)

    # Воротник-стойка с отложными уголками
    draw.polygon([(600, 318), (1000, 318), (958, 372), (790, 396), (642, 372)], fill=body_dark)
    draw.polygon([(640, 372), (790, 396), (700, 440)], fill=body_dark)
    draw.polygon([(958, 372), (790, 396), (884, 440)], fill=body_dark)

    # Молния и бегунок
    draw.rectangle([792, 320, 808, 884], fill=(168, 168, 180))
    draw.rounded_rectangle([784, 540, 816, 586], radius=8, fill=(206, 206, 218))

    # Эластичный пояс
    draw.rounded_rectangle([560, 828, 1040, 890], radius=28, fill=body_dark)
    for x in range(596, 1004, 22):
        draw.line([(x, 840), (x, 878)], fill=tuple(max(0, c - 10) for c in body_dark), width=5)

    # Манжеты
    draw.rounded_rectangle([372, 754, 500, 800], radius=20, fill=body_dark)
    draw.rounded_rectangle([1100, 754, 1228, 800], radius=20, fill=body_dark)

    # Замшевая фактура
    for y in range(470, 820, 30):
        draw.line([(674, y), (1000, y)], fill=tuple(min(255, c + 10) for c in mid), width=2)


def scene_jacket(color, dark):
    base = studio()
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    shadow(d, 800, 940, 430, 56, 120)
    draw_jacket(d, color, dark)
    return Image.alpha_composite(base, layer)


def draw_tin(draw, cx, cy, w, h, body=TIN, edge=TIN_EDGE, label_color=PAPER, label=True):
    """Жестяная банка чая."""
    draw.rounded_rectangle([cx - w // 2, cy - h // 2, cx + w // 2, cy + h // 2], radius=26, fill=body)
    # Крышка
    draw.rounded_rectangle([cx - w // 2, cy - h // 2, cx + w // 2, cy - h // 2 + 70], radius=22, fill=edge)
    # Этикетка
    if label:
        draw.rounded_rectangle(
            [cx - w // 2 + 34, cy - h // 2 + 130, cx + w // 2 - 34, cy + h // 2 - 70],
            radius=14,
            fill=label_color,
        )
        # «Иероглифы» — ряд штрихов
        for i in range(3):
            y = cy - h // 2 + 200 + i * 70
            draw.line([(cx - 60, y), (cx + 60, y)], fill=(96, 76, 56), width=12)
        draw.line([(cx, cy - h // 2 + 150), (cx, cy - h // 2 + 170)], fill=(96, 76, 56), width=8)


def scene_tin(seed, label_color=PAPER):
    base = studio()
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    shadow(d, 800, 960, 330, 54, 120)

    if seed == 1:
        draw_tin(d, 800, 620, 420, 620, label_color=label_color)
    else:
        # Две банки рядом
        draw_tin(d, 660, 650, 360, 540, label_color=label_color)
        draw_tin(d, 980, 620, 400, 600, label_color=label_color)

    # Рассыпанный чай у основания
    for i, x in enumerate(range(520, 1120, 46)):
        y = 930 + (i % 3) * 12
        d.ellipse([x, y, x + 34, y + 14], fill=TEA_LIGHT if i % 2 else TEA_DARK)

    return Image.alpha_composite(base, layer)


def scene_puer(seed):
    base = studio()
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    shadow(d, 800, 950, 400, 56, 120)

    if seed == 1:
        # Блин в обёртке
        d.ellipse([420, 300, 1180, 920], fill=PAPER)
        d.ellipse([470, 350, 1130, 870], fill=(178, 158, 128))
        # Вдавленная середина
        d.ellipse([700, 560, 900, 700], fill=(166, 146, 116))
        for i in range(4):
            y = 430 + i * 90
            d.line([(640, y), (960, y)], fill=(96, 76, 56), width=14)
    else:
        # Распакованный блин: видны слои прессованного листа
        d.ellipse([380, 340, 1220, 900], fill=TEA_DARK)
        d.ellipse([430, 380, 1170, 860], fill=TEA_LIGHT)
        for r in range(500, 260, -40):
            d.ellipse([800 - r, 620 - r * 0.42, 800 + r, 620 + r * 0.42], outline=(96, 64, 44), width=6)
        # Отломанный кусочек
        d.rounded_rectangle([1100, 820, 1300, 940], radius=26, fill=TEA_DARK)

    return Image.alpha_composite(base, layer)


def vignette(img):
    v = Image.new("L", (W, H), 0)
    ImageDraw.Draw(v).ellipse([-260, -260, W + 260, H + 260], fill=255)
    v = v.filter(ImageFilter.GaussianBlur(180))
    dark = Image.new("RGBA", (W, H), (0, 0, 0, 110))
    return Image.composite(img, Image.alpha_composite(img, dark), v).convert("RGB")


def main():
    jobs = [
        ("kurtka-black.jpg", scene_jacket((84, 84, 94), (58, 58, 68))),
        ("kurtka-brown.jpg", scene_jacket((124, 88, 58), (92, 64, 42))),
        ("puer1.jpg", scene_puer(1)),
        ("puer2.jpg", scene_puer(2)),
        ("tiguanin1.jpg", scene_tin(1, 2)),
        ("tiguanin2.jpg", scene_tin(2, 2)),
        # Да Хун Пао — тёмная банка с красноватой этикеткой, чтобы отличалась
        ("dahunpao.jpg", scene_tin(1, (170, 84, 68))),
    ]

    for name, image in jobs:
        path = OUT / name
        vignette(image).save(path, "JPEG", quality=88, optimize=True, progressive=True)
        print(f"{name}: {path.stat().st_size // 1024} КБ")


if __name__ == "__main__":
    main()
