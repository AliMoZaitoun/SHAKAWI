"""Download complaint evidence from the backend and forward it to the chat."""
from urllib.parse import urlsplit

from aiogram.types import BufferedInputFile

from bot.config import API_BASE_URL
from bot.i18n import t

MAX_EVIDENCE_DOWNLOAD_BYTES = 10 * 1024 * 1024
MAX_EVIDENCE_FILES_PER_DETAIL = 20
_ALLOWED_PREFIXES = ("/api/v1/files/", "/api/v1/evidence-files/")


def _safe_file_url(file_url):
    if not isinstance(file_url, str):
        return None
    api = urlsplit(API_BASE_URL)
    path = urlsplit(file_url)
    if (api.scheme not in {"http", "https"} or not api.netloc or path.scheme or path.netloc
            or path.query or path.fragment
            or not path.path.startswith(_ALLOWED_PREFIXES)):
        return None
    return f"{api.scheme}://{api.netloc}{path.path}"


def _safe_filename(name):
    filename = str(name or "evidence").replace("\\", "/").rsplit("/", 1)[-1]
    return "".join(char for char in filename if ord(char) >= 32)[:120] or "evidence"


def complaint_evidence_files(complaint):
    files = list(complaint.get("attachments") or [])
    for request in complaint.get("evidence_requests") or []:
        for reply in request.get("replies") or []:
            files.extend(reply.get("attachments") or [])
    return files


async def _download(session, url):
    """Return the whole file, or None if it is missing, empty or too large."""
    async with session.get(url) as response:
        if response.status != 200:
            return None
        if int(response.headers.get("Content-Length", "0") or 0) > MAX_EVIDENCE_DOWNLOAD_BYTES:
            return None
        # A single read(n) may return only the first network chunk, so loop.
        content = bytearray()
        async for chunk in response.content.iter_chunked(64 * 1024):
            content.extend(chunk)
            if len(content) > MAX_EVIDENCE_DOWNLOAD_BYTES:
                return None
    return bytes(content) or None


async def send_complaint_evidence_files(message, session, complaint, lang):
    files = complaint_evidence_files(complaint)
    failed = 0
    for item in files[:MAX_EVIDENCE_FILES_PER_DETAIL]:
        if item.get("is_available") is False:
            continue
        url = _safe_file_url(item.get("file_url"))
        if not url:
            failed += 1
            continue
        try:
            content = await _download(session, url)
            if content is None:
                failed += 1
                continue
            await message.answer_document(
                BufferedInputFile(content, filename=_safe_filename(item.get("name")))
            )
        except Exception:
            failed += 1
    omitted = max(0, len(files) - MAX_EVIDENCE_FILES_PER_DETAIL)
    if failed or omitted:
        await message.answer(t(lang, "evidence_delivery_partial", failed=failed, omitted=omitted))
