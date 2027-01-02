"""Private evidence serialization and validated, non-public storage."""
import hashlib
import io
import json
import re
import warnings
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException
from PIL import Image
from pypdf import PdfReader

from app.services.uploads import UPLOAD_DIR, HARD_MAX_BYTES, format_file_limit
from app.services.file_policy import max_upload_bytes

Image.MAX_IMAGE_PIXELS = 20_000_000

TYPES = {"JPEG": ("image/jpeg", ".jpg"), "PNG": ("image/png", ".png"),
         "WEBP": ("image/webp", ".webp"), "PDF": ("application/pdf", ".pdf")}


def reply_data(reply):
    from sqlalchemy.orm import object_session
    from app.models.foundations import EvidenceReplyFile, StoredFile
    db = object_session(reply)
    links = {
        link.legacy_evidence_file_id: (link.file_id, file.purged_at is None)
        for link, file in db.query(EvidenceReplyFile, StoredFile).join(
            StoredFile, StoredFile.id == EvidenceReplyFile.file_id,
        ).filter(EvidenceReplyFile.reply_id == reply.id)
    } if db else {}
    return {"id": reply.id, "text": reply.text, "channel": reply.channel,
            "created_at": reply.created_at,
            "attachments": [{"id": f.id,
                             "file_id": links[f.id][0] if f.id in links else None,
                             "name": f.name, "file_type": f.file_type,
                             "is_available": links[f.id][1] if f.id in links else True,
                             "file_url": (f"/api/v1/files/{links[f.id][0]}/download"
                                          if f.id in links and links[f.id][1] else
                                          f"/api/v1/evidence-files/{f.id}/download"
                                          if f.id not in links else None)}
                            for f in reply.attachments]}


def request_data(row, staff=False):
    data = {"id": row.id, "complaint_id": row.complaint_id, "prompt": row.prompt,
            "author_name": row.author.full_name if row.author else "موظف",
            "created_at": row.created_at, "status": row.status,
            "replies": [reply_data(r) for r in row.replies]}
    if staff:
        data.update(notification_status=row.notification_status,
                    notification_error=row.notification_error)
    return data


def _validate_media(raw: bytes, mime: str):
    if mime.startswith("image/"):
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("error", Image.DecompressionBombWarning)
                with Image.open(io.BytesIO(raw)) as image:
                    kind = image.format
                    image.verify()
                with Image.open(io.BytesIO(raw)) as image:
                    image.load()
            expected = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}.get(kind)
            if expected != mime:
                raise ValueError("image MIME does not match bytes")
            return
        except Exception:
            raise HTTPException(415, "Image format is invalid")
    if mime == "application/pdf":
        try:
            pdf = PdfReader(io.BytesIO(raw), strict=True)
            if not raw.startswith(b"%PDF-") or pdf.is_encrypted or not pdf.pages:
                raise ValueError("invalid PDF")
            if re.search(rb"/(?:JavaScript|JS|Launch|EmbeddedFiles|OpenAction|AA)\b", raw):
                raise ValueError("active PDF")
            return
        except Exception:
            raise HTTPException(415, "PDF document is invalid or contains active features")
    if mime in {"text/plain", "text/csv", "application/rtf", "text/rtf"}:
        if mime in {"application/rtf", "text/rtf"} and not raw.lstrip().startswith(b"{\\rtf"):
            raise HTTPException(415, "RTF file signature is invalid")
        try:
            decoded = raw.decode("utf-8-sig")
            if any(ord(char) < 9 or (13 < ord(char) < 32) for char in decoded):
                raise ValueError("binary control characters")
            return
        except Exception:
            raise HTTPException(415, "Text document must be valid UTF-8")
    if mime in {"application/msword", "application/vnd.ms-excel", "application/vnd.ms-powerpoint"}:
        if not raw.startswith(bytes.fromhex("D0CF11E0A1B11AE1")):
            raise HTTPException(415, "Office document signature is invalid")
        return
    office_members = {
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "word/document.xml",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xl/workbook.xml",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation": "ppt/presentation.xml",
        "application/vnd.oasis.opendocument.text": "content.xml",
        "application/vnd.oasis.opendocument.spreadsheet": "content.xml",
        "application/vnd.oasis.opendocument.presentation": "content.xml",
    }
    if mime in office_members:
        import zipfile
        try:
            with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                names = set(archive.namelist())
                expected = office_members[mime]
                if expected not in names or any(name.startswith("/") or ".." in Path(name).parts for name in names):
                    raise ValueError("invalid office archive")
            return
        except Exception:
            raise HTTPException(415, "Office document package is invalid")
    if mime in {"audio/ogg", "audio/mpeg", "audio/mp4", "audio/wav", "video/mp4", "video/webm", "video/quicktime"}:
        if mime == "audio/ogg":
            valid = raw.startswith(b"OggS")
        elif mime == "audio/mpeg":
            valid = raw.startswith(b"ID3") or (len(raw) > 1 and raw[0] == 255 and raw[1] & 224 == 224)
        elif mime == "audio/wav":
            valid = raw.startswith(b"RIFF") and raw[8:12] == b"WAVE"
        elif mime == "video/webm":
            valid = raw.startswith(bytes.fromhex("1A45DFA3"))
        else:
            valid = len(raw) >= 12 and raw[4:8] == b"ftyp"
            if mime == "video/quicktime":
                valid = valid and raw[8:12] in {b"qt  ", b"qt  "}
        if not valid:
            raise HTTPException(415, "Media file signature does not match its declared type")
        return
    raise HTTPException(415, "Unsupported file type")


