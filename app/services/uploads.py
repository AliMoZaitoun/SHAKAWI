import os
from pathlib import Path
from urllib import error as urlerror
from urllib import parse as urlparse
from urllib import request as urlrequest
from uuid import uuid4

from fastapi import HTTPException, UploadFile

UPLOAD_DIR = Path("uploads")
HARD_MAX_BYTES = 10 * 1024 * 1024
# Compatibility alias for integrations that still need the absolute ceiling.
MAX_BYTES = HARD_MAX_BYTES
ALLOWED_TYPES = {
    # Images
    "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp",
    # Audio and video
    "audio/ogg": ".ogg", "audio/mpeg": ".mp3", "audio/mp4": ".m4a", "audio/wav": ".wav",
    "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov",
    # Common document formats only; executable and arbitrary binary types remain rejected.
    "application/pdf": ".pdf", "text/plain": ".txt", "text/csv": ".csv",
    "application/rtf": ".rtf", "text/rtf": ".rtf", "application/msword": ".doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    "application/vnd.ms-excel": ".xls",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
    "application/vnd.ms-powerpoint": ".ppt",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
    "application/vnd.oasis.opendocument.text": ".odt",
    "application/vnd.oasis.opendocument.spreadsheet": ".ods",
    "application/vnd.oasis.opendocument.presentation": ".odp",
}
MIME_CATEGORIES = {
    mime: ("image" if mime.startswith("image/") else
           "audio" if mime.startswith("audio/") else
           "video" if mime.startswith("video/") else "document")
    for mime in ALLOWED_TYPES
}

IMAGE_TYPES = {k: v for k, v in ALLOWED_TYPES.items() if k.startswith("image/")}
SUPABASE_PREFIX = "supabase://"


def _supabase_config() -> tuple[str, str, str] | None:
    url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    key = os.getenv("SUPABASE_SECRET_KEY", "").strip()
    bucket = os.getenv("SUPABASE_BUCKET", "").strip()
    if url and key and bucket:
        return url, key, bucket
    return None


def _supabase_object_url(url: str, bucket: str, object_key: str) -> str:
    encoded_key = urlparse.quote(object_key.lstrip("/"), safe="/")
    return f"{url}/storage/v1/object/{urlparse.quote(bucket, safe='')}/{encoded_key}"


def _supabase_headers(key: str, content_type: str | None = None) -> dict[str, str]:
    headers = {
        "apikey": key,
        "User-Agent": "shakwa-backend/1.0",
    }
    if content_type:
        headers["Content-Type"] = content_type
    return headers


def _supabase_upload(object_key: str, raw: bytes, mime: str) -> str:
    cfg = _supabase_config()
    if not cfg:
        raise RuntimeError("Supabase storage is not configured")
    url, key, bucket = cfg
    endpoint = _supabase_object_url(url, bucket, object_key)
    req = urlrequest.Request(
        endpoint,
        data=raw,
        method="POST",
        headers=_supabase_headers(key, content_type=mime),
    )
    try:
        with urlrequest.urlopen(req, timeout=30) as resp:
            if resp.status not in (200, 201):
                raise HTTPException(502, "Failed to store uploaded file")
    except urlerror.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="ignore")
        raise HTTPException(502, f"Storage upload failed ({exc.code}): {detail or exc.reason}") from exc
    return f"{SUPABASE_PREFIX}{object_key}"


def read_upload_bytes(stored_path: str) -> bytes:
    if stored_path.startswith(SUPABASE_PREFIX):
        cfg = _supabase_config()
        if not cfg:
            raise RuntimeError("Supabase storage is not configured")
        url, key, bucket = cfg
        object_key = stored_path[len(SUPABASE_PREFIX):]
        endpoint = _supabase_object_url(url, bucket, object_key)
        req = urlrequest.Request(endpoint, method="GET", headers=_supabase_headers(key))
        try:
            with urlrequest.urlopen(req, timeout=30) as resp:
                return resp.read()
        except urlerror.HTTPError as exc:
            if exc.code == 404:
                raise FileNotFoundError(stored_path) from exc
            raise
    return Path(stored_path).read_bytes()


def delete_upload(stored_path: str) -> None:
    if stored_path.startswith(SUPABASE_PREFIX):
        cfg = _supabase_config()
        if not cfg:
            raise RuntimeError("Supabase storage is not configured")
        url, key, bucket = cfg
        object_key = stored_path[len(SUPABASE_PREFIX):]
        endpoint = _supabase_object_url(url, bucket, object_key)
        req = urlrequest.Request(endpoint, method="DELETE", headers=_supabase_headers(key))
        try:
            with urlrequest.urlopen(req, timeout=30):
                return
        except urlerror.HTTPError as exc:
            if exc.code == 404:
                return
            raise
    Path(stored_path).unlink(missing_ok=True)


def format_file_limit(limit: int) -> str:
    megabytes = limit / (1024 * 1024)
    amount = f"{megabytes:.1f}".rstrip("0").rstrip(".")
    return f"{amount} ميغابايت"


async def save_upload(file: UploadFile, db, identity=False, directorate_id=None) -> str:
    from app.services.evidence import validate_files

    try:
        if identity and (file.content_type not in IMAGE_TYPES):
            raise HTTPException(415, "Identity uploads must be an image")
        validated = await validate_files(
            [file], db, directorate_id=directorate_id, identity_only=identity,
        )
        name, mime, suffix, raw = validated[0]
    except Exception:
        raise

    object_key = f"{uuid4().hex}{suffix}"
    if _supabase_config():
        return _supabase_upload(object_key, raw, mime)

    UPLOAD_DIR.mkdir(exist_ok=True)
    path = UPLOAD_DIR / object_key
    try:
        path.write_bytes(raw)
    except Exception:
        path.unlink(missing_ok=True)
        raise
    return str(path)