from datetime import timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.models.access import Directorate, Role, RoleAssignment
from app.models.complaint import Complaint, ComplaintType
from app.models.user import Employee
from app.schemas.access import DirectorateInput
from app.services.access import permission_scopes, require_permission
from app.services.access_admin import begin_change, finish_change

router = APIRouter()
manage = require_permission("directorates.manage")


def _same_instant(left, right):
    if left is None or right is None:
        return left is right
    left = left.replace(tzinfo=timezone.utc) if left.tzinfo is None else left.astimezone(timezone.utc)
    right = right.replace(tzinfo=timezone.utc) if right.tzinfo is None else right.astimezone(timezone.utc)
    return left == right


def serialize(row, db=None):
    from app.services.translations import localized

    def hierarchy_path(directorate):
        parts = []
        visited = set()
        current = directorate
        while current is not None and current.id not in visited:
            visited.add(current.id)
            parts.append(localized(current)["name"])
            current = current.parent
        return " / ".join(reversed(parts))

    parent_name = localized(row.parent)["name"] if row.parent else None
    data = {
        "id": row.id,
        "public_id": row.public_id,
        "parent_id": row.parent_id,
        "parent_name": parent_name,
        "hierarchy_path": hierarchy_path(row),
        **localized(row),
        "is_active": row.is_active,
    }
    if db is not None:
        data["access_expires_at"] = row.access_expires_at.isoformat() if row.access_expires_at else None
        assignment = db.query(RoleAssignment).join(Role).filter(
            Role.code.in_(("main_authority_admin", "sub_authority_manager")),
            RoleAssignment.directorate_id == row.id,
            RoleAssignment.scope_type == "directorate",
        ).first()
        manager = assignment.employee if assignment else None
        data["current_manager"] = (
            {"employee_id": manager.id, "full_name": manager.full_name}
            if manager and manager.user and manager.user.is_active else None
        )
    return data

def has_dependents(db: Session, identifier: int) -> bool:
    return bool(
        db.query(Directorate).filter_by(parent_id=identifier).first()
        or db.query(ComplaintType).filter_by(directorate_id=identifier).first()
        or db.query(Complaint).filter_by(directorate_id=identifier).first()
        or db.query(Employee).filter_by(directorate_id=identifier).first()
        or db.query(RoleAssignment).filter_by(directorate_id=identifier).first()
    )

@router.get("/directorates")
def public_directory(authority_id: str | None = None, db: Session = Depends(get_db)):
    # No employee details in the citizen-facing dropdown/catalog.
    from app.services.authority_access import available_subtree_ids, directorate_available, resolve_public_directorate
    query = db.query(Directorate).order_by(Directorate.id)
    if authority_id is not None:
        row = resolve_public_directorate(db, authority_id)
        if row is None:
            raise HTTPException(404, "الهيئة غير موجودة")
        allowed = available_subtree_ids(db, row.id)
        query = query.filter(Directorate.id.in_(allowed)) if allowed else query.filter(Directorate.id == -1)
    return [serialize(row) for row in query.all() if directorate_available(db, row.id)]


@router.get("/admin/directorates")
def directory(actor=Depends(manage), db: Session = Depends(get_db)):
    query = db.query(Directorate).order_by(Directorate.id)
    scopes = permission_scopes(actor, "directorates.manage")
    if scopes is not None:
        query = query.filter(Directorate.id.in_(scopes))
    return [
        {
            **serialize(row, db),
            "can_delete": not has_dependents(db, row.id)
            and not (scopes is not None and row.parent_id is None),
        }
        for row in query
    ]

@router.post("/admin/directorates", status_code=201)
def create(data: DirectorateInput, actor=Depends(manage), db: Session = Depends(get_db)):
    begin_change(db, actor, "directorates.manage", global_only=False)
    if data.parent_id is not None and data.access_expires_at is not None:
        raise HTTPException(422, "تاريخ انتهاء الصلاحية يخص الهيئة الرئيسية فقط")
    scopes = permission_scopes(actor, "directorates.manage")
    if scopes is not None and (data.parent_id is None or data.parent_id not in scopes):
        raise HTTPException(403, "Scoped authority managers must create child directorates inside their authority")
    validate_parent(db, data.parent_id)
    row = Directorate(**data.model_dump())
    db.add(row)
    db.flush()
    finish_change(db, actor, "directorate.create", "directorate", row.id)
    return serialize(row, db)


