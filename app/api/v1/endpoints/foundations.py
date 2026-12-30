"""Private files/history and global audit. No public file-serving mount."""
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import FileResponse, Response
from urllib.parse import quote
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.models.foundations import (
    StoredFile, ComplaintFile, CitizenFile, EvidenceReplyFile, AuditEvent, ComplaintHistory,
)
from app.models.complaint import Complaint, EvidenceReply, EvidenceRequest
from app.models.user import Citizen,User
from app.services.access import require_permission, check_permission
from app.services.file_catalog import protected_path, read_protected_file
from app.services.access_admin import directorate_or_422
from app.core.security import (
    current_employee, employee_if_authenticated, authorize_reader, authorize_owner, authorize_complaint,
    owns_citizen, is_bot, require_bot_owner,
)

router = APIRouter()


def complaint_row(db, identifier):
    row = db.get(Complaint, identifier)
    if not row:
        raise HTTPException(404, "الشكوى غير موجودة")
    return row


@router.get("/files/{identifier}/download")
def download(identifier: int, request: Request, db: Session = Depends(get_db)):
    file = db.get(StoredFile, identifier)
    if not file:
        raise HTTPException(404, "الملف غير موجود")
    # Identity association is restrictive even if bytes were also attached elsewhere.
    identity_links = db.query(CitizenFile).filter_by(file_id=identifier, purpose="identity").all()
    if identity_links:
        allowed = False
        for link in identity_links:
            if is_bot(request):
                require_bot_owner(request, db, link.citizen_id)
                if not db.get(Citizen, link.citizen_id).telegram_trusted:
                    raise HTTPException(403, "تظهر صورة الهوية بعد تأكيد الهوية")
                allowed = True
                break
            if owns_citizen(request, link.citizen_id):
                allowed = True
                break
        if not allowed:
            employee = current_employee(request, db)
            # Whoever may verify a complaint's identity may see the photo sent with it.
            for complaint in db.query(Complaint).filter_by(identity_file_id=identifier).all():
                try:
                    authorize_complaint(employee, complaint, "files.identity.read")
                    allowed = True
                    break
                except HTTPException:
                    continue
        if not allowed:
            check_permission(employee, "files.identity.read", global_only=True)
    else:
        links = db.query(ComplaintFile).filter_by(file_id=identifier).all()
        evidence_links = db.query(EvidenceReplyFile).filter_by(file_id=identifier).all()
        if not links and not evidence_links:
            raise HTTPException(404, "لا توجد علاقة قابلة للوصول للملف")
        authorized = False
        for link in links:
            complaint = complaint_row(db, link.complaint_id)
            try:
                employee = employee_if_authenticated(request, db)
                if employee and not is_bot(request):
                    authorize_complaint(employee, complaint, "complaints.files.read")
                else:
                    authorize_owner(request, db, complaint)
                authorized = True
                break
            except HTTPException:
                continue
        if not authorized:
            for link in evidence_links:
                reply = db.get(EvidenceReply, link.reply_id)
                evidence = db.get(EvidenceRequest, reply.request_id)
                complaint = complaint_row(db, evidence.complaint_id)
                try:
                    authorize_reader(request, db, complaint)
                    employee = employee_if_authenticated(request, db)
                    if employee and not is_bot(request):
                        authorize_complaint(employee, complaint, "evidence.files.read")
                    authorized = True
                    break
                except HTTPException:
                    continue
        if not authorized:
            raise HTTPException(403, "لا تملك صلاحية تنزيل الملف")
    if file.storage_disk == "supabase":
        data = read_protected_file(file)
        safe_name = quote(file.original_name or "file")
        return Response(
            content=data,
            media_type="application/octet-stream",
            headers={"Content-Disposition": f"attachment; filename*=UTF-8''{safe_name}"},
        )
    path = protected_path(file)
    return FileResponse(path, filename=file.original_name, media_type="application/octet-stream")


@router.get("/admin/audit-events")
def audit_events(page: int = Query(1, ge=1), page_size: int = Query(25, ge=1, le=100),
                 action: str | None = None, entity_type: str | None = None,
                 actor=Depends(require_permission("audit.view", global_only=True)),
                 db: Session = Depends(get_db)):
    query = db.query(AuditEvent)
    if action:
        query = query.filter_by(action=action)
    if entity_type:
        query = query.filter_by(entity_type=entity_type)
    total = query.count()
    return {"total": total, "page": page, "items": [
        {key: getattr(row, key) for key in (
            "id", "actor_user_id", "action", "entity_type", "entity_id", "changes",
            "source", "request_id", "created_at",
        )} for row in query.order_by(AuditEvent.id.desc()).offset((page - 1) * page_size).limit(page_size)]}


