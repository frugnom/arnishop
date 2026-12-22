# -*- coding: utf-8 -*-
"""
ARNISHOP — генератор тёмных SVG-заглушек для карточек товаров.

Запуск из корня проекта:
    python tools/generate_assets.py

Создаёт:
    assets/p1.svg … assets/p10.svg  — карточки товаров
    assets/hero.svg                 — изображение для главного баннера
    assets/favicon.svg              — иконка сайта

Все изображения выдержаны в единой тёмной палитре магазина,
поэтому не выбиваются из дизайна и не требуют растровых фото.
"""

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
ASSETS.mkdir(exist_ok=True)

W, H = 800, 600

# --- Палитра (совпадает с CSS-переменными style.css) -------------------------
# Изображения должны быть заметно светлее фона карточки (#141417),
# иначе товар «утопает» в тёмном фоне витрины.
BG_TOP = "#26262C"
BG_BOTTOM = "#131317"
BODY_LIGHT = "#8C8C99"
BODY_DARK = "#2A2A32"
METAL_LIGHT = "#B9B9C6"
METAL_DARK = "#3A3A44"
GLOW = "#2AABEE"


def svg(inner: str, key: str, glow_xy=(640, 120), glow_r=210) -> str:
    """Оборачивает художественную часть в общий тёмный «фон студии»."""
    gx, gy = glow_xy
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img">
  <defs>
    <linearGradient id="bg{key}" x1="0" y1="0" x2="0.35" y2="1">
      <stop offset="0" stop-color="{BG_TOP}"/>
      <stop offset="1" stop-color="{BG_BOTTOM}"/>
    </linearGradient>
    <radialGradient id="glow{key}" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="{GLOW}" stop-opacity="0.30"/>
      <stop offset="1" stop-color="{GLOW}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="body{key}" x1="0" y1="0" x2="0.45" y2="1">
      <stop offset="0" stop-color="{BODY_LIGHT}"/>
      <stop offset="1" stop-color="{BODY_DARK}"/>
    </linearGradient>
    <linearGradient id="metal{key}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="{METAL_LIGHT}"/>
      <stop offset="0.5" stop-color="#2A2A31"/>
      <stop offset="1" stop-color="{METAL_DARK}"/>
    </linearGradient>
    <linearGradient id="sheen{key}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.30"/>
      <stop offset="0.45" stop-color="#FFFFFF" stop-opacity="0.08"/>
      <stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/>
    </linearGradient>
    <filter id="soft{key}" x="-40%" y="-40%" width="180%" height="180%">
      <feDropShadow dx="0" dy="26" stdDeviation="22" flood-color="#000000" flood-opacity="0.55"/>
    </filter>
  </defs>
  <rect width="{W}" height="{H}" fill="url(#bg{key})"/>
  <circle cx="{gx}" cy="{gy}" r="{glow_r}" fill="url(#glow{key})"/>
  <!-- Мягкое световое пятно за товаром: отделяет объект от фона -->
  <ellipse cx="400" cy="330" rx="270" ry="230" fill="#FFFFFF" opacity="0.045"/>
  <ellipse cx="400" cy="518" rx="215" ry="24" fill="#000000" opacity="0.55"/>
  <g filter="url(#soft{key})">
{inner}
  </g>
