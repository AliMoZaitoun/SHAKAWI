from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import and_, or_
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.models.access import Directorate
from app.models.complaint import Complaint, ComplaintType
from app.schemas.complaint_type import ComplaintTypeCreate, ComplaintTypeUpdate, DirectoratePolicyUpdate
from app.services.access import permission_scopes, require_permission
from app.services.access_admin import begin_change, finish_change
from app.services.complaint_types import complaint_type_data

router = APIRouter()
# Authority admins hold this permission with a directorate scope; system admins hold it globally.
manage = require_permission("complaint_types.manage")
manage_directorates = require_permission("directorates.manage")


def _scope_or_403(actor, directorate_id):
    """None scope = global admin. Otherwise the type must belong to a scoped authority."""
    scopes = permission_scopes(actor, "complaint_types.manage")
    if scopes is None:
        return None
    if directorate_id is None or directorate_id not in scopes:
        raise HTTPException(403, "لا تملك صلاحية إدارة أنواع هذه الهيئة")
    return scopes


@router.get("/complaint-types")
def public_types(lang: str | None = Query(default=None, max_length=35),
                 db: Session = Depends(get_db), directorate_id: int | None = None):
    query = db.query(ComplaintType).filter_by(is_active=True)
    from app.services.authority_access import directorate_available
    if directorate_id is not None:
        selected = db.get(Directorate, directorate_id)
        if selected is None:
            raise HTTPException(422, "Authority not found")
        if not directorate_available(db, directorate_id):
            raise HTTPException(422, "الجهة غير متاحة حاليًا لتقديم الشكاوى")
        ancestors = []
        current = selected
        visited = set()
        while current is not None and current.id not in visited:
            visited.add(current.id)
            ancestors.append(current.id)
            current = current.parent
        query = query.filter(or_(
            ComplaintType.directorate_id == selected.id,
            and_(
                ComplaintType.inherit_to_children.is_(True),
                ComplaintType.directorate_id.in_(ancestors[1:]),
            ) if len(ancestors) > 1 else False,
        ))
    else:
        query = query.filter(ComplaintType.directorate_id.is_not(None))
    return [
        complaint_type_data(row, lang)
        for row in query.order_by(ComplaintType.id).all()
        if row.directorate_id is not None and directorate_available(db, row.directorate_id)
    ]

def _serialize_admin_types(db: Session, rows: list[ComplaintType], lang: str | None):
    type_ids = [r.id for r in rows]
    used_ids: set[int] = set()
    if type_ids:
        used_ids = {
            tid
            for (tid,) in db.query(Complaint.complaint_type_id)
            .filter(Complaint.complaint_type_id.in_(type_ids))
            .distinct()
            .all()
        }
    items = []
    for row in rows:
        data = complaint_type_data(row, lang)
        has_complaints = row.id in used_ids
        data["has_complaints"] = has_complaints
        data["can_delete"] = (not row.is_system) and (not has_complaints)
        items.append(data)
    return items