async def validate_files(files, db, directorate_id=None, identity_only=False):
    from app.services.uploads import ALLOWED_TYPES, IMAGE_TYPES
    if len(files) > 5:
        raise HTTPException(422, "No more than five attachments are allowed")
    validated = []
    try:
        for file in files:
            name = file.filename or "attachment"
            if len(name) > 120 or "/" in name or "\\" in name or any(ord(c) < 32 for c in name):
                raise HTTPException(422, "Invalid file name")
            mime = (file.content_type or "").split(";", 1)[0].strip().lower()
            mime_aliases = {
                "image/x-png": "image/png",
                "image/jpg": "image/jpeg",
                "image/pjpeg": "image/jpeg",
            }
            mime = mime_aliases.get(mime, mime)
            allowed = IMAGE_TYPES if identity_only else ALLOWED_TYPES
            extension = Path(name).suffix.lower()
            raw = await file.read(HARD_MAX_BYTES + 1)
            if not raw:
                raise HTTPException(413, f"{name}: empty file")
            if len(raw) > HARD_MAX_BYTES:
                raise HTTPException(413, f"{name}: exceeds system maximum ({format_file_limit(HARD_MAX_BYTES)})")
            inferred_from_magic = False
            if mime in ("", "application/octet-stream"):
                ext_to_mime = {v: k for k, v in allowed.items()}
                ext_to_mime.update({".jpeg": "image/jpeg", ".jfif": "image/jpeg"})
                if extension in ext_to_mime:
                    mime = ext_to_mime[extension]
                elif not extension:
                    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
                        mime = "image/png"
                    elif raw.startswith(b"\xff\xd8\xff"):
                        mime = "image/jpeg"
                    elif len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
                        mime = "image/webp"
                    elif not identity_only and raw.startswith(b"%PDF-"):
                        mime = "application/pdf"
                    inferred_from_magic = mime in allowed
            if mime not in allowed:
                raise HTTPException(415, "Only supported images, audio, video and document formats are accepted")
            suffix = allowed[mime]
            if not inferred_from_magic and extension != suffix and not (mime == "image/jpeg" and extension in {".jpeg", ".jfif"}):
                raise HTTPException(415, "File extension does not match its MIME type")
            if inferred_from_magic and not extension:
                name = f"{name}{suffix}"
            limit = max_upload_bytes(db, mime, directorate_id=directorate_id)
            if len(raw) > limit:
                raise HTTPException(413, f"{name}: exceeds this authority's limit ({format_file_limit(limit)})")
            _validate_media(raw, mime)
            validated.append((name, mime, suffix, raw))
    finally:
        for file in files:
            await file.close()
    return validated


def payload_digest(text, files):
    values = [text, [(name, mime, hashlib.sha256(raw).hexdigest())
                     for name, mime, _, raw in files]]
    return hashlib.sha256(json.dumps(values, ensure_ascii=False).encode()).hexdigest()


def store_file(suffix, raw):
    directory = UPLOAD_DIR / "evidence"
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / (uuid4().hex + suffix)
    try:
        path.write_bytes(raw)
    except Exception:
        path.unlink(missing_ok=True)
        raise
    return str(path)
