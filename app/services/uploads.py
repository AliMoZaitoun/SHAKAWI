from pathlib import Path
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
    UPLOAD_DIR.mkdir(exist_ok=True)
    path = UPLOAD_DIR / f"{uuid4().hex}{suffix}"
    try:
        path.write_bytes(raw)
    except Exception:
        path.unlink(missing_ok=True)
        raise
    return str(path)