@router.get("/admin/complaint-types")
def admin_types(
    lang: str | None = Query(default=None, max_length=35),
    actor=Depends(manage),
    db: Session = Depends(get_db),
    directorate_id: int | None = None,
    is_active: bool | None = Query(default=None),
    search: str | None = Query(default=None, max_length=150),
    paginate: bool = Query(default=False),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
):
    scopes = permission_scopes(actor, "complaint_types.manage")
    query = db.query(ComplaintType).filter(ComplaintType.directorate_id.is_not(None))
    if scopes is not None:
        query = query.filter(ComplaintType.directorate_id.in_(scopes))
    if directorate_id is not None:
        if db.get(Directorate, directorate_id) is None:
            raise HTTPException(422, "Authority not found")
        if scopes is not None and directorate_id not in scopes:
            raise HTTPException(403, "Authority is outside your scope")
        query = query.filter(ComplaintType.directorate_id == directorate_id)
    if is_active is not None:
        query = query.filter(ComplaintType.is_active.is_(is_active))
    if search and search.strip():
        query = query.filter(ComplaintType.name.ilike(f"%{search.strip()}%"))

    ordered = query.order_by(ComplaintType.id)
    if not paginate:
        return _serialize_admin_types(db, ordered.all(), lang)

    total = query.count()
    rows = ordered.offset((page - 1) * page_size).limit(page_size).all()
    return {
        "items": _serialize_admin_types(db, rows, lang),
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.post("/admin/complaint-types", status_code=201)
def create_type(data: ComplaintTypeCreate, actor=Depends(manage), db: Session = Depends(get_db)):
    begin_change(db, actor, "complaint_types.manage", global_only=False)
    directorate = db.get(Directorate, data.directorate_id)
    if not directorate:
        raise HTTPException(422, "Authority not found")
    _scope_or_403(actor, directorate.id)
    row = ComplaintType(
        code=f"custom-{uuid4().hex}",
        name=data.name,
        description=data.description,
        sla_duration_minutes=data.sla_duration_minutes,
        directorate_id=directorate.id,
        inherit_to_children=data.inherit_to_children,
        is_active=True,
    )
    db.add(row)
    db.flush()
    finish_change(db, actor, "complaint_type.create", "complaint_type", row.id)
    return complaint_type_data(row)


@router.put("/admin/complaint-types/{identifier}")
def update_type(
    identifier: int,
    data: ComplaintTypeUpdate,
    actor=Depends(manage),
    db: Session = Depends(get_db),
):
    begin_change(db, actor, "complaint_types.manage", global_only=False)
    row = db.get(ComplaintType, identifier)
    if not row:
        raise HTTPException(404, "نوع الشكوى غير موجود")
    _scope_or_403(actor, row.directorate_id)
    if row.is_system:
        if data.sla_duration_minutes is not None:
            raise HTTPException(422, "System fallback types do not use an SLA")
        if not data.is_active:
            raise HTTPException(409, "The system fallback type cannot be disabled")
    elif data.is_active and data.sla_duration_minutes is None:
        raise HTTPException(422, "النوع الفعال يحتاج مدة تقديرية")
    if data.directorate_id is not None and data.directorate_id != row.directorate_id:
        if row.is_system:
            raise HTTPException(409, "لا يمكن نقل نوع نظامي إلى هيئة أخرى")
        directorate = db.get(Directorate, data.directorate_id)
        if directorate is None:
            raise HTTPException(422, "Authority not found")
        _scope_or_403(actor, directorate.id)
        has_complaints = (
        db.query(Complaint.id).filter(Complaint.complaint_type_id == row.id).first() is not None
    )
    if has_complaints:
        if data.name.strip() != row.name.strip():
            raise HTTPException(409, "لا يمكن تعديل اسم نوع مرتبط بشكاوى")
        if data.directorate_id is not None and data.directorate_id != row.directorate_id:
            raise HTTPException(409, "لا يمكن تغيير الهيئة أو المديرية لنوع مرتبط بشكاوى")
        row.directorate_id = directorate.id
    row.name = data.name
    row.description = data.description
    row.sla_duration_minutes = data.sla_duration_minutes
    row.is_active = data.is_active
    if data.inherit_to_children is not None:
        row.inherit_to_children = data.inherit_to_children
    finish_change(db, actor, "complaint_type.update", "complaint_type", row.id)
    return complaint_type_data(row)


@router.delete("/admin/complaint-types/{identifier}", status_code=204)
def delete_type(identifier: int, actor=Depends(manage), db: Session = Depends(get_db)):
    begin_change(db, actor, "complaint_types.manage", global_only=False)
    row = db.get(ComplaintType, identifier)
    if not row:
        raise HTTPException(404, "نوع الشكوى غير موجود")
    _scope_or_403(actor, row.directorate_id)
    if row.is_system:
        raise HTTPException(409, "لا يمكن حذف نوع نظامي")
    if db.query(Complaint.id).filter(Complaint.complaint_type_id == row.id).first():
        raise HTTPException(409, "لا يمكن حذف نوع مرتبط بشكاوى؛ عطّله بدلًا من ذلك")
    db.delete(row)
    finish_change(db, actor, "complaint_type.delete", "complaint_type", identifier)


@router.get("/admin/directorate-policies")
def list_policies(actor=Depends(manage_directorates), db: Session = Depends(get_db)):
    query = db.query(Directorate).order_by(Directorate.id)
    scopes = permission_scopes(actor, "directorates.manage")
    if scopes is not None:
        query = query.filter(Directorate.id.in_(scopes))
    return [{"directorate_id": d.id, "name": d.name,
             "allow_type_creation": d.allow_type_creation,
             "allow_employee_creation": d.allow_employee_creation}
            for d in query.all()]


@router.put("/admin/directorate-policies/{directorate_id}")
def update_policy(directorate_id: int, data: DirectoratePolicyUpdate,
                  actor=Depends(manage_directorates), db: Session = Depends(get_db)):
    begin_change(db, actor, "directorates.manage", global_only=False)
    directorate = db.get(Directorate, directorate_id)
    if not directorate:
        raise HTTPException(404, "الهيئة غير موجودة")
    scopes = permission_scopes(actor, "directorates.manage")
    if scopes is not None and directorate_id not in scopes:
        raise HTTPException(404, "Directorate not found")
    directorate.allow_type_creation = data.allow_type_creation
    directorate.allow_employee_creation = data.allow_employee_creation
    finish_change(db, actor, "directorate.policy", "directorate", directorate_id,
                  data.model_dump())
    return {"directorate_id": directorate_id, **data.model_dump()}