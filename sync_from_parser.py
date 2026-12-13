#!/usr/bin/env python3
"""Синхронізація каталогу сайту з базою даних парсера поставщиків."""
from __future__ import annotations

import json
import math
import os
import sqlite3

DB_PATH = os.path.expanduser("~/Desktop/парсер поставщиков /data/products.db")
OUT_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "catalog.json")


def retail_price(cost: float | None) -> int | None:
    """Роздрібна націнка з психологічним округленням до 9 / 49 / 99."""
    if cost is None:
        return None
    c = float(cost)
    if c <= 0:
        return None
    if c < 100:
        raw = c * 2.2
        return int(math.ceil((raw + 1) / 10.0) * 10 - 1)
    if c < 400:
        raw = c * 1.7
        return int(math.ceil((raw + 1) / 10.0) * 10 - 1)
    if c < 900:
        raw = c * 1.45
        return int(math.ceil((raw + 1) / 50.0) * 50 - 1)
    if c < 2500:
        raw = c * 1.32
        return int(math.ceil((raw + 1) / 100.0) * 100 - 1)
    raw = c * 1.28
    return int(math.ceil((raw + 1) / 100.0) * 100 - 1)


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
               description, images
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
        products.append(
            {
                "id": f"{r['supplier']}:{r['sku']}",
                "supplier": r["supplier"],
                "sku": r["sku"],
                "name": r["name"] or "",
                "category": group,
                "category_slug": slug,
                "brand": r["brand"] or "",
                "price": retail_price(r["price"]),
                "cost_price": r["price"],
                "currency": "UAH",
                "availability": r["availability"] or "В наявності",
                "description": r["description"] or "",
                "images": imgs[:6],
            }
        )

    categories = sorted(cat_counts.values(), key=lambda c: -c["count"])
    with open(OUT_PATH, "w", encoding="utf-8") as fh:
        json.dump(
            {"total": len(products), "categories": categories, "products": products},
            fh,
            ensure_ascii=False,
        )
    print(f"Оновлено: {len(products)} товарів у {OUT_PATH}")


if __name__ == "__main__":
    sync()
