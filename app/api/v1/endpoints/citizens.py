from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from uuid import uuid4

from app.core.security import (
    can_submit, check_recovery_rate, create_citizen_portal_token, current_employee,
    employee_if_authenticated, grant_citizen, grant_submit, is_bot, owns_citizen, require_bot, require_bot_owner,
    verify_citizen_portal_token,
)
from app.db.session import get_db
from app.models.complaint import Complaint, StatusEnum
from app.models.user import Citizen, CitizenPhone
from app.schemas.user import CitizenCreate, CitizenResponse
from app.services.complaint_types import complaint_category_label
from app.services.uploads import save_upload

router = APIRouter()


class PortalOpen(BaseModel):
    token: str = Field(min_length=90, max_length=100)


@router.get("/telegram/{telegram_id}", response_model=CitizenResponse, dependencies=[Depends(require_bot)])
def by_telegram(telegram_id: int, db: Session = Depends(get_db)):
    citizen = db.query(Citizen).filter_by(telegram_id=telegram_id).first()
    if not citizen:
        raise HTTPException(404, "المواطن غير موجود")
    return citizen


@router.get("/phone/{phone}", response_model=CitizenResponse, dependencies=[Depends(require_bot)])
def by_phone(phone: str, db: Session = Depends(get_db)):
    citizen = db.query(Citizen).filter_by(phone=phone).first()
    if not citizen:
        raise HTTPException(404, "المواطن غير موجود")
    return citizen


@router.post("/", response_model=CitizenResponse)
def create(data: CitizenCreate, request: Request, db: Session = Depends(get_db)):
    trusted_bot = is_bot(request)
    if data.telegram_id is not None and not trusted_bot:
        raise HTTPException(403, "ربط تيليغرام متاح من خلال البوت فقط")
    # A staff member can act as a citizen without a duplicate person record,
    # but only the authenticated staff session proves the account link.
    staff_user = None
    employee = employee_if_authenticated(request, db) if not trusted_bot else None
    if employee:
        staff_user = employee.user
        if not all(getattr(staff_user, field) == getattr(data, field)
                   for field in ("first_name", "last_name", "phone")):
            staff_user = None
    # The national ID is the identity. A phone may be shared within a family.
    existing = db.query(Citizen).filter_by(national_id=data.national_id).first()
    if existing:
        citizen = existing
        if trusted_bot and data.telegram_id and existing.telegram_id != data.telegram_id:
            if existing.telegram_id is not None:
                raise HTTPException(409, "هذا السجل مرتبط بحساب تيليغرام آخر")
            existing.telegram_id = data.telegram_id
            existing.telegram_trusted = False
    else:
        citizen = Citizen(**data.model_dump(exclude_none=True, exclude={"identity_card_url"}))
        if staff_user:
            if staff_user.citizen is not None:
                raise HTTPException(409, "يوجد ملف مواطن للحساب؛ لا يمكن استبدال هويته ببيانات أخرى")
            citizen.user = staff_user
        db.add(citizen)
    try:
        db.commit()
        db.refresh(citizen)
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "يوجد سجل بهذه البيانات")
    if trusted_bot:
        return citizen
    grant_submit(request, citizen.id)
    if owns_citizen(request, citizen.id):
        return citizen
    # Never echo what the record holds to someone who only knows the national ID.
    response = CitizenResponse.model_validate(citizen)
    hidden = {"first_name": data.first_name, "last_name": data.last_name, "phone": data.phone,
              "telegram_id": None, "identity_card_url": None}
    return response.model_copy(update={k: v for k, v in hidden.items()
                                       if k in CitizenResponse.model_fields})


class NationalId(BaseModel):
    national_id: str = Field(min_length=1, max_length=20)


class Unlock(NationalId):
    tracking_code: str = Field(min_length=1, max_length=30)


@router.post("/lookup")
def lookup(data: NationalId, request: Request, db: Session = Depends(get_db)):
    """National ID only: titles and statuses, no details and no tracking codes."""
    check_recovery_rate(request)
    citizen = db.query(Citizen).filter_by(national_id=data.national_id).first()
    rows = (db.query(Complaint).filter_by(citizen_id=citizen.id)
            .order_by(Complaint.id.desc()).all()) if citizen else []
    return [{"title": row.title, "status": row.status, "created_at": row.created_at} for row in rows]


@router.post("/unlock", response_model=CitizenResponse)
def unlock(data: Unlock, request: Request, db: Session = Depends(get_db)):
    """National ID plus the code of a verified complaint opens the whole record."""
    check_recovery_rate(request)
    complaint = db.query(Complaint).filter_by(
        tracking_code=data.tracking_code.strip().upper()).first()
    if (not complaint or complaint.identity_verified_at is None
            or complaint.citizen.national_id != data.national_id):
        raise HTTPException(404, "البيانات غير صحيحة، أو لم يتم تأكيد هوية هذه الشكوى بعد")
    grant_citizen(request, complaint.citizen_id)
    return complaint.citizen


