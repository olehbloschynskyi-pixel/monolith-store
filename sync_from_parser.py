#!/usr/bin/env python3
"""Синхронізація каталогу сайту з базою даних парсера поставщиків."""
from __future__ import annotations

import json
import math
import os
import re
import sqlite3
from collections import defaultdict

DB_PATH = os.path.expanduser("~/Desktop/парсер поставщиков /data/products.db")
OUT_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "catalog.json")


def retail_price(cost: float | None) -> int | None:
    """Ступінчаста роздрібна націнка із захистом C + 105 (80 прибуток + 25 упаковка) та округленням до 10 ₴."""
    if cost is None:
        return None
    c = float(cost)
    if c <= 0:
        return None
    if c <= 200:
        mult = 1.80
    elif c <= 600:
        mult = 1.50
    elif c <= 1500:
        mult = 1.32
    else:
        mult = 1.22
    raw = max(c * mult, c + 105.0)
    return int(math.ceil(raw / 10.0) * 10)


def sync() -> None:
    if not os.path.isfile(DB_PATH):
        raise FileNotFoundError(f"Базу парсера не знайдено: {DB_PATH}")
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        """
        SELECT supplier, sku, name, url, category, category_group, category_slug,
               brand, price, price_min, price_max, currency, availability,
               description, images, attributes
        FROM products
        ORDER BY (price IS NULL), name COLLATE NOCASE ASC
        """
    ).fetchall()

    products = []
    cat_counts: dict[str, dict] = {}
    _BAD_IMG_MARKERS = ("no_image", "no-image", "placeholder", "bm9faW1hZ2U", "default.jpg", "nophoto")
    for r in rows:
        imgs = [
            x.strip()
            for x in (r["images"] or "").split(";")
            if x.strip() and not any(m in x.lower() for m in _BAD_IMG_MARKERS)
        ]
        if not imgs:
            continue
        slug = r["category_slug"] or "other"
        group = r["category_group"] or "Інше"
        if slug not in cat_counts:
            cat_counts[slug] = {"slug": slug, "title": group, "count": 0}
        cat_counts[slug]["count"] += 1
        sup = r["supplier"] or ""
        raw_price = r["price"]
        final_price = (
            round(float(raw_price)) if (sup == "itsellopt" and raw_price is not None) else retail_price(raw_price)
        )
        attrs = {}
        try:
            attrs = json.loads(r["attributes"] or "{}")
        except Exception:
            attrs = {}
        raw_variants = attrs.get("variants") if isinstance(attrs, dict) else None
        clean_variants = []
        if isinstance(raw_variants, list):
            for v in raw_variants:
                if not isinstance(v, dict):
                    continue
                v_name = str(v.get("name") or "").strip()
                if not v_name:
                    continue
                clean_variants.append({
                    "name": v_name,
                    "image": str(v.get("image") or ""),
                    "availability": str(v.get("availability") or "В наявності"),
                    "in_stock": bool(v.get("in_stock", True)),
                    "stock": v.get("stock"),
                })

        item_obj = {
            "id": f"{sup}:{r['sku']}",
            "supplier": sup,
            "sku": r["sku"],
            "name": r["name"] or "",
            "category": group,
            "category_slug": slug,
            "brand": r["brand"] or "",
            "price": final_price,
            "cost_price": raw_price,
            "currency": "UAH",
            "availability": r["availability"] or "В наявності",
            "description": r["description"] or "",
            "images": imgs[:6],
        }
        if clean_variants:
            item_obj["variants"] = clean_variants
            if len(clean_variants) >= 2:
                item_obj["variant_count"] = len(clean_variants)
        products.append(item_obj)

    # Групування кольорових варіацій по всіх 4 постачальниках (itsellopt, mma, uax, kmt5)
    COLOR_TERMS = sorted(
        [
            "desert titanium", "natural titanium", "black titanium", "white titanium", "blue titanium",
            "deep purple", "sierra blue", "pacific blue", "alpine green", "midnight green", "forest green",
            "space gray", "space grey", "rose gold", "dark blue", "light blue", "navy blue", "sky blue",
            "dark green", "light green", "dark gray", "dark grey", "light gray", "light grey",
            "matte black", "jet black", "glossy black", "hot pink", "baby pink", "light pink", "dark purple",
            "темно-синій", "темно-синий", "світло-синій", "светло-синий", "темно-зелений", "темно-зеленый",
            "світло-зелений", "темно-сірий", "темно-серый", "світло-сірий", "светло-серый", "рожеве золото",
            "чорний", "черный", "білий", "белый", "червоний", "красный", "синій", "синий", "блакитний",
            "голубой", "зелений", "зеленый", "жовтий", "желтый", "помаранчевий", "оранжевый", "рожевий",
            "розовый", "фіолетовий", "фиолетовый", "бузковий", "сиреневый", "лавандовий", "прозорий",
            "прозрачный", "сірий", "серый", "графітовий", "графитовый", "графіт", "золотий", "золотой",
            "сріблястий", "серебристый", "срібний", "бежевий", "бежевый", "коричневий", "коричневый",
            "бордовий", "бордовый", "бірюзовий", "бирюзовый", "м'ятний", "мятный", "хакі", "хаки",
            "оливковий", "оливковый", "кораловий", "персиковий", "молочний", "кремовий", "пісочний",
            "black", "white", "red", "blue", "green", "yellow", "orange", "pink", "purple", "violet",
            "lavender", "lilac", "gray", "grey", "graphite", "silver", "gold", "golden", "titanium",
            "bronze", "brown", "beige", "cream", "sand", "clear", "transparent", "crystal", "midnight",
            "starlight", "navy", "cyan", "teal", "mint", "turquoise", "olive", "khaki", "burgundy",
            "wine", "maroon", "coral", "peach", "indigo", "magenta", "camo", "rainbow", "multicolor",
        ],
        key=len,
        reverse=True,
    )
    COLOR_RE = re.compile(
        r"(?<![A-Za-zА-Яа-яІіЇїЄєҐґ0-9])(" + "|".join(re.escape(c) for c in COLOR_TERMS) + r")(?![A-Za-zА-Яа-яІіЇїЄєҐґ0-9])",
        re.I,
    )

    def extract_color_family(name: str):
        if not name:
            return None, None
        # 1) Формат KMT5: "Модель — колір — Назва"
        parts = [pt.strip() for pt in re.split(r"\s+[—–]\s+", name) if pt.strip()]
        if len(parts) >= 3:
            m_mid = COLOR_RE.fullmatch(parts[1])
            if m_mid:
                base = " ".join([parts[0]] + parts[2:])
                return re.sub(r"\s+", " ", base).strip().lower(), parts[1].strip()
        # 2) Формат "Назва — Колір"
        if len(parts) >= 2 and len(parts[-1]) <= 28:
            if COLOR_RE.search(parts[-1]):
                base = " — ".join(parts[:-1])
                return re.sub(r"\s+", " ", base).strip().lower(), parts[-1].strip()
        # 3) Вбудований колір (Itsellopt / UAX / MMA): беремо останній збіг кольору в назві
        matches = list(COLOR_RE.finditer(name))
        if matches:
            m = matches[-1]
            color_lbl = m.group(1).strip()
            base = (name[: m.start()] + " " + name[m.end() :]).strip()
            base = re.sub(r"[\s,/()\-—–]+", " ", base).strip().lower()
            if len(base) >= 8:
                return base, color_lbl
        return None, None

    fam_groups = defaultdict(list)
    for p in products:
        base, col = extract_color_family(p["name"])
        if base and col:
            fkey = f"{p['category_slug']}|{base}"
            fam_groups[fkey].append((p, col))

    multi_families = 0
    multi_items = 0
    for fkey, items in fam_groups.items():
        distinct_colors = {col.lower() for _, col in items}
        if len(distinct_colors) >= 2:
            multi_families += 1
            for p, col in items:
                p["family_key"] = fkey
                p["color_label"] = col[0].upper() + col[1:] if col else col
                p["variant_count"] = len(distinct_colors)
                multi_items += 1

    categories = sorted(cat_counts.values(), key=lambda c: -c["count"])
    with open(OUT_PATH, "w", encoding="utf-8") as fh:
        json.dump(
            {"total": len(products), "categories": categories, "products": products},
            fh,
            ensure_ascii=False,
        )
    print(f"Оновлено: {len(products)} товарів у {OUT_PATH} (сімейств кольорів: {multi_families}, товарів з палітрою: {multi_items})")


if __name__ == "__main__":
    sync()
