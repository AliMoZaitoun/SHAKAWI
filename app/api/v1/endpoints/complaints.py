from pathlib import Path
from datetime import date, datetime, timezone
from sqlalchemy import or_
from fastapi import APIRouter, Body, Depends, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, Response
from app.services import exports
from app.models.complaint import PriorityEnum
from app.services.identity_check import result_data as identity_check_data
from sqlalchemy.orm import Session, selectinload
from app.models.foundations import AuditEvent
from sqlalchemy.exc import IntegrityError

from app.core.security import (
    authorize_complaint, authorize_owner, bot_may_read, can_submit, check_recovery_rate,
    current_employee, is_bot, owns_citizen, require_bot, require_bot_owner,
)
from app.db.session import get_db
from app.models.complaint import Attachment, Complaint, ComplaintNote, StatusEnum, PublicComplaintReview
from app.schemas.public_review import ReviewInput
from app.services.public_review import ACTION_LABELS, review_data
from app.models.user import Citizen
from app.schemas.complaint import ComplaintCreate, NoteCreate, ProcessingUpdate
from app.services.complaint_service import ComplaintService
from app.services.notifications import MESSAGES, notify, notify_file, notify_note
from app.services.uploads import UPLOAD_DIR, save_upload
from app.services.access import has_permission, scope_query
from app.models.access import Directorate
from app.services.access_admin import directorate_or_422
from app.models.foundations import StoredFile, ComplaintFile, CitizenFile
from app.services.file_catalog import protected_path
from app.services.complaint_types import complaint_category_label, complaint_snapshot_data


router = APIRouter()


def find_complaint(db, complaint_id):
    complaint = db.get(Complaint, complaint_id)
    if not complaint:
        raise HTTPException(404, "الشكوى غير موجودة")
    return complaint


def note_data(note, staff=False):
    data = {
        "id": note.id, "note": note.note, "is_internal": note.is_internal,
        "audience": "internal" if note.is_internal else note.audience,
        "created_at": note.created_at,
    }
    if staff:
        data.update(author_name=note.author.full_name if note.author else "موظف",
                    notification_status=note.notification_status,
                    notification_error=note.notification_error)
    return data


def complaint_data(db, complaint, staff=False, employee=None):
    notes = sorted(complaint.notes, key=lambda n: n.id)
    visible = notes if staff else [n for n in notes if not n.is_internal]
    public_notes = [n for n in notes if not n.is_internal]
    from app.services.evidence import request_data
    data = {
        "id": complaint.id, "tracking_code": complaint.tracking_code,
        "directorate_id": complaint.directorate_id, "title": complaint.title,
        "details": complaint.details, "category": complaint_category_label(complaint),
        "address": complaint.address,
        "latitude": complaint.latitude,
        "longitude": complaint.longitude,
        "complaint_type": complaint_snapshot_data(complaint),
        "is_public": complaint.is_public,
        "is_archived": bool(complaint.is_archived),
        "directorate_name": complaint.directorate.name if complaint.directorate else "",
        "public_review": review_data(complaint, staff and employee is not None
                                     and has_permission(employee, "public.review", complaint.directorate_id)),
        "priority": complaint.priority, "status": complaint.status,
        "created_at": complaint.created_at, "updated_at": complaint.updated_at,
        "progress": complaint.progress, "resolution_report": complaint.resolution_report,
        "notes": [note_data(n, staff) for n in visible],
        "admin_notes": public_notes[-1].note if public_notes else "",
        "attachments": [],
        "evidence_requests": [
            request_data(r, staff) for r in complaint.evidence_requests
        ] if not staff or (employee and has_permission(employee, "evidence.read", complaint.directorate_id)) else [],
    }
    if staff:
        citizen = complaint.citizen
        data["citizen"] = {
            "first_name": citizen.first_name, "last_name": citizen.last_name,
            "phone": citizen.phone, "national_id": citizen.national_id,
            "identity_check": identity_check_data(db, citizen.id),
        } if citizen else None
        data["identity_file_url"] = (f"/api/v1/files/{complaint.identity_file_id}/download"
                                     if complaint.identity_file_id else None)
        data["identity_verified_at"] = complaint.identity_verified_at
    if not staff or (employee and has_permission(employee, "complaints.files.read", complaint.directorate_id)):
        rows = (
            db.query(StoredFile, ComplaintFile, Attachment)
            .join(ComplaintFile, ComplaintFile.file_id == StoredFile.id)
            .outerjoin(Attachment, Attachment.id == ComplaintFile.legacy_attachment_id)
            .filter(ComplaintFile.complaint_id == complaint.id)
            .all()
        )
        for item, link, att in rows:
            is_resolution = bool(att and att.attachable_type == "complaint_resolution")
            data["attachments"].append({
                "id": link.legacy_attachment_id or item.id, "file_id": item.id,
                "name": item.original_name,
                "file_type": item.mime_type,
                "is_available": item.purged_at is None,
                "is_resolution": is_resolution,
                "file_url": f"/api/v1/files/{item.id}/download" if item.purged_at is None else None,        
            })
    return data