@router.post("/portal/link")
def issue_complaints_portal_link(request: Request, db: Session = Depends(get_db)):
    citizen_id = request.session.get("citizen_id")
    if not citizen_id or not owns_citizen(request, citizen_id):
        raise HTTPException(403, "يلزم إثبات ملكية سجل المواطن أولًا")
    citizen = db.get(Citizen, citizen_id)
    if not citizen:
        raise HTTPException(404, "المواطن غير موجود")
    if not db.query(Complaint.id).filter_by(citizen_id=citizen.id).first():
        raise HTTPException(409, "يظهر رابط جميع الشكاوى بعد تقديم الشكوى الأولى")
    if not citizen.complaints_portal_id:
        citizen.complaints_portal_id = uuid4().hex
        db.commit()
    return {"token": create_citizen_portal_token(citizen.complaints_portal_id)}


@router.post("/portal/open")
def open_complaints_portal(data: PortalOpen, request: Request, db: Session = Depends(get_db)):
    check_recovery_rate(request)
    portal_id = verify_citizen_portal_token(data.token)
    if not portal_id:
        raise HTTPException(404, "رابط الشكاوى غير صالح")
    citizen = db.query(Citizen).filter_by(complaints_portal_id=portal_id).first()
    if not citizen:
        raise HTTPException(404, "رابط الشكاوى غير صالح")
    request.session["citizen_portal_id"] = portal_id
    return {"ok": True}


@router.get("/portal/complaints")
def complaints_portal(request: Request, lang: str | None = Query(default=None, max_length=35),
                      db: Session = Depends(get_db)):
    portal_id = request.session.get("citizen_portal_id")
    citizen = db.query(Citizen).filter_by(complaints_portal_id=portal_id).first() if portal_id else None
    if not citizen:
        request.session.pop("citizen_portal_id", None)
        raise HTTPException(401, "افتح رابط شكاواك للوصول إلى هذه الصفحة")

    rows = (
        db.query(Complaint)
        .filter_by(citizen_id=citizen.id)
        .order_by(Complaint.created_at.desc(), Complaint.id.desc())
        .all()
    )
    counts = {status.value: 0 for status in StatusEnum}
    for row in rows:
        status = row.status.value if hasattr(row.status, "value") else str(row.status)
        counts[status] = counts.get(status, 0) + 1

    from app.services.translations import localized
    items = []
    for row in rows:
        items.append({
            "id": row.id,
            "tracking_code": row.tracking_code,
            "title": row.title,
            "category": complaint_category_label(row, lang),
            "directorate_name": localized(row.directorate, lang)["name"] if row.directorate else "",
            "status": row.status.value if hasattr(row.status, "value") else str(row.status),
            "created_at": row.created_at,
            "is_public": row.is_public,
            "is_archived": bool(row.is_archived),
        })
    return {
        "statistics": {
            "total": len(rows),
            "pending": counts.get(StatusEnum.PENDING.value, 0),
            "in_progress": counts.get(StatusEnum.IN_PROGRESS.value, 0),
            "resolved": counts.get(StatusEnum.RESOLVED.value, 0),
            "rejected": counts.get(StatusEnum.REJECTED.value, 0),
        },
        "items": items,
    }


@router.post("/{citizen_id}/id-image/")
async def identity_image(citizen_id: int, request: Request, file: UploadFile = File(...),
                         directorate_id: int | None = Query(None, ge=1), db: Session = Depends(get_db)):
    if is_bot(request):
        require_bot_owner(request, db, citizen_id)
    if not is_bot(request) and not can_submit(request, citizen_id):
        raise HTTPException(403, "لا تملك صلاحية تعديل هوية هذا المواطن")
    citizen = db.get(Citizen, citizen_id)
    if not citizen:
        raise HTTPException(404, "المواطن غير موجود")
    if directorate_id is not None:
        from app.services.authority_access import directorate_available
        if not directorate_available(db, directorate_id):
            raise HTTPException(422, "الجهة غير متاحة حاليًا لتقديم الشكاوى")
    path = await save_upload(file, db, identity=True, directorate_id=directorate_id)
    from pathlib import Path as _P
    from app.services import identity_check
    enabled = True
    if directorate_id is not None:
        from app.services.authority_settings import root_directorate, get_settings
        root = root_directorate(db, directorate_id)
        if root is not None:
            enabled = get_settings(db, root.id).identity_check_enabled
    check = (identity_check.check_image(path, citizen.first_name, citizen.last_name, citizen.national_id)
             if enabled else identity_check.IdentityResult("disabled", reasons=["التحقق من صورة الهوية معطّل لهذه الهيئة"]))
    if check.status == "rejected":
        _P(path).unlink(missing_ok=True)
        raise HTTPException(422, check.message)
    try:
        identity_check.save_result(db, citizen_id, check)
        from pathlib import Path
        citizen._identity_original_name = Path((file.filename or "identity").replace("\\", "/")).name
        citizen.identity_card_url = path
        db.commit()
    except Exception:
        from pathlib import Path
        db.rollback()
        Path(path).unlink(missing_ok=True)
        raise
    from app.models.foundations import CitizenFile
    link = db.query(CitizenFile).filter_by(citizen_id=citizen_id, purpose="identity", is_current=True).first()
    if not is_bot(request):
        # Picked up by the complaint filed next in this browser.
        request.session["identity_file"] = [citizen_id, link.file_id]
    return {"message": "تم حفظ صورة الهوية", "file_path": citizen.identity_card_url,
            "file_id": link.file_id, "file_url": f"/api/v1/files/{link.file_id}/download",
            "verification": {"status": check.status, "reasons": check.message}}
