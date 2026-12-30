"""One private catalog, explicit FK links, legacy IDs retained for old clients."""
import hashlib
import mimetypes
from pathlib import Path
from sqlalchemy import event, select, update
from sqlalchemy.orm import Session
from app.models.complaint import Attachment, EvidenceFile
from app.models.user import Citizen
from app.models.foundations import StoredFile, ComplaintFile, CitizenFile, EvidenceReplyFile
from app.services.request_context import request_context
from app.services.uploads import SUPABASE_PREFIX, UPLOAD_DIR, read_upload_bytes


def catalog_file(conn, path, mime=None, name=None, user_id=None):
    table = StoredFile.__table__
    existing = conn.execute(select(table.c.id).where(table.c.storage_key == path)).scalar()
    if existing:
        return existing

    is_supabase = isinstance(path, str) and path.startswith(SUPABASE_PREFIX)
    storage_disk = "supabase" if is_supabase else "local"
    size = checksum = None

    if is_supabase:
        try:
            raw = read_upload_bytes(path)
            size = len(raw)
            checksum = hashlib.sha256(raw).hexdigest()
        except FileNotFoundError:
            pass
    else:
        resolved = Path(path).resolve()
        # Missing legacy bytes remain explicitly missing; never read outside uploads.
        if resolved.is_relative_to(UPLOAD_DIR.resolve()) and resolved.is_file():
            size = resolved.stat().st_size
            digest = hashlib.sha256()
            with resolved.open("rb") as stream:
                for chunk in iter(lambda: stream.read(65536), b""):
                    digest.update(chunk)
            checksum = digest.hexdigest()

    display_name = name or (path[len(SUPABASE_PREFIX):] if is_supabase else Path(path).name)
    result = conn.execute(table.insert().values(
        storage_key=path,
        storage_disk=storage_disk,
        original_name=display_name,
        mime_type=mime or mimetypes.guess_type(display_name)[0] or "application/octet-stream",
        size_bytes=size,
        checksum=checksum,
        uploaded_by_user_id=user_id,
    ))
    return result.inserted_primary_key[0]


def add_link(conn, table, values, lookup):
    if not conn.execute(select(table).filter_by(**lookup)).first():
        conn.execute(table.insert().values(**values))


def sync_file(conn, row, user_id=None):
    if isinstance(row, Attachment):
        file_id = catalog_file(conn, row.file_path, row.file_type,
                               getattr(row, "_original_name", None), user_id=user_id)
        if row.attachable_type in ("complaint", "complaints", "complaint_resolution"):
            add_link(conn, ComplaintFile.__table__,
                     dict(file_id=file_id, complaint_id=row.attachable_id, legacy_attachment_id=row.id),
                     dict(legacy_attachment_id=row.id))
        elif row.attachable_type in ("citizen", "citizens"):
            add_link(conn, CitizenFile.__table__, dict(file_id=file_id, citizen_id=row.attachable_id,
                     purpose="attachment", is_current=True), dict(file_id=file_id, citizen_id=row.attachable_id))
        else:
            raise ValueError("Unsupported legacy attachment owner; migration stopped without deleting it")
    elif isinstance(row, EvidenceFile):
        file_id = catalog_file(conn, row.file_path, row.file_type, row.name, user_id)
        add_link(conn, EvidenceReplyFile.__table__,
                 dict(file_id=file_id, reply_id=row.reply_id, legacy_evidence_file_id=row.id),
                 dict(legacy_evidence_file_id=row.id))
    elif isinstance(row, Citizen) and row.identity_card_url:
        file_id = catalog_file(conn, row.identity_card_url,
                               name=getattr(row, "_identity_original_name", None), user_id=user_id)
        conn.execute(update(CitizenFile).where(CitizenFile.citizen_id == row.id,
                     CitizenFile.purpose == "identity").values(is_current=False))
        table = CitizenFile.__table__
        if conn.execute(select(table).filter_by(file_id=file_id, citizen_id=row.id)).first():
            conn.execute(table.update().filter_by(file_id=file_id, citizen_id=row.id).values(is_current=True))
        else:
            conn.execute(table.insert().values(file_id=file_id, citizen_id=row.id, purpose="identity", is_current=True))


def backfill_files(db):
    conn = db.connection()
    # Load only the columns the legacy schema actually has: at this point in
    # the migration chain (revision 0002) current models may already declare
    # columns added by later revisions (e.g. citizens.complaints_portal_id at
    # 0021), and a full ORM load would select them and fail.
    from sqlalchemy.orm import load_only
    loads = (
        (Attachment, [Attachment.id, Attachment.file_path, Attachment.file_type,
                      Attachment.attachable_type, Attachment.attachable_id]),
        (EvidenceFile, [EvidenceFile.id, EvidenceFile.reply_id, EvidenceFile.file_path,
                       EvidenceFile.name, EvidenceFile.file_type]),
        (Citizen, [Citizen.id, Citizen.identity_card_url]),
    )
    for model, columns in loads:
        for row in db.query(model).options(load_only(*columns)):
            sync_file(conn, row)


@event.listens_for(Session, "before_flush")
def capture_files(db, context, instances):
    from sqlalchemy import inspect
    for row in list(db.new) + list(db.dirty):
        if row in db.deleted:
            continue
        if isinstance(row, (Attachment, EvidenceFile)) or (
            isinstance(row, Citizen) and (row in db.new or inspect(row).attrs.identity_card_url.history.has_changes())
        ):
            db.info.setdefault("catalog_pending", []).append(row)


@event.listens_for(Session, "after_flush_postexec")
def flush_files(db, context):
    for row in db.info.pop("catalog_pending", []):
        sync_file(db.connection(), row, request_context.get().get("actor_user_id"))


@event.listens_for(Session, "after_rollback")
def clear_pending(db):
    for key in ("catalog_pending", "arabic_translations", "audit_pending"):
        db.info.pop(key, None)


def protected_path(file):
    from fastapi import HTTPException
    if file.purged_at is not None:
        raise HTTPException(410, "حُذف محتوى الملف وفق سياسة الاحتفاظ؛ بقي سجل الشكوى محفوظًا")
    path = Path(file.storage_key).resolve()
    if file.storage_disk != "local" or not path.is_relative_to(UPLOAD_DIR.resolve()) or not path.is_file():
        raise HTTPException(404, "الملف غير موجود في التخزين")
    return path

def read_protected_file(file) -> bytes:
    from fastapi import HTTPException
    if file.purged_at is not None:
        raise HTTPException(410, "حُذف محتوى الملف وفق سياسة الاحتفاظ؛ بقي سجل الشكوى محفوظًا")
    if file.storage_disk == "supabase":
        try:
            return read_upload_bytes(file.storage_key)
        except FileNotFoundError:
            raise HTTPException(404, "الملف غير موجود في التخزين")
    return protected_path(file).read_bytes()