@router.post("/{complaint_id}/verify-identity")
def verify_identity(complaint_id: int, employee=Depends(current_employee),
                    db: Session = Depends(get_db)):
    complaint = find_complaint(db, complaint_id)
    authorize_complaint(employee, complaint, "complaints.update")
    if not complaint.identity_file_id:
        raise HTTPException(409, "لا توجد صورة هوية مرفقة بهذه الشكوى")
    complaint.identity_verified_at = datetime.now(timezone.utc)
    complaint.identity_verified_by = employee.id
    citizen = complaint.citizen
    if citizen.telegram_id and complaint.filed_by_telegram_id == citizen.telegram_id:
        citizen.telegram_trusted = True
    from app.services.audit import record_event
    record_event(db, "complaint.identity_verified", "complaints", complaint.id,
                 actor_user_id=employee.user_id)
    db.commit()
    return {"id": complaint.id, "identity_verified_at": complaint.identity_verified_at}

@router.delete("/{complaint_id}/attachments/{attachment_id}")
def delete_resolution_attachment(
    complaint_id: int,
    attachment_id: int,
    employee=Depends(current_employee),
    db: Session = Depends(get_db),
):
    complaint = find_complaint(db, complaint_id)
    authorize_complaint(employee, complaint, "complaints.update")
    link = db.query(ComplaintFile).filter_by(
        complaint_id=complaint_id, legacy_attachment_id=attachment_id
    ).first()
    if not link:
        raise HTTPException(404, "المرفق غير موجود")
    att = db.get(Attachment, attachment_id)
    if not att or att.attachable_type != "complaint_resolution":
        raise HTTPException(403, "يمكن حذف مرفقات الحل فقط")

    file_path = att.file_path
    try:
        db.delete(link)
        db.flush()  # حذف السطر المرتبط أولاً قبل حذف Attachment
        db.delete(att)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="لا يمكن حذف المرفق لوجود ارتباطات تمنع حذفه في قاعدة البيانات.",
        )

    if file_path:
        Path(file_path).unlink(missing_ok=True)
    return {"message": "تم حذف مرفق الحل"}

@router.post("/{complaint_id}/public-review")
async def review_public_text(complaint_id: int, data: ReviewInput,
                             employee=Depends(current_employee), db: Session = Depends(get_db)):
    complaint = find_complaint(db, complaint_id)
    authorize_complaint(employee, complaint, "public.review")
    if not complaint.is_public:
        raise HTTPException(409, "الشكوى خاصة؛ لا يمكن نشرها أو مراجعة نصوصها العامة")
    if data.action == "hide":
        if complaint.public_text_hidden:
            raise HTTPException(409, "النصوص مخفية بالفعل")
        complaint.public_text_hidden = True
    elif data.action == "restore":
        if not complaint.public_text_hidden:
            raise HTTPException(409, "النصوص ظاهرة بالفعل")
        complaint.public_text_hidden = False
    review = PublicComplaintReview(complaint_id=complaint.id, author_id=employee.id,
                                   action=data.action, reason=data.reason)
    db.add(review)
    db.flush()
    for report in complaint.public_reports:
        if report.review_id is None:
            report.review_id = review.id
    # Preserve the decision even if Telegram is unavailable. The owner also
    # sees the durable notice through secret tracking and their complaint list.
    db.commit()
    result = await notify(complaint.citizen, complaint.tracking_code,
                          ACTION_LABELS[data.action] + "\nالسبب: " + data.reason,
                          kind="status")
    review.notification_status = result["status"]
    db.commit()
    return {"message": "تم حفظ قرار المراجعة", "notification": result}


