from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import or_
from sqlalchemy.orm import Session, selectinload

from app.db.session import get_db
from app.models.complaint import Complaint, ComplaintType, StatusEnum, PublicComplaintReport
from app.core.security import _attempts
import time
from io import BytesIO

from fastapi.responses import Response
from app.services.public_complaints import public_complaint
from app.services.translations import localized
from app.schemas.public_review import ReportInput

router = APIRouter()
PUBLIC_TRANSPARENCY_STATUSES = (StatusEnum.PENDING, StatusEnum.IN_PROGRESS, StatusEnum.RESOLVED, StatusEnum.REJECTED)


@router.post("/{complaint_id}/reports", status_code=201)
def report_public_text(complaint_id: int, data: ReportInput, request: Request,
                       db: Session = Depends(get_db)):
    complaint = db.query(Complaint).filter(
        Complaint.id == complaint_id,
        Complaint.is_public.is_(True),
        Complaint.status.in_(PUBLIC_TRANSPARENCY_STATUSES),
    ).first()
    if not complaint:
        raise HTTPException(404, "الشكوى العامة غير موجودة")
    # Reporting never hides a complaint automatically. Limit unauthenticated
    # writes using the socket peer, not caller-controlled forwarded headers.
    key = ("public-report", request.client.host if request.client else "unknown")
    attempts = _attempts[key]
    now = time.monotonic()
    while attempts and now - attempts[0] > 600:
        attempts.popleft()
    if len(attempts) >= 10:
        raise HTTPException(429, "بلاغات كثيرة، حاول بعد عشر دقائق")
    attempts.append(now)
    db.add(PublicComplaintReport(complaint_id=complaint_id, reason=data.reason))
    db.commit()
    return {"message": "تم استلام البلاغ للمراجعة. لا يؤدي البلاغ وحده إلى إخفاء النصوص."}


# @router.get("/submit-qr.png")
# def submit_qr(request: Request, download: bool = False, authority_id: str | None = None,
#               db: Session = Depends(get_db)):
#     """Return a QR code for the global submission form or a scoped authority page.

#     ``authority_id`` is the authority's public GUID. The QR encodes that GUID so
#     the link stays stable and non-enumerable.
#     """
#     import qrcode

#     target_path = "/complaints/new"
#     filename = "submit-complaint-qr.png"
#     if authority_id is not None:
#         from app.services.authority_access import resolve_public_directorate
#         row = resolve_public_directorate(db, authority_id)
#         if row is None:
#             raise HTTPException(404, "الهيئة غير موجودة")
#         target_path = f"/?authority_id={row.public_id}"
#         filename = f"authority-{row.public_id}-qr.png"
#     target = str(request.base_url).rstrip("/") + target_path
#     image = qrcode.make(target, box_size=8, border=4)
#     output = BytesIO()
#     image.save(output, format="PNG")
#     headers = {}
#     if download:
#         headers["Content-Disposition"] = f'attachment; filename="{filename}"'
#     return Response(content=output.getvalue(), media_type="image/png", headers=headers)


@router.get("/authorities/{identifier}")
def public_authority(identifier: str, db: Session = Depends(get_db)):
    """Public authority page addressed by its opaque GUID (legacy integer id also resolves)."""
    from app.models.access import Directorate
    from app.services.authority_access import (
        available_subtree_ids, directorate_available, resolve_public_directorate,
    )
    from app.services.translations import localized
    from app.api.v1.endpoints.directorates import serialize

    row = resolve_public_directorate(db, identifier)
    if row is None:
        raise HTTPException(404, "الهيئة غير موجودة")
    available_ids = available_subtree_ids(db, row.id)
    descendants = []
    if available_ids:
        for item in db.query(Directorate).filter(Directorate.id.in_(available_ids)).order_by(Directorate.id):
            if item.id != row.id:
                descendants.append(serialize(item))
    return {
        "id": row.id,
        "public_id": row.public_id,
        "parent_id": row.parent_id,
        **localized(row),
        "is_main_authority": row.parent_id is None,
        "accepting_complaints": directorate_available(db, row.id),
        "descendants": descendants,
    }


@router.get("")
@router.get("/")
def public_list(page: int = Query(1, ge=1), page_size: int = Query(12, ge=1, le=50),
                category: str | None = Query(None, max_length=150),
                complaint_type_id: int | None = Query(None, ge=1),
                status: StatusEnum | None = None,
                directorate_id: int | None = Query(None, ge=1),
                authority_id: str | None = None,
                db: Session = Depends(get_db)):
    from app.services.access_admin import directorate_or_422
    directorate_or_422(db, directorate_id, active=False)
    authority_scope = None
    if authority_id is not None:
        from app.models.access import Directorate
        from app.services.authority_access import resolve_public_directorate, subtree_ids
        row = resolve_public_directorate(db, authority_id)
        if row is None:
            raise HTTPException(404, "الهيئة غير موجودة")
        authority_scope = subtree_ids(db, row.id)
        if directorate_id is not None and directorate_id not in authority_scope:
            raise HTTPException(422, "المديرية خارج نطاق هذه الهيئة")
    visible_statuses = PUBLIC_TRANSPARENCY_STATUSES
    query = db.query(Complaint).filter(
        Complaint.is_public.is_(True), Complaint.status.in_(visible_statuses)
    )
    if complaint_type_id is not None:
        query = query.filter(Complaint.complaint_type_id == complaint_type_id)
    if category:
        matching_type_ids = [
            row.id for row in db.query(ComplaintType)
            if localized(row)["name"] == category
        ]
        category_filter = Complaint.category == category
        if matching_type_ids:
            category_filter = or_(category_filter, Complaint.complaint_type_id.in_(matching_type_ids))
        query = query.filter(category_filter)
    if status:
        if status not in visible_statuses:
            query = query.filter(Complaint.id == -1)
        else:
            query = query.filter(Complaint.status == status)
    if directorate_id is not None:
        query = query.filter(Complaint.directorate_id == directorate_id)
    elif authority_scope is not None:
        query = query.filter(Complaint.directorate_id.in_(authority_scope)) if authority_scope else query.filter(Complaint.id == -1)
    total = query.count()
    rows = query.options(selectinload(Complaint.notes), selectinload(Complaint.citizen)).order_by(
        Complaint.created_at.desc(), Complaint.id.desc()
    ).offset((page - 1) * page_size).limit(page_size).all()
    return {
        "items": [public_complaint(row) for row in rows],
        "total": total, "page": page, "page_size": page_size,
        "pages": (total + page_size - 1) // page_size,
    }


@router.get("/{complaint_id}")
def public_detail(complaint_id: int, authority_id: str | None = None,
                  db: Session = Depends(get_db)):
    query = db.query(Complaint).filter(
        Complaint.id == complaint_id,
        Complaint.is_public.is_(True),
        Complaint.status.in_(PUBLIC_TRANSPARENCY_STATUSES),
    )
    if authority_id is not None:
        from app.services.authority_access import resolve_public_directorate, subtree_ids
        row = resolve_public_directorate(db, authority_id)
        if row is None:
            raise HTTPException(404, "الهيئة غير موجودة")
        query = query.filter(Complaint.directorate_id.in_(subtree_ids(db, row.id)))
    complaint = query.first()
    if not complaint:
        raise HTTPException(404, "الشكوى العامة غير موجودة")
    return public_complaint(complaint)