@router.put("/admin/directorates/{identifier}")
def edit(identifier: int, data: DirectorateInput, actor=Depends(manage), db: Session = Depends(get_db)):
    begin_change(db, actor, "directorates.manage", global_only=False)
    row = db.get(Directorate, identifier)
    if not row:
        raise HTTPException(404, "المديرية غير موجودة")
    scopes = permission_scopes(actor, "directorates.manage")
    if "access_expires_at" not in data.model_fields_set:
        data.access_expires_at = row.access_expires_at
    if data.parent_id is not None and data.access_expires_at is not None:
        raise HTTPException(422, "تاريخ انتهاء الصلاحية يخص الهيئة الرئيسية فقط")
    if scopes is not None:
        if identifier not in scopes:
            raise HTTPException(404, "Directorate not found")
        if row.parent_id is None and (
            data.parent_id is not None
            or data.is_active != row.is_active
            or not _same_instant(data.access_expires_at, row.access_expires_at)
        ):
            raise HTTPException(403, "A scoped manager cannot change root authority availability")
        if row.parent_id is not None and data.parent_id is None:
            raise HTTPException(403, "A scoped manager cannot create a new root authority")
        if data.parent_id is not None and data.parent_id not in scopes:
            raise HTTPException(403, "Parent directorate is outside the managed authority")
    validate_parent(
        db,
        data.parent_id,
        directorate_id=identifier,
        current_parent_id=row.parent_id,
    )
    from app.services.authority_access import directorate_available, invalidate_subtree_sessions
    was_available = directorate_available(db, row.id)
    old_parent_id = row.parent_id
    for key, value in data.model_dump().items():
        setattr(row, key, value)
    is_available = directorate_available(db, row.id)
    if was_available != is_available or old_parent_id != row.parent_id:
        invalidate_subtree_sessions(db, row.id)
    finish_change(db, actor, "directorate.update", "directorate", identifier)
    return serialize(row, db)


@router.delete("/admin/directorates/{identifier}")
def delete(identifier: int, actor=Depends(manage), db: Session = Depends(get_db)):
    begin_change(db, actor, "directorates.manage", global_only=False)
    row = db.get(Directorate, identifier)
    if not row:
        raise HTTPException(404, "المديرية غير موجودة")
    scopes = permission_scopes(actor, "directorates.manage")
    if scopes is not None and identifier not in scopes:
        raise HTTPException(404, "Directorate not found")
    if scopes is not None and row.parent_id is None:
        raise HTTPException(403, "A scoped manager cannot delete the root authority")
    if has_dependents(db, identifier):
        raise HTTPException(
            409,
            "لا يمكن حذف مديرية لها مديريات أبناء أو أنواع شكاوى أو شكاوى أو موظفون مرتبطون؛ عطّلها بدلًا من ذلك",
        )
    db.delete(row)
    finish_change(db, actor, "directorate.delete", "directorate", identifier)
    return {"ok": True}


def validate_parent(
    db: Session,
    parent_id: int | None,
    directorate_id: int | None = None,
    current_parent_id: int | None = None,
):
    if parent_id is None:
        return
    parent = db.get(Directorate, parent_id)
    if parent is None:
        raise HTTPException(422, "المديرية الأب غير موجودة")
    if not parent.is_active and parent_id != current_parent_id:
        raise HTTPException(422, "لا يمكن ربط مديرية بمديرية أب غير مفعّلة")

    visited = set()
    current = parent
    while current is not None and current.id not in visited:
        if directorate_id is not None and current.id == directorate_id:
            raise HTTPException(422, "هذا التغيير ينشئ دورة في شجرة المديريات")
        visited.add(current.id)
        current = current.parent