@router.post("/")
def create_complaint(data: ComplaintCreate, request: Request, db: Session = Depends(get_db)):
    if is_bot(request):
        require_bot_owner(request, db, data.citizen_id)
    if not is_bot(request) and not can_submit(request, data.citizen_id):
        raise HTTPException(403, "يرجى إدخال بيانات المواطن أولاً")
    if not db.get(Citizen, data.citizen_id):
        raise HTTPException(404, "المواطن غير موجود")
    directorate_or_422(db, data.directorate_id)
    from app.services.authority_access import directorate_available
    if not directorate_available(db, data.directorate_id):
        raise HTTPException(422, "الجهة غير متاحة حاليًا لتقديم الشكاوى")
    complaint = ComplaintService.create_complaint(db, data)
    if is_bot(request):
        complaint.filed_by_telegram_id = complaint.citizen.telegram_id
        # The bot uploads the photo only while registering, just before this call.
        current = db.query(CitizenFile).filter_by(
            citizen_id=data.citizen_id, purpose="identity", is_current=True).first()
        first = db.query(Complaint.id).filter(
            Complaint.filed_by_telegram_id == complaint.citizen.telegram_id,
            Complaint.id != complaint.id).first() is None
        complaint.identity_file_id = current.file_id if current and first else None
    else:
        uploaded = request.session.pop("identity_file", None)
        if uploaded and uploaded[0] == data.citizen_id:
            complaint.identity_file_id = uploaded[1]
        for key in ("tracked_complaints", "filed_complaints"):
            request.session[key] = (request.session.get(key, []) + [complaint.id])[-10:]
    db.commit()
    return complaint_data(db, complaint)


def filtered_complaints(db, employee, status=None, complaint_type_id=None, category=None,
                        date_from=None, date_to=None, priority=None, is_public=None,
                        directorate_id=None, archived=None,
                        national_id=None):
    query = db.query(Complaint).options(
        selectinload(Complaint.notes), selectinload(Complaint.citizen), selectinload(Complaint.directorate))
    query = scope_query(query, Complaint, employee, "complaints.view")
    if status:
        query = query.filter(Complaint.status == status)
    if priority:
        query = query.filter(Complaint.priority == priority)
    if complaint_type_id is not None:
        query = query.filter(Complaint.complaint_type_id == complaint_type_id)
    if category:
        query = query.filter(Complaint.category == category)
    if is_public is not None:
        query = query.filter(Complaint.is_public.is_(is_public))
    if directorate_id is not None:
        query = query.filter(Complaint.directorate_id == directorate_id)
    if archived is not None:
        query = query.filter(Complaint.is_archived.is_(archived))
    if date_from:
        query = query.filter(Complaint.created_at >= datetime.combine(date_from, datetime.min.time(), timezone.utc))
    if date_to:
        query = query.filter(Complaint.created_at <= datetime.combine(date_to, datetime.max.time(), timezone.utc))
    if national_id and national_id.strip():
        nid = national_id.strip()
        query = query.join(Complaint.citizen).filter(Citizen.national_id == nid)
    return query.order_by(Complaint.id.desc())


def complaint_filters(status: StatusEnum | None = None, complaint_type_id: int | None = Query(None, ge=1),
                      category: str | None = Query(None, max_length=150),
                      date_from: date | None = None, date_to: date | None = None,
                      priority: PriorityEnum | None = None, is_public: bool | None = None,
                      directorate_id: int | None = Query(None, ge=1), archived: bool | None = None,
                      national_id: str | None = Query(None, max_length=11)):
    return dict(status=status, complaint_type_id=complaint_type_id, category=category,
                date_from=date_from, date_to=date_to, priority=priority, is_public=is_public,
                directorate_id=directorate_id, archived=archived,
                national_id=national_id.strip() if national_id else None)


@router.get("/")
def list_complaints(filters: dict = Depends(complaint_filters),
                    q: str | None = Query(None, max_length=150),
                    page: int | None = Query(None, ge=1),
                    page_size: int = Query(20, ge=1, le=100),
                    employee=Depends(current_employee), db: Session = Depends(get_db)):
    query = filtered_complaints(db, employee, **filters)
    term = (q or "").strip()
    if term:
        query = query.filter(or_(
            Complaint.title.icontains(term, autoescape=True),
            Complaint.tracking_code.icontains(term, autoescape=True),
            Complaint.category.icontains(term, autoescape=True),
            Complaint.citizen.has(Citizen.national_id.contains(term, autoescape=True)),
        ))

    def rows(items):
        return [complaint_data(db, c, staff=True, employee=employee) for c in items]

    if page is None:
        return rows(query.all())
    total = query.order_by(None).count()
    items = query.offset((page - 1) * page_size).limit(page_size).all()
    return {"items": rows(items), "total": total}


