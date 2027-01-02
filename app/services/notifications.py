import os
from html import escape
from pathlib import Path

import aiohttp

MESSAGES = {
    "sent": "تم حفظ التحديث وإرسال الإشعار على تيليغرام",
    "failed": "تم الحفظ، لكن تعذر إرسال إشعار تيليغرام. يمكن إعادة المحاولة",
    "not_linked": "تم الحفظ. حساب المواطن غير مرتبط بتيليغرام",
    "not_configured": "تم الحفظ. توكن بوت تيليغرام غير مضبوط في Secrets",
    "not_requested": "تم الحفظ دون إشعار",
}

HEADERS = {
    "update": "🔔 تحديث على شكواك",
    "status": "📌 تحديث حالة الشكوى",
    "note": "📝 ملاحظة جديدة على شكواك",
    "evidence": "📎 طلب استكمال أدلة",
    "resolution": "✅ تقرير ومرفق المعالجة",
}


def format_notification(code: str, text: str, kind: str = "update") -> str:
    header = HEADERS.get(kind, HEADERS["update"])
    safe_code = escape(str(code))
    safe_text = escape(str(text).strip())
    return (
        f"<b>{header}</b>\n"
        f"رقم الشكوى: <code>{safe_code}</code>\n"
        f"──────────\n"
        f"{safe_text}"
    )


async def notify(citizen, code, text, reply_markup=None, kind="update"):
    status = "not_linked"
    if citizen and citizen.telegram_id:
        token = os.environ.get("BOT_TOKEN")
        if not token:
            status = "not_configured"
        else:
            try:
                async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=12)) as session:
                    async with session.post(
                        f"https://api.telegram.org/bot{token}/sendMessage",
                        json={
                            "chat_id": citizen.telegram_id,
                            "text": format_notification(code, text, kind=kind),
                            "parse_mode": "HTML",
                            **({"reply_markup": reply_markup} if reply_markup else {}),
                        },
                    ) as response:
                        payload = await response.json()
                        status = (
                            "sent"
                            if response.status == 200
                            and isinstance(payload, dict)
                            and payload.get("ok") is True
                            else "failed"
                        )
            except (aiohttp.ClientError, TimeoutError, ValueError):
                status = "failed"
    return {"status": status, "message": MESSAGES[status]}


async def notify_file(citizen, code, file_path, caption="", filename=None):
    status = "not_linked"
    if citizen and citizen.telegram_id:
        token = os.environ.get("BOT_TOKEN")
        if not token:
            status = "not_configured"
        elif not file_path:
            status = "failed"
        else:
            try:
                from app.services.uploads import read_upload_bytes

                raw = read_upload_bytes(file_path)
                if not raw:
                    return {"status": "failed", "message": MESSAGES["failed"]}

                safe_caption = (caption or "مرفق معالجة الشكوى").strip()[:800]
                data = aiohttp.FormData()
                data.add_field("chat_id", str(citizen.telegram_id))
                data.add_field(
                    "caption",
                    format_notification(code, safe_caption, kind="resolution"),
                )
                data.add_field("parse_mode", "HTML")
                data.add_field(
                    "document",
                    raw,
                    filename=filename or Path(file_path).name,
                )
                async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=25)) as session:
                    async with session.post(
                        f"https://api.telegram.org/bot{token}/sendDocument",
                        data=data,
                    ) as response:
                        payload = await response.json()
                        status = (
                            "sent"
                            if response.status == 200
                            and isinstance(payload, dict)
                            and payload.get("ok") is True
                            else "failed"
                        )
            except Exception:
                status = "failed"
    return {"status": status, "message": MESSAGES[status]}


async def notify_note(db, complaint, note):
    if note.is_internal:
        return {"status": "not_requested", "message": MESSAGES["not_requested"]}
    result = await notify(complaint.citizen, complaint.tracking_code, note.note, kind="note")
    note.notification_status = result["status"]
    note.notification_error = result["message"] if result["status"] != "sent" else None
    db.commit()
    return result