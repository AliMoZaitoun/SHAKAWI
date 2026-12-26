"""Every JSON call to the backend lives here; handlers never build URLs."""
from dataclasses import dataclass
from typing import Any
from urllib.parse import quote

import aiohttp

from bot.config import API_BASE_URL, API_HEADERS

# Network-level failures a handler is expected to deal with.
API_ERRORS = (aiohttp.ClientError, TimeoutError, ValueError)
DEFAULT_TIMEOUT = aiohttp.ClientTimeout(total=15)
UPLOAD_TIMEOUT = aiohttp.ClientTimeout(total=120)


@dataclass(frozen=True)
class ApiResponse:
    status: int
    data: Any = None  # None when the body is not JSON

    @property
    def ok(self):
        return self.status == 200

    @property
    def detail(self):
        """The backend's readable error message, if it sent one."""
        value = self.data.get("detail") if isinstance(self.data, dict) else None
        return value if isinstance(value, str) else None


def actor_headers(event, language=None):
    # Telegram identity comes from the authenticated update, never from FSM data.
    headers = {**API_HEADERS, "X-Telegram-Id": str(event.from_user.id)}
    if language in {"ar", "en"}:
        headers["Accept-Language"] = language
    return headers


async def _request(method, path, *, headers=None, timeout=DEFAULT_TIMEOUT, **kwargs):
    async with aiohttp.ClientSession(headers=headers, timeout=timeout) as session:
        async with session.request(method, f"{API_BASE_URL}{path}", **kwargs) as response:
            try:
                data = await response.json()
            except (aiohttp.ContentTypeError, ValueError):
                if response.status == 200:
                    raise
                data = None
            return ApiResponse(response.status, data)


def _file_form(content, filename, content_type):
    form = aiohttp.FormData()
    form.add_field("file", content, filename=filename, content_type=content_type)
    return form


async def get_citizen(telegram_id, headers=API_HEADERS):
    return await _request("GET", f"/citizens/telegram/{telegram_id}", headers=headers)


async def create_citizen(event, payload):
    return await _request("POST", "/citizens/", headers=actor_headers(event), json=payload)


async def upload_id_image(event, citizen_id, directorate_id, content):
    return await _request(
        "POST", f"/citizens/{citizen_id}/id-image/",
        headers=actor_headers(event), params={"directorate_id": int(directorate_id)},
        data=_file_form(content, "id_card.jpg", "image/jpeg"), timeout=UPLOAD_TIMEOUT,
    )


async def confirm_ownership(path, token, telegram_id):
    return await _request(
        "POST", f"/citizens/recovery/telegram/{path}",
        headers=API_HEADERS, json={"token": token, "telegram_id": telegram_id},
    )


async def get_directorates(lang):
    return await _request("GET", "/directorates", params={"lang": lang})


async def get_complaint_types(lang, directorate_id):
    return await _request(
        "GET", "/complaint-types",
        params={"lang": lang, "directorate_id": int(directorate_id)},
    )


async def create_complaint(event, lang, payload):
    return await _request("POST", "/complaints/", headers=actor_headers(event, lang), json=payload)


async def upload_attachment(event, complaint_id, content, filename, content_type):
    return await _request(
        "POST", f"/complaints/{complaint_id}/attachments/",
        headers=actor_headers(event), data=_file_form(content, filename, content_type),
        timeout=UPLOAD_TIMEOUT,
    )


async def list_complaints(event, lang, citizen_id):
    return await _request(
        "GET", f"/complaints/citizen/{citizen_id}",
        headers=actor_headers(event, lang), params={"lang": lang},
    )


async def get_complaint(event, lang, complaint_id):
    return await _request(
        "GET", f"/complaints/{complaint_id}",
        headers=actor_headers(event, lang), params={"lang": lang},
    )


async def track_complaint(lang, tracking_code):
    return await _request(
        "GET", f"/complaints/track/{quote(tracking_code, safe='')}",
        headers={**API_HEADERS, "Accept-Language": lang}, params={"lang": lang},
    )
