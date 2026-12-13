#!/usr/bin/env python3
"""Локальний сервер для MONOLITH: статика, API Нової Пошти та Telegram-сповіщення."""
from __future__ import annotations

import json
import os
import ssl
import urllib.parse
import urllib.request
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
SSL_CTX = ssl._create_unverified_context()

TG_BOT_TOKEN = "9095722902:AAHVU63U4xSF4p_znTkrjvIV5fFdRTFtYhE"
TG_CHAT_ID = "7805722836"

DELIVERY_LABELS = {
    "np_branch": "Нова Пошта — відділення",
    "np_postomat": "Нова Пошта — поштомат",
    "np_courier": "Нова Пошта — кур'єр",
    "ukrposhta": "Укрпошта Експрес",
}

PAYMENT_LABELS = {
    "cod": "Післяплата при отриманні",
    "mono": "Карткою онлайн (Monobank / Приват24)",
    "iban": "За реквізитами ФОП (IBAN)",
}


def _esc_html(text: object) -> str:
    s = str(text or "")
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _fmt_uah(val: float) -> str:
    return f"{round(val):,} ₴".replace(",", " ")


def _send_telegram(text: str) -> None:
    url = f"https://api.telegram.org/bot{TG_BOT_TOKEN}/sendMessage"
    payload = json.dumps(
        {
            "chat_id": TG_CHAT_ID,
            "text": text,
            "parse_mode": "HTML",
            "disable_web_page_preview": True,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=12, context=SSL_CTX) as resp:
        resp.read()


def _np_call(model: str, method: str, props: dict) -> list[dict]:
    body = json.dumps(
        {
            "apiKey": "",
            "modelName": model,
            "calledMethod": method,
            "methodProperties": props,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        "https://api.novaposhta.ua/v2.0/json/",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10, context=SSL_CTX) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    if not data.get("success"):
        return []
    return data.get("data") or []


class StoreHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def log_message(self, fmt: str, *args) -> None:
        pass

    def _send_json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if not length:
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except ValueError:
            return {}

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        params = {k: v[0] for k, v in urllib.parse.parse_qs(parsed.query).items()}

        if parsed.path == "/api/np/cities":
            q = (params.get("q") or "").strip()
            try:
                props = {"FindByString": q, "Limit": "15"} if q else {"Limit": "15"}
                rows = _np_call("Address", "getCities", props)
                items = [
                    {
                        "ref": r.get("Ref", ""),
                        "name": r.get("Description", ""),
                        "area": r.get("AreaDescription", ""),
                    }
                    for r in rows
                    if r.get("Ref")
                ]
                self._send_json(200, {"items": items})
            except Exception as exc:
                self._send_json(500, {"items": [], "error": str(exc)})
            return

        if parsed.path == "/api/np/warehouses":
            city_ref = (params.get("city_ref") or "").strip()
            q = (params.get("q") or "").strip()
            wtype = (params.get("type") or "").strip()
            if not city_ref:
                self._send_json(200, {"items": []})
                return
            try:
                props = {"CityRef": city_ref, "Limit": "50"}
                if q:
                    props["FindByString"] = q
                if wtype == "np_postomat":
                    props["TypeOfWarehouseRef"] = "f9316480-5f2d-425d-bc2c-ac7cd29decf0"
                rows = _np_call("Address", "getWarehouses", props)
                items = []
                for r in rows:
                    desc = r.get("Description", "")
                    if wtype == "np_branch" and "поштомат" in desc.lower():
                        continue
                    items.append({"ref": r.get("Ref", ""), "name": desc})
                self._send_json(200, {"items": items[:40]})
            except Exception as exc:
                self._send_json(500, {"items": [], "error": str(exc)})
            return

        super().do_GET()

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        body = self._read_json()

        if parsed.path == "/api/order":
            try:
                order_num = body.get("order_num") or "000000"
                items = body.get("items") or []
                now = datetime.now().strftime("%d.%m.%Y %H:%M")
                delivery_code = body.get("delivery") or ""
                delivery_label = DELIVERY_LABELS.get(delivery_code, delivery_code)
                payment_label = PAYMENT_LABELS.get(body.get("payment"), body.get("payment"))
                total = float(body.get("total") or 0)
                total_qty = sum(int(it.get("qty") or 1) for it in items)

                lines = [
                    f"🛍 <b>НОВЕ ЗАМОВЛЕННЯ #{_esc_html(order_num)}</b>",
                    f"🕒 <i>{now}</i>",
                    "━━━━━━━━━━━━━━━━━━━━",
                    "👤 <b>Покупець</b>",
                    f"• Ім'я: <b>{_esc_html(body.get('name'))}</b>",
                    f"• Телефон: <code>{_esc_html(body.get('phone'))}</code>",
                    "",
                    "🚚 <b>Доставка та оплата</b>",
                    f"• Служба: {_esc_html(delivery_label)}",
                    f"• Місто: <b>{_esc_html(body.get('city'))}</b>",
                    f"• Адреса / Відділення: {_esc_html(body.get('branch'))}",
                    f"• Оплата: {_esc_html(payment_label)}",
                    "━━━━━━━━━━━━━━━━━━━━",
                    f"📦 <b>Товари ({total_qty} шт.)</b>",
                ]
                total_cost = 0.0
                for idx, it in enumerate(items, 1):
                    qty = int(it.get("qty") or 1)
                    price = float(it.get("price") or 0)
                    cost = float(it.get("cost_price") or 0)
                    sub = price * qty
                    total_cost += cost * qty
                    sku = it.get("sku") or ""
                    lines.append(f"{idx}. <b>{_esc_html(it.get('name'))}</b>")
                    meta = f"   {qty} шт × {_fmt_uah(price)} = <b>{_fmt_uah(sub)}</b>"
                    if cost > 0:
                        meta += f"  <i>(закуп: {_fmt_uah(cost * qty)})</i>"
                    if sku:
                        meta += f"  |  SKU: <code>{_esc_html(sku)}</code>"
                    lines.append(meta)

                lines.append("━━━━━━━━━━━━━━━━━━━━")
                lines.append(f"💰 <b>Клієнт платить: {_fmt_uah(total)}</b>")
                if total_cost > 0:
                    profit = total - total_cost
                    lines.append(f"📦 <b>Закупка (постачальник):</b> {_fmt_uah(total_cost)}")
                    lines.append(f"📈 <b>Чистий прибуток: +{_fmt_uah(profit)}</b>")

                _send_telegram("\n".join(lines))
                self._send_json(200, {"ok": True})
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": str(exc)})
            return

        if parsed.path == "/api/contact":
            try:
                now = datetime.now().strftime("%d.%m.%Y %H:%M")
                lines = [
                    "✉️ <b>ЗВЕРНЕННЯ З САЙТУ MONOLITH</b>",
                    f"🕒 <i>{now}</i>",
                    "━━━━━━━━━━━━━━━━━━━━",
                    f"👤 <b>Ім'я:</b> {_esc_html(body.get('name'))}",
                    f"📞 <b>Телефон:</b> <code>{_esc_html(body.get('phone'))}</code>",
                ]
                if body.get("email"):
                    lines.append(f"📧 <b>Email:</b> {_esc_html(body.get('email'))}")
                if body.get("message"):
                    lines.append("━━━━━━━━━━━━━━━━━━━━")
                    lines.append(f"💬 <b>Повідомлення:</b>\n{_esc_html(body.get('message'))}")

                _send_telegram("\n".join(lines))
                self._send_json(200, {"ok": True})
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": str(exc)})
            return

        self._send_json(404, {"error": "not found"})


def main() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 8090), StoreHandler)
    print("MONOLITH server listening on http://127.0.0.1:8090", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
