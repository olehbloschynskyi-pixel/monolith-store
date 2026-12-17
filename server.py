#!/usr/bin/env python3
"""Сервер MONOLITH (готовий до хостингу/VPS): статика з Gzip, захист файлів, API Нової Пошти та Telegram."""
from __future__ import annotations

import gzip
import json
import mimetypes
import os
import re
import ssl
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
SSL_CTX = ssl._create_unverified_context()


def _load_dotenv() -> None:
    env_path = os.path.join(ROOT, ".env")
    if not os.path.isfile(env_path):
        return
    try:
        with open(env_path, "r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    except OSError:
        pass


_load_dotenv()

TG_BOT_TOKEN = os.environ.get("TG_BOT_TOKEN", "9095722902:AAHVU63U4xSF4p_znTkrjvIV5fFdRTFtYhE")
TG_CHAT_ID = os.environ.get("TG_CHAT_ID", "7805722836")
HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8090"))

DELIVERY_LABELS = {
    "np_branch": "Нова Пошта — відділення",
    "np_postomat": "Нова Пошта — поштомат",
    "np_courier": "Нова Пошта — кур'єр",
}

PAYMENT_LABELS = {
    "full_prepay": "Повна передоплата на картку",
    "cod_prepay": "Післяплата (за мінімальною передоплатою)",
    "cod": "Післяплата при отриманні",
    "mono": "Карткою онлайн (Monobank / Приват24)",
    "iban": "За реквізитами ФОП (IBAN)",
}

CONTACT_CHANNEL_LABELS = {
    "telegram": "Telegram",
    "viber": "Viber",
    "whatsapp": "WhatsApp",
    "phone_call": "Телефонний дзвінок",
}

SUPPLIER_LABELS = {
    "itsellopt": "Itsellopt (itsellopt.ua)",
    "mma": "MMA (mma.ua)",
    "uax": "UAX (uax.in.ua)",
    "kmt5": "КМТ5 (kmt5.com.ua)",
}

ALLOWED_STATIC_EXTS = {".html", ".css", ".js", ".svg", ".png", ".jpg", ".jpeg", ".webp", ".ico", ".json", ".woff2", ".woff"}
GZIP_EXTS = {".html", ".css", ".js", ".svg", ".json"}

_RATE_LOCK = threading.Lock()
_RATE_MAP: dict[str, float] = {}
_GZIP_CACHE: dict[tuple[str, float], bytes] = {}


def _check_rate_limit(ip: str, cooldown: float = 3.0) -> bool:
    now = time.time()
    with _RATE_LOCK:
        if len(_RATE_MAP) > 2000:
            _RATE_MAP.clear()
        last = _RATE_MAP.get(ip, 0.0)
        if now - last < cooldown:
            return False
        _RATE_MAP[ip] = now
        return True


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


class StoreHandler(BaseHTTPRequestHandler):
    server_version = "MonolithStore/1.0"

    def log_message(self, fmt: str, *args) -> None:
        pass

    def _client_ip(self) -> str:
        xff = self.headers.get("X-Forwarded-For", "")
        if xff:
            return xff.split(",")[0].strip()
        return self.client_address[0] if self.client_address else "unknown"

    def _send_json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _read_json(self) -> dict:
        length = min(int(self.headers.get("Content-Length") or 0), 512_000)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except ValueError:
            return {}

    def _serve_static(self, raw_path: str) -> None:
        rel = urllib.parse.unquote(raw_path).lstrip("/") or "index.html"
        # Заборона доступу до прихованих файлів (.env, .git, .venv) та серверних скриптів (.py, .sql)
        parts = rel.replace("\\", "/").split("/")
        if any(p.startswith(".") or p in ("__pycache__",) for p in parts):
            self._send_json(403, {"error": "forbidden"})
            return

        root_real = os.path.realpath(ROOT)
        target = os.path.realpath(os.path.join(root_real, rel))
        if target != root_real and not target.startswith(root_real + os.sep):
            self._send_json(403, {"error": "forbidden"})
            return
        if os.path.isdir(target):
            target = os.path.join(target, "index.html")
        if not os.path.isfile(target):
            self._send_json(404, {"error": "not found"})
            return

        ext = os.path.splitext(target)[1].lower()
        if ext not in ALLOWED_STATIC_EXTS:
            self._send_json(403, {"error": "forbidden"})
            return

        ctype = mimetypes.guess_type(target)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ext in (".js", ".json", ".svg"):
            ctype += "; charset=utf-8"

        try:
            mtime = os.path.getmtime(target)
            accept_gzip = "gzip" in (self.headers.get("Accept-Encoding") or "").lower()
            use_gzip = accept_gzip and ext in GZIP_EXTS

            if use_gzip:
                cache_key = (target, mtime)
                data = _GZIP_CACHE.get(cache_key)
                if data is None:
                    with open(target, "rb") as fh:
                        raw_bytes = fh.read()
                    data = gzip.compress(raw_bytes, compresslevel=6)
                    if len(_GZIP_CACHE) > 64:
                        _GZIP_CACHE.clear()
                    _GZIP_CACHE[cache_key] = data
            else:
                with open(target, "rb") as fh:
                    data = fh.read()
        except OSError:
            self._send_json(404, {"error": "not found"})
            return

        self.send_response(200)
        self.send_header("Content-Type", ctype)
        if use_gzip:
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "public, max-age=60" if ext == ".html" else "public, max-age=300")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        params = {k: v[0] for k, v in urllib.parse.parse_qs(parsed.query).items()}

        if parsed.path == "/api/health":
            self._send_json(200, {"ok": True})
            return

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

        self._serve_static(parsed.path)

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        body = self._read_json()

        if parsed.path in ("/api/order", "/api/contact"):
            if not _check_rate_limit(self._client_ip(), cooldown=3.0):
                self._send_json(429, {"ok": False, "error": "Забагато запитів, зачекайте кілька секунд"})
                return

        if parsed.path == "/api/order":
            try:
                order_num = body.get("order_num") or "000000"
                items = body.get("items") or []
                if not items:
                    self._send_json(400, {"ok": False, "error": "empty cart"})
                    return
                now = datetime.now().strftime("%d.%m.%Y %H:%M")
                delivery_code = body.get("delivery") or ""
                delivery_label = DELIVERY_LABELS.get(delivery_code, delivery_code)
                payment_label = PAYMENT_LABELS.get(body.get("payment"), body.get("payment"))
                channel_code = body.get("contact_channel") or "telegram"
                channel_label = CONTACT_CHANNEL_LABELS.get(channel_code, channel_code)
                phone_raw = str(body.get("phone") or "")
                phone_digits = re.sub(r"\D", "", phone_raw)
                total = float(body.get("total") or 0)
                total_qty = sum(int(it.get("qty") or 1) for it in items)

                lines = [
                    f"🛍 <b>НОВА ЗАЯВКА НА ЗАМОВЛЕННЯ #{_esc_html(order_num)}</b>",
                    f"🕒 <i>{now}</i>",
                    "━━━━━━━━━━━━━━━━━━━━",
                    "👤 <b>Покупець</b>",
                    f"• Ім'я: <b>{_esc_html(body.get('name'))}</b>",
                    f"• Телефон: <code>{_esc_html(phone_raw)}</code>",
                    f"• Де зв'язатись: <b>{_esc_html(channel_label)}</b>",
                ]
                if len(phone_digits) == 12:
                    lines.append(
                        f'   ↪ <a href="https://t.me/+_PHONE_">Telegram</a> · '
                        f'<a href="https://wa.me/_PHONE_">WhatsApp</a>'.replace("_PHONE_", phone_digits)
                    )
                lines.extend(
                    [
                        "",
                        "🚚 <b>Доставка та оплата</b>",
                        f"• Служба: {_esc_html(delivery_label)}",
                        f"• Місто: <b>{_esc_html(body.get('city'))}</b>",
                        f"• Адреса / Відділення: {_esc_html(body.get('branch'))}",
                        f"• Оплата: <b>{_esc_html(payment_label)}</b>",
                        "━━━━━━━━━━━━━━━━━━━━",
                        f"📦 <b>Товари ({total_qty} шт.)</b>",
                    ]
                )
                total_cost = 0.0
                for idx, it in enumerate(items, 1):
                    qty = int(it.get("qty") or 1)
                    price = float(it.get("price") or 0)
                    cost = float(it.get("cost_price") or 0)
                    sub = price * qty
                    total_cost += cost * qty
                    sku = it.get("sku") or ""
                    sup_code = it.get("supplier") or (str(it.get("id") or "").split(":")[0] if ":" in str(it.get("id") or "") else "")
                    sup_label = SUPPLIER_LABELS.get(sup_code, sup_code)
                    lines.append(f"{idx}. <b>{_esc_html(it.get('name'))}</b>")
                    meta = f"   {qty} шт × {_fmt_uah(price)} = <b>{_fmt_uah(sub)}</b>"
                    if cost > 0:
                        meta += f"  <i>(закуп: {_fmt_uah(cost * qty)})</i>"
                    lines.append(meta)
                    src_parts = []
                    if sup_label:
                        src_parts.append(f"🏪 Постачальник: <b>{_esc_html(sup_label)}</b>")
                    if sku:
                        src_parts.append(f"SKU: <code>{_esc_html(sku)}</code>")
                    if src_parts:
                        lines.append("   " + "  |  ".join(src_parts))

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
    server = ThreadingHTTPServer((HOST, PORT), StoreHandler)
    print(f"MONOLITH server listening on http://{HOST}:{PORT}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