@router.get("/admin/audit-events/entity-types")
def audit_entity_types(actor=Depends(require_permission("audit.view", global_only=True)),
                       db: Session = Depends(get_db)):
    return [
        row[0] for row in db.query(AuditEvent.entity_type).distinct()
        .filter(AuditEvent.entity_type.is_not(None))
        .order_by(AuditEvent.entity_type)
    ]


@router.get("/complaints/{identifier}/history")
def history(identifier: int, request: Request, page: int = Query(1, ge=1),
            page_size: int = Query(25, ge=1, le=100), db: Session = Depends(get_db)):
    complaint = complaint_row(db, identifier)
    authorize_reader(request, db, complaint)
    staff = employee_if_authenticated(request, db) is not None and not is_bot(request)
    query = db.query(ComplaintHistory).filter_by(complaint_id=identifier)
    fields = ["id", "event", "old_status", "new_status", "old_directorate_id",
              "new_directorate_id", "old_progress", "new_progress", "created_at"]
    if staff:
        fields += ["actor_user_id", "reason", "source", "request_id"]

    total = query.count()
    rows = query.order_by(ComplaintHistory.id).offset((page - 1) * page_size).limit(page_size).all()

    actors = {}
    if staff:
        actor_ids = {row.actor_user_id for row in rows if row.actor_user_id is not None}
        if actor_ids:
            for user in db.query(User).filter(User.id.in_(actor_ids)).all():
                actors[user.id] = {
                    "actor_username": getattr(user, "username", None),
                    "actor_name": getattr(user, "full_name", None) or getattr(user, "username", None),
                }

    items = []
    for row in rows:
        item = {key: getattr(row, key) for key in fields}
        if staff:
            actor_info = actors.get(row.actor_user_id) or {}
            item["actor_username"] = actor_info.get("actor_username")
            item["actor_name"] = actor_info.get("actor_name")
        items.append(item)

    return {"total": total, "page": page, "items": items}

class TransferInput(BaseModel):
    directorate_id: int = Field(gt=0)
    complaint_type_id: int = Field(gt=0)
    reason: str = Field(min_length=3, max_length=1000)


@router.post("/complaints/{identifier}/transfer")
def transfer(identifier: int, data: TransferInput, actor=Depends(current_employee),
             db: Session = Depends(get_db)):
    complaint = complaint_row(db, identifier)
    authorize_complaint(actor, complaint, "complaints.transfer")
    check_permission(actor, "complaints.transfer", data.directorate_id)
    directorate_or_422(db, data.directorate_id)
    if complaint.directorate_id == data.directorate_id:
        raise HTTPException(409, "Cannot transfer a complaint to the same authority")
    from app.models.access import Directorate
    from app.models.complaint import ComplaintType
    selected = db.get(Directorate, data.directorate_id)
    complaint_type = db.get(ComplaintType, data.complaint_type_id)
    if selected is None or complaint_type is None or not complaint_type.is_active:
        raise HTTPException(422, "Choose an active complaint type from the destination authority")
    ancestors = []
    current = selected
    visited = set()
    while current is not None and current.id not in visited:
        visited.add(current.id)
        ancestors.append(current.id)
        current = current.parent
    directly_assigned = complaint_type.directorate_id == selected.id
    inherited_from_ancestor = (
        complaint_type.inherit_to_children
        and complaint_type.directorate_id in ancestors[1:]
    )
    if not directly_assigned and not inherited_from_ancestor:
        raise HTTPException(422, "Choose an active complaint type from the destination authority")
    db.info["history_reason"] = data.reason
    complaint.directorate_id = data.directorate_id
    complaint.complaint_type_id = complaint_type.id
    complaint.category = complaint_type.name
    complaint.sla_duration_minutes = complaint_type.sla_duration_minutes
    db.commit()
    return {"id": identifier, "directorate_id": complaint.directorate_id,
            "complaint_type_id": complaint.complaint_type_id}