def _download(content, filename, media_type):
    return Response(content, media_type=media_type, headers={
        "Content-Disposition": f'attachment; filename="{filename}"',
        "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store"})


@router.get("/export.xlsx")
def export_xlsx(filters: dict = Depends(complaint_filters),
                employee=Depends(current_employee), db: Session = Depends(get_db)):
    rows = filtered_complaints(db, employee, **filters).all()
    return _download(exports.complaints_xlsx(rows), "complaints.xlsx",
                     "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@router.get("/export.pdf")
def export_pdf(filters: dict = Depends(complaint_filters),
               employee=Depends(current_employee), db: Session = Depends(get_db)):
    rows = filtered_complaints(db, employee, **filters).all()
    return _download(exports.complaints_pdf(rows), "complaints.pdf", "application/pdf")


@router.get("/{complaint_id}/download.pdf")
def download_complaint_pdf(complaint_id: int, employee=Depends(current_employee),
                           db: Session = Depends(get_db)):
    complaint = find_complaint(db, complaint_id)
    authorize_complaint(employee, complaint)
    notes = [n.note for n in sorted(complaint.notes, key=lambda n: n.id)
             if n.audience == "public" and not n.is_internal]
    return _download(exports.complaint_detail_pdf(complaint, notes),
                     f"complaint-{complaint.id}.pdf", "application/pdf")

@router.get("/{complaint_id}/statement.pdf")
def download_complaint_statement_pdf(
    complaint_id: int,
    request: Request,
    lang: str = Query("ar", max_length=10),
    sections: str | None = Query(None, max_length=400),
    db: Session = Depends(get_db),
):
    complaint = find_complaint(db, complaint_id)

    employee = None
    try:
        employee = current_employee(request, db)
        authorize_complaint(employee, complaint)
    except HTTPException:
        employee = None
        tracked = complaint.id in request.session.get("tracked_complaints", [])
        if not (owns_citizen(request, complaint.citizen_id) or tracked):
            raise HTTPException(403, "لا تملك صلاحية تحميل هذه الإفادة")

    allowed_sections = {
        "tracking_code", "title", "details", "directorate",
        "category", "created_at", "status", "progress",
        "resolution_report", "public_updates", "citizen_contact",
    }
    selected = None
    if sections is not None:
        selected = [s.strip() for s in sections.split(",") if s.strip() in allowed_sections]

    public_notes = [
        {"note": n.note, "created_at": n.created_at}
        for n in sorted(complaint.notes, key=lambda n: n.id)
        if not n.is_internal and n.audience == "public"
    ]

    attachments = [
        item.original_name
        for item, _ in db.query(StoredFile, ComplaintFile)
        .join(ComplaintFile, ComplaintFile.file_id == StoredFile.id)
        .filter(ComplaintFile.complaint_id == complaint.id)
        .all()
    ]

    is_staff = employee is not None
    pdf_bytes = exports.complaint_statement_pdf(
        complaint,
        sections=selected,
        lang=lang,
        directorate_name=complaint.directorate.name if complaint.directorate else "",
        category_label=complaint_category_label(complaint, lang),
        exporter_name=getattr(employee, "full_name", "") if is_staff else "",
        attachments=attachments,
        public_notes=public_notes,
        include_citizen_contact=is_staff,
    )
    return _download(pdf_bytes, f"statement-{complaint.id}.pdf", "application/pdf")


def _set_archived(db, employee, complaint_id, value):
    complaint = find_complaint(db, complaint_id)
    authorize_complaint(employee, complaint, "complaints.update")
    complaint.is_archived = value
    complaint.archived_at = datetime.now(timezone.utc) if value else None
    db.commit()
    return {"id": complaint.id, "is_archived": value}


@router.post("/{complaint_id}/archive")
def archive_complaint(complaint_id: int, employee=Depends(current_employee), db: Session = Depends(get_db)):
    return _set_archived(db, employee, complaint_id, True)


@router.post("/{complaint_id}/unarchive")
def unarchive_complaint(complaint_id: int, employee=Depends(current_employee), db: Session = Depends(get_db)):
    return _set_archived(db, employee, complaint_id, False)


@router.get("/track/{tracking_code}")
def track(
    tracking_code: str,
    request: Request,
    guid: str | None = Query(default=None, max_length=100),
    db: Session = Depends(get_db),
):
    check_recovery_rate(request)
    query = db.query(Complaint).filter(
        Complaint.tracking_code == tracking_code.strip().upper()
    )

    if guid and guid.strip():
        directorate = db.query(Directorate).filter_by(public_id=guid.strip()).first()
        if not directorate:
            raise HTTPException(404, "رمز التتبع غير موجود")
        query = query.filter(Complaint.directorate_id == directorate.id)

    complaint = query.first()
    if not complaint:
        raise HTTPException(404, "رمز التتبع غير موجود")
    request.session["tracked_complaints"] = (
        [i for i in request.session.get("tracked_complaints", []) if i != complaint.id] + [complaint.id]
    )[-10:]
    return complaint_data(db, complaint)


@router.get("/citizen/{citizen_id}")
def by_citizen(citizen_id: int, request: Request, db: Session = Depends(get_db)):
    if is_bot(request):
        require_bot_owner(request, db, citizen_id)
    if not is_bot(request) and not owns_citizen(request, citizen_id):
        raise HTTPException(403, "لا تملك صلاحية الوصول إلى شكاوى هذا المواطن")
    rows = db.query(Complaint).filter_by(citizen_id=citizen_id).all()
    if is_bot(request):
        rows = [c for c in rows if bot_may_read(c)]
    return [complaint_data(db, c) for c in rows]


@router.get("/attachments/{attachment_id}/download")
def download(attachment_id: int, request: Request, employee=Depends(current_employee), db: Session = Depends(get_db)):
    link = db.query(ComplaintFile).filter_by(legacy_attachment_id=attachment_id).first()
    if not link:
        raise HTTPException(404, "المرفق غير موجود")
    complaint = find_complaint(db, link.complaint_id)
    authorize_complaint(employee, complaint, "complaints.files.read")
    from app.api.v1.endpoints.foundations import download as catalog_download
    return catalog_download(link.file_id, request, db)


@router.get("/{complaint_id}")
def get_complaint(complaint_id: int, request: Request, db: Session = Depends(get_db)):
    complaint = find_complaint(db, complaint_id)
    if is_bot(request):
        authorize_owner(request, db, complaint)
        return complaint_data(db, complaint)
    employee = current_employee(request, db)
    authorize_complaint(employee, complaint)
    return complaint_data(db, complaint, staff=True, employee=employee)


@router.post("/{complaint_id}/attachments/")
async def upload_attachment(
    complaint_id: int,
    request: Request,
    file: UploadFile = File(...),
    purpose: str = Query(default="complaint", pattern="^(complaint|resolution)$"),
    db: Session = Depends(get_db),
):
    complaint = find_complaint(db, complaint_id)
    if purpose == "resolution":
        employee = current_employee(request, db)
        authorize_complaint(employee, complaint, "complaints.update")
    elif is_bot(request):
        require_bot_owner(request, db, complaint.citizen_id)
    elif (not owns_citizen(request, complaint.citizen_id)
            and complaint.id not in request.session.get("filed_complaints", [])):
        employee = current_employee(request, db)
        authorize_complaint(employee, complaint, "complaints.update")

    path = await save_upload(file, db, directorate_id=complaint.directorate_id)
    attachable_type = "complaint_resolution" if purpose == "resolution" else "complaint"
    item = Attachment(file_path=path, file_type=file.content_type or "unknown",
                      attachable_type=attachable_type, attachable_id=complaint_id)

    original_name = Path((file.filename or Path(path).name).replace("\\", "/")).name
    item._original_name = original_name
    db.add(item)
    try:
        db.commit()
    except Exception:
        db.rollback()
        Path(path).unlink(missing_ok=True)
        raise
    db.refresh(item)
    if purpose == "resolution":
        await notify_file(
            complaint.citizen,
            complaint.tracking_code,
            path,
            caption=f"مرفق معالجة: {original_name}",
            filename=original_name,
        )
    link = db.query(ComplaintFile).filter_by(legacy_attachment_id=item.id).one()
    return {"id": item.id, "file_id": link.file_id, "file_path": path,
            "is_resolution": purpose == "resolution",
            "file_url": f"/api/v1/files/{link.file_id}/download", "message": "تم حفظ المرفق"}


@router.patch("/{complaint_id}/status")
async def update_status(complaint_id: int, new_status: StatusEnum,
                        data: ProcessingUpdate = Body(default_factory=ProcessingUpdate),
                        employee=Depends(current_employee), db: Session = Depends(get_db)):
    complaint = find_complaint(db, complaint_id)
    authorize_complaint(employee, complaint, "complaints.update")
    if new_status == StatusEnum.RESOLVED:
        authorize_complaint(employee, complaint, "complaints.resolve")
    if data.admin_notes.strip():
        authorize_complaint(employee, complaint, "complaints.notes.create")
    old_status = complaint.status
    old_progress = complaint.progress
    db.info["history_reason"] = data.reason
    if new_status != StatusEnum.RESOLVED and data.progress == 100:
        raise HTTPException(422, "نسبة 100٪ مخصصة للشكاوى المحلولة فقط")
    complaint.status = new_status
    if new_status == StatusEnum.RESOLVED:
        if old_status != StatusEnum.RESOLVED or complaint.resolved_at is None:
            complaint.resolved_at = datetime.now(timezone.utc)
    else:
        complaint.resolved_at = None
    if data.progress is not None:
        complaint.progress = data.progress
    if new_status == StatusEnum.RESOLVED:
        complaint.progress = 100
    elif complaint.progress == 100:
        complaint.progress = 0
    if data.resolution_report is not None and new_status == StatusEnum.RESOLVED:
        complaint.resolution_report = data.resolution_report
    if data.priority is not None:
        complaint.priority = data.priority
    note = None
    if data.admin_notes.strip():
        note = ComplaintNote(complaint_id=complaint.id, author_id=employee.id,
                             note=data.admin_notes.strip(), is_internal=False)
        db.add(note)
    db.commit()
    notification = {"status": "not_requested", "message": MESSAGES["not_requested"]}
    if note:
        notification = await notify_note(db, complaint, note)
    elif old_status != new_status or old_progress != complaint.progress:
        labels = {
            "PENDING": "قيد الانتظار",
            "IN_PROGRESS": "قيد المعالجة",
            "RESOLVED": "تمت المعالجة",
            "REJECTED": "مرفوضة",
        }
        parts = [f"حالة الشكوى: {labels[new_status.value]}"]
        if old_progress != complaint.progress or new_status != StatusEnum.PENDING:
            parts.append(f"نسبة الإنجاز: {complaint.progress}%")
        if new_status == StatusEnum.RESOLVED and (complaint.resolution_report or "").strip():
            parts.append(f"\nتقرير المعالجة:\n{complaint.resolution_report.strip()}")
        notification = await notify(
            complaint.citizen,
            complaint.tracking_code,
            "\n".join(parts),
            kind="resolution" if new_status == StatusEnum.RESOLVED else "status",
        )
    return {"message": "تم حفظ تحديث الشكوى", "new_status": new_status,
            "notification": notification}


@router.post("/{complaint_id}/notes")
async def add_note(complaint_id: int, data: NoteCreate,
                   employee=Depends(current_employee), db: Session = Depends(get_db)):
    complaint = find_complaint(db, complaint_id)
    authorize_complaint(employee, complaint, "complaints.notes.create")
    if not data.note.strip():
        raise HTTPException(422, "الملاحظة لا يمكن أن تكون فارغة")
    audience = data.audience or ("internal" if data.is_internal else "private")
    if audience == "public" and not complaint.is_public:
        raise HTTPException(409, "لا يمكن نشر تحديث عام على شكوى خاصة")
    note = ComplaintNote(complaint_id=complaint_id, author_id=employee.id,
                         note=data.note.strip(), is_internal=audience == "internal", audience=audience)
    db.add(note)
    db.commit()
    notification = await notify_note(db, complaint, note)
    return {"note": note_data(note, staff=True), "notification": notification}


@router.post("/{complaint_id}/notes/{note_id}/retry")
async def retry_note(complaint_id: int, note_id: int,
                     employee=Depends(current_employee), db: Session = Depends(get_db)):
    complaint = find_complaint(db, complaint_id)
    authorize_complaint(employee, complaint, "notifications.retry")
    note = db.get(ComplaintNote, note_id)
    if not note or note.complaint_id != complaint_id or note.is_internal:
        raise HTTPException(404, "الملاحظة غير موجودة")
    if note.notification_status == "sent":
        return {"status": "sent", "message": MESSAGES["sent"]}
    return await notify_note(db, complaint, note)