</svg>
"""


# --- 1. Наушники -------------------------------------------------------------
def art_headphones() -> str:
    return """    <path d="M262 330a138 138 0 0 1 276 0" fill="none" stroke="url(#metalheadphones)" stroke-width="26" stroke-linecap="round"/>
    <path d="M262 330a138 138 0 0 1 276 0" fill="none" stroke="#9AA0AA" stroke-width="4" stroke-linecap="round" opacity="0.35"/>
    <rect x="210" y="298" width="86" height="158" rx="43" fill="url(#bodyheadphones)"/>
    <rect x="504" y="298" width="86" height="158" rx="43" fill="url(#bodyheadphones)"/>
    <rect x="224" y="314" width="58" height="126" rx="29" fill="#1E1E24"/>
    <rect x="518" y="314" width="58" height="126" rx="29" fill="#1E1E24"/>
    <rect x="224" y="314" width="58" height="126" rx="29" fill="url(#sheenheadphones)"/>
    <rect x="518" y="314" width="58" height="126" rx="29" fill="url(#sheenheadphones)"/>
    <circle cx="253" cy="377" r="7" fill="#2AABEE" opacity="0.85"/>
    <circle cx="547" cy="377" r="7" fill="#2AABEE" opacity="0.85"/>
    <rect x="372" y="286" width="56" height="10" rx="5" fill="#9A9AA8"/>"""


# --- 2. Смарт-часы -----------------------------------------------------------
def art_watch() -> str:
    return """    <rect x="352" y="118" width="96" height="150" rx="34" fill="url(#bodywatch)"/>
    <rect x="352" y="346" width="96" height="150" rx="34" fill="url(#bodywatch)"/>
    <rect x="366" y="132" width="68" height="26" rx="13" fill="#121216" opacity="0.7"/>
    <rect x="366" y="456" width="68" height="26" rx="13" fill="#121216" opacity="0.7"/>
    <rect x="296" y="212" width="208" height="196" rx="52" fill="url(#metalwatch)"/>
    <rect x="308" y="224" width="184" height="172" rx="42" fill="#0F0F13"/>
    <rect x="308" y="224" width="184" height="172" rx="42" fill="url(#sheenwatch)"/>
    <rect x="498" y="278" width="12" height="34" rx="6" fill="#9A9AA8"/>
    <circle cx="400" cy="310" r="42" fill="none" stroke="#2AABEE" stroke-width="6" opacity="0.9" stroke-dasharray="198 66" stroke-linecap="round" transform="rotate(-90 400 310)"/>
    <circle cx="400" cy="310" r="42" fill="none" stroke="#2E2E36" stroke-width="6"/>
    <path d="M400 286v26l17 12" fill="none" stroke="#FFFFFF" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="400" cy="310" r="4" fill="#FFFFFF"/>"""


# --- 3. Портативная колонка --------------------------------------------------
def art_speaker() -> str:
    return """    <rect x="272" y="180" width="256" height="288" rx="66" fill="url(#bodyspeaker)"/>
    <rect x="272" y="180" width="256" height="288" rx="66" fill="url(#sheenspeaker)"/>
    <circle cx="400" cy="290" r="82" fill="#121216"/>
    <circle cx="400" cy="290" r="82" fill="none" stroke="#5A5A68" stroke-width="3"/>
    <circle cx="400" cy="290" r="58" fill="#1A1A20"/>
    <circle cx="400" cy="290" r="58" fill="none" stroke="#4A4A56" stroke-width="2"/>
    <circle cx="400" cy="290" r="30" fill="url(#metalspeaker)"/>
    <circle cx="400" cy="290" r="12" fill="#121216"/>
    <rect x="330" y="398" width="140" height="42" rx="21" fill="#1E1E24"/>
    <circle cx="360" cy="419" r="8" fill="#2AABEE" opacity="0.9"/>
    <rect x="382" y="416" width="42" height="6" rx="3" fill="#70707E"/>
    <rect x="436" y="416" width="18" height="6" rx="3" fill="#70707E"/>"""


# --- 4. Настольная лампа -----------------------------------------------------
def art_lamp() -> str:
    return """    <path d="M330 470h150l-26-40H356z" fill="url(#metallamp)"/>
    <rect x="386" y="150" width="14" height="290" rx="7" fill="url(#metallamp)"/>
    <circle cx="393" cy="150" r="16" fill="url(#metallamp)"/>
    <path d="M393 150h96" stroke="url(#metallamp)" stroke-width="14" stroke-linecap="round"/>
    <path d="M452 138h84l30 78H430z" fill="url(#bodylamp)"/>
    <path d="M452 138h84l30 78H430z" fill="url(#sheenlamp)"/>
    <ellipse cx="492" cy="216" rx="68" ry="14" fill="#2AABEE" opacity="0.55"/>
    <ellipse cx="492" cy="222" rx="52" ry="9" fill="#BFE6FA" opacity="0.85"/>
    <path d="M436 226h112l64 152H372z" fill="#2AABEE" opacity="0.10"/>
    <ellipse cx="492" cy="382" rx="122" ry="42" fill="#2AABEE" opacity="0.13"/>
    <rect x="300" y="466" width="200" height="14" rx="7" fill="#3C3C46"/>"""


# --- 5. Аромадиффузор --------------------------------------------------------
def art_diffuser() -> str:
    return """    <path d="M330 300c0-52 30-64 30-96h80c0 32 30 44 30 96v168c0 18-14 32-32 32H362c-18 0-32-14-32-32z" fill="url(#bodydiffuser)" opacity="0.85"/>
    <path d="M330 300c0-52 30-64 30-96h80c0 32 30 44 30 96v168c0 18-14 32-32 32H362c-18 0-32-14-32-32z" fill="url(#sheendiffuser)"/>
    <path d="M334 380h132v88c0 18-14 32-32 32H366c-18 0-32-14-32-32z" fill="#121216" opacity="0.55"/>
    <path d="M344 388h112v80c0 16-12 28-28 28h-56c-16 0-28-12-28-28z" fill="#2AABEE" opacity="0.16"/>
    <rect x="376" y="186" width="48" height="22" rx="11" fill="url(#metaldiffuser)"/>
    <path d="M400 176c-14-16 10-26 0-42-10-16 12-22 2-36" fill="none" stroke="#9CA3AF" stroke-width="5" stroke-linecap="round" opacity="0.5"/>
    <path d="M424 178c-12-14 8-24 0-38-8-14 10-20 2-32" fill="none" stroke="#9CA3AF" stroke-width="4" stroke-linecap="round" opacity="0.32"/>
    <rect x="342" y="470" width="116" height="7" rx="3.5" fill="#2AABEE" opacity="0.8"/>"""


# --- 6. Термокружка ----------------------------------------------------------
def art_tumbler() -> str:
    return """    <path d="M330 176h140l-14 236c-1 22-18 38-40 38h-32c-22 0-39-16-40-38z" fill="url(#bodytumbler)"/>
    <path d="M330 176h140l-3 46H333z" fill="#121216" opacity="0.5"/>
    <path d="M324 168h152v20a10 10 0 0 1-10 10H334a10 10 0 0 1-10-10z" fill="url(#metaltumbler)"/>
    <path d="M344 176h22l-12 240" stroke="#FFFFFF" stroke-width="7" opacity="0.13" stroke-linecap="round"/>
    <rect x="352" y="300" width="96" height="72" rx="12" fill="#141417" opacity="0.9"/>
    <path d="M372 336h34M410 336h18" stroke="#9CA3AF" stroke-width="5" stroke-linecap="round" opacity="0.75"/>
    <rect x="356" y="462" width="88" height="8" rx="4" fill="#2AABEE" opacity="0.65"/>"""


# --- 7. Держатель для телефона ----------------------------------------------
def art_holder() -> str:
    return """    <rect x="330" y="120" width="150" height="290" rx="30" fill="#1E1E24" stroke="url(#metalholder)" stroke-width="6"/>
    <rect x="346" y="140" width="118" height="250" rx="18" fill="#0F0F13"/>
    <rect x="346" y="140" width="118" height="250" rx="18" fill="url(#sheenholder)" opacity="0.6"/>
    <circle cx="405" cy="300" r="34" fill="url(#metalholder)"/>
    <circle cx="405" cy="300" r="17" fill="#121216"/>
    <path d="M405 340v92" stroke="url(#metalholder)" stroke-width="18" stroke-linecap="round"/>
    <path d="M296 470h220" stroke="url(#metalholder)" stroke-width="26" stroke-linecap="round"/>
    <path d="M356 470v-46h98v46" fill="none" stroke="#4A4A56" stroke-width="9" stroke-linejoin="round"/>
    <rect x="362" y="474" width="86" height="14" rx="7" fill="#121216"/>"""


# --- 8. Компрессор -----------------------------------------------------------
def art_compressor() -> str:
    return """    <rect x="286" y="212" width="228" height="248" rx="34" fill="url(#bodycompressor)"/>
    <rect x="286" y="212" width="228" height="248" rx="34" fill="url(#sheencompressor)"/>
    <rect x="306" y="238" width="188" height="96" rx="18" fill="#0F0F13"/>
    <rect x="322" y="262" width="76" height="46" rx="8" fill="#2AABEE" opacity="0.18"/>
    <text x="360" y="294" font-family="Inter, Arial, sans-serif" font-size="30" font-weight="700" fill="#2AABEE" text-anchor="middle">2.2</text>
    <circle cx="446" cy="284" r="26" fill="none" stroke="#70707E" stroke-width="5"/>
    <circle cx="446" cy="284" r="8" fill="#70707E"/>
    <rect x="312" y="368" width="176" height="16" rx="8" fill="#1E1E24"/>
    <circle cx="330" cy="432" r="20" fill="#121216" stroke="#5A5A68" stroke-width="3"/>
    <path d="M330 414v36M312 432h36" stroke="#8A8A98" stroke-width="4" stroke-linecap="round"/>
    <path d="M500 400c40 0 52 26 82 26" fill="none" stroke="#4A4A56" stroke-width="14" stroke-linecap="round"/>
    <rect x="572" y="410" width="34" height="32" rx="9" fill="url(#metalcompressor)"/>"""


# --- 9. Органайзер в багажник ----------------------------------------------
def art_organizer() -> str:
    return """    <path d="M286 262l134-54 134 54-134 54z" fill="url(#metalorganizer)"/>
    <path d="M286 262v186l134 54V316z" fill="url(#bodyorganizer)"/>
    <path d="M420 316v186l134-54V262z" fill="#2E2E36"/>
    <path d="M420 316v186l134-54V262z" fill="url(#sheenorganizer)" opacity="0.5"/>
    <path d="M353 235v186l134 54" fill="none" stroke="#0A0A0C" stroke-width="4" opacity="0.7"/>
    <path d="M286 322l134 54 134-54" fill="none" stroke="#0A0A0C" stroke-width="4" opacity="0.5"/>
    <rect x="352" y="380" width="68" height="34" rx="9" fill="#1E1E24" stroke="#5A5A68" stroke-width="2"/>
    <path d="M366 397h40" stroke="#2AABEE" stroke-width="4" stroke-linecap="round"/>
    <circle cx="330" cy="300" r="7" fill="#2AABEE" opacity="0.7"/>
    <circle cx="510" cy="300" r="7" fill="#2AABEE" opacity="0.7"/>"""


# --- 10. Рюкзак --------------------------------------------------------------
def art_backpack() -> str:
    return """    <path d="M330 236c0-52 31-84 70-84s70 32 70 84" fill="none" stroke="#4A4A56" stroke-width="16" stroke-linecap="round"/>
    <path d="M316 288c0-46 38-76 84-76s84 30 84 76v152c0 26-20 46-46 46H362c-26 0-46-20-46-46z" fill="url(#bodybackpack)"/>
    <path d="M316 288c0-46 38-76 84-76s84 30 84 76v152c0 26-20 46-46 46H362c-26 0-46-20-46-46z" fill="url(#sheenbackpack)" opacity="0.7"/>
    <path d="M344 300h112v74c0 12-10 22-22 22h-68c-12 0-22-10-22-22z" fill="#121216" opacity="0.75"/>
    <path d="M344 300h112v74c0 12-10 22-22 22h-68c-12 0-22-10-22-22z" fill="none" stroke="#5A5A68" stroke-width="3"/>
    <rect x="386" y="312" width="28" height="10" rx="5" fill="#2AABEE" opacity="0.85"/>
    <path d="M336 396v92M464 396v92" stroke="#0A0A0C" stroke-width="5" stroke-linecap="round" opacity="0.8"/>
    <rect x="380" y="410" width="40" height="7" rx="3.5" fill="#70707E"/>
    <path d="M470 330c26 6 34 28 34 46" fill="none" stroke="#4A4A56" stroke-width="8" stroke-linecap="round"/>"""


ARTICLES = {
    "p1": art_headphones,
    "p2": art_watch,
    "p3": art_speaker,
    "p4": art_lamp,
    "p5": art_diffuser,
    "p6": art_tumbler,
    "p7": art_holder,
    "p8": art_compressor,
    "p9": art_organizer,
    "p10": art_backpack,
}

GLOW_POS = {
    "p1": (642, 128),
    "p2": (608, 150),
    "p3": (630, 140),
    "p4": (636, 150),
    "p5": (652, 132),
    "p6": (620, 138),
    "p7": (648, 144),
    "p8": (612, 152),
    "p9": (628, 146),
    "p10": (640, 138),
}


def write_products() -> None:
    for key, art_fn in ARTICLES.items():
        gx, gy = GLOW_POS[key]
        content = svg(art_fn(), key=key, glow_xy=(gx, gy))
        (ASSETS / f"{key}.svg").write_text(content, encoding="utf-8")


def write_hero() -> None:
    """Крупная композиция для главного баннера: рюкзак + капля-свечение."""
    inner = """    <g transform="translate(-40 24) scale(1.06)">
    """ + art_backpack().replace("    ", "      ") + """
    </g>
    <g transform="translate(430 40) scale(0.62) rotate(-9)">
    """ + art_headphones().replace("    ", "      ") + """
    </g>"""
    content = svg(inner, key="hero", glow_xy=(470, 250), glow_r=300)
    (ASSETS / "hero.svg").write_text(content, encoding="utf-8")


def write_favicon() -> None:
    content = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img">
  <rect width="64" height="64" rx="14" fill="#09090B"/>
  <rect x="1" y="1" width="62" height="62" rx="13" fill="none" stroke="#242429" stroke-width="2"/>
  <path d="M19 46l13-28 13 28" fill="none" stroke="#FFFFFF" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M24.5 37h15" fill="none" stroke="#2AABEE" stroke-width="5.5" stroke-linecap="round"/>
</svg>
"""
    (ASSETS / "favicon.svg").write_text(content, encoding="utf-8")


if __name__ == "__main__":
    write_products()
    write_hero()
    write_favicon()
    print(f"Готово: {len(ARTICLES)} товаров, hero.svg и favicon.svg в {ASSETS}")
