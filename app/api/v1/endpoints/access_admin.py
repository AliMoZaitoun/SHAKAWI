"""Administration API for a future React client; no frontend replacement."""
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.security import hash_password
from app.db.session import get_db
from app.models.access import AccessAudit, Directorate, Permission, Role, RoleAssignment, User
from app.models.user import Employee, UserRole
from app.schemas.access import (
    AssignmentInput, EmployeeInput, EmployeeUpdate, PermissionUpdate, RoleInput, RoleUpdate,
)
from app.services.access import CANONICAL_ROLES, PERMISSIONS, permission_scopes, require_permission
from app.services.access_admin import (
    assignment_data, begin_change, directorate_or_422, employee_data, employee_directorate_data,
    finish_change, permission_rows, role_data,
)

router = APIRouter()
manage = require_permission("rbac.manage", global_only=True)
manage_employees = require_permission("employees.manage")
LEGACY_ROLE_CODES = {
    "governor", "services", "branch_manager", "technical_assistant",
    "complaint_receiver", "legacy_department_staff",
}


def require_employee_directorate(actor, directorate_id):
    """Scoped employee managers can act only inside their assigned tree."""
    scopes = permission_scopes(actor, "employees.manage")
    if scopes is not None and (directorate_id is None or directorate_id not in scopes):
        raise HTTPException(403, "لا تملك صلاحية إدارة الموظفين في هذه المديرية")


def employee_in_scope(db, actor, identifier):
    employee = db.get(Employee, identifier)
    if employee is None:
        raise HTTPException(404, "الموظف غير موجود")
    scopes = permission_scopes(actor, "employees.manage")
    if scopes is not None and employee.directorate_id not in scopes:
        # Do not reveal whether an employee exists outside the caller's tree.
        raise HTTPException(404, "الموظف غير موجود")
    return employee


def assignable_role_codes(actor, db):
    scopes = permission_scopes(actor, "employees.manage")
    if scopes is None:
        allowed = {"main_authority_admin", "sub_authority_manager", "complaint_employee"}
    elif permission_scopes(actor, "directorates.manage"):
        allowed = {"sub_authority_manager", "complaint_employee"}
    else:
        allowed = {"complaint_employee"}
    allowed.update(row.code for row in db.query(Role).filter(Role.is_system.is_(False)))
    return allowed


def single_role_or_422(db, actor, role_id, directorate_id):
    role = db.get(Role, role_id)
    if role is None or (role.is_system and role.code not in CANONICAL_ROLES):
        raise HTTPException(422, "Role is not available for employee assignment")
    if role.code == "system_admin" or role.code not in assignable_role_codes(actor, db):
        raise HTTPException(403, "This account cannot assign that role")
    if directorate_id is None:
        raise HTTPException(422, "A directorate is required for staff roles")
    directorate = directorate_or_422(db, directorate_id)
    if role.code == "main_authority_admin" and directorate.parent_id is not None:
        raise HTTPException(422, "A main-authority manager must be assigned to a root authority")
    if role.code == "sub_authority_manager" and directorate.parent_id is None:
        raise HTTPException(422, "A sub-authority manager must be assigned to a child directorate")
    return role

def set_single_role(db, employee, role, directorate_id):
    for assignment in list(employee.role_assignments):
        db.delete(assignment)
    db.flush()
    db.add(RoleAssignment(employee=employee, role=role, scope_type="directorate",
                          directorate_id=directorate_id, scope_key=directorate_id))


def find(db, model, identifier):
    row = db.get(model, identifier)
    if row is None:
        raise HTTPException(404, "السجل غير موجود")
    return row


@router.get("/permissions")
def permissions(actor=Depends(manage), db: Session = Depends(get_db)):
    from app.services.translations import localized
    return [{"code": row.code, **localized(row)}
            for row in db.query(Permission).order_by(Permission.code)]


@router.patch("/permissions/{code}")
def edit_permission(code: str, data: PermissionUpdate, actor=Depends(manage), db: Session = Depends(get_db)):
    begin_change(db, actor)
    row = find(db, Permission, code)
    row.name, row.description = data.name, data.description
    finish_change(db, actor, "permission.update", "permission", code)
    return {"code": row.code, "name": row.name, "description": row.description}


@router.get("/roles")
def roles(actor=Depends(manage), db: Session = Depends(get_db)):
    return [
        {**role_data(row), "assigned_count": db.query(RoleAssignment.id).filter_by(role_id=row.id).count()}
        for row in db.query(Role).order_by(Role.id)
    ]


@router.post("/roles", status_code=201)
def create_role(data: RoleInput, actor=Depends(manage), db: Session = Depends(get_db)):
    begin_change(db, actor)
    if data.code in set(CANONICAL_ROLES) | LEGACY_ROLE_CODES or db.query(Role).filter_by(code=data.code).first():
        raise HTTPException(409, "Role code is reserved or already exists")
    permissions = permission_rows(db, data.permissions)
    row = Role(code=data.code, name=data.name, description=data.description,
               is_system=False, permissions=permissions)
    db.add(row)
    db.flush()
    finish_change(db, actor, "role.create", "role", row.id, {"permissions": sorted(data.permissions)})
    return role_data(row)


@router.put("/roles/{role_id}")
def edit_role(role_id: int, data: RoleUpdate, actor=Depends(manage), db: Session = Depends(get_db)):
    begin_change(db, actor)
    row = find(db, Role, role_id)
    if row.is_system or row.code in CANONICAL_ROLES:
        raise HTTPException(409, "The four main system roles cannot be edited")
    if db.query(RoleAssignment.id).filter_by(role_id=row.id).first():
        raise HTTPException(409, "لا يمكن تعديل دور مسند إلى موظفين")
    row.name = data.name
    row.description = data.description
    row.permissions = permission_rows(db, data.permissions)
    finish_change(db, actor, "role.update", "role", row.id, {"permissions": sorted(data.permissions)})
    return role_data(row)


@router.delete("/roles/{role_id}")
def delete_role(role_id: int, actor=Depends(manage), db: Session = Depends(get_db)):
    begin_change(db, actor)
    row = find(db, Role, role_id)
    if row.is_system or db.query(RoleAssignment).filter_by(role_id=role_id).first():
        raise HTTPException(409, "لا يمكن حذف دور نظامي أو دور مسند لموظف")
    db.delete(row)
    finish_change(db, actor, "role.delete", "role", role_id)
    return {"ok": True}


@router.get("/employees/roles")
def assignable_roles(actor=Depends(manage_employees), db: Session = Depends(get_db)):
    allowed = assignable_role_codes(actor, db)
    return [{"id": row.id, "code": row.code, "name": row.name}
            for row in db.query(Role).filter(Role.code.in_(allowed)).order_by(Role.id)]


@router.get("/employees")
def employees(page: int = Query(1, ge=1), page_size: int = Query(25, ge=1, le=100),
              q: str | None = Query(None, max_length=100),
              directorate_id: int | None = Query(None, ge=1),
              role_id: int | None = Query(None, ge=1),
              is_active: bool | None = None,
              actor=Depends(manage_employees), db: Session = Depends(get_db)):
    query = db.query(Employee).order_by(Employee.id)
    if q:
        query = query.filter(Employee.full_name.ilike(f"%{q.strip()}%") | Employee.username.ilike(f"%{q.strip()}%"))
    if directorate_id is not None:
        query = query.filter(Employee.directorate_id == directorate_id)
    if role_id is not None:
        query = query.filter(Employee.role_assignments.any(RoleAssignment.role_id == role_id))
    if is_active is not None:
        query = query.join(User, Employee.user_id == User.id).filter(User.is_active.is_(is_active))
    scopes = permission_scopes(actor, "employees.manage")
    if scopes is not None:
        if not scopes:
            return {"total": 0, "page": page, "items": []}
        query = query.filter(Employee.directorate_id.in_(scopes))
    return {"total": query.count(), "page": page,
            "items": [employee_data(row) for row in query.offset((page - 1) * page_size).limit(page_size)]}


@router.get("/employees/directorates")
def employee_directorates(
    active_only: bool = Query(default=False),
    actor=Depends(manage_employees),
    db: Session = Depends(get_db),
):
    """Return directorates within the caller's employee-management scope."""
    query = db.query(Directorate)
    if active_only:
        query = query.filter(Directorate.is_active.is_(True))
    scopes = permission_scopes(actor, "employees.manage")
    if scopes is not None:
        if not scopes:
            return []
        query = query.filter(Directorate.id.in_(scopes))
    return [
        employee_directorate_data(row)
        for row in query.order_by(Directorate.id)
    ]


@router.post("/employees", status_code=201)
def create_employee(data: EmployeeInput, actor=Depends(manage_employees), db: Session = Depends(get_db)):
    begin_change(db, actor, "employees.manage", global_only=False)
    require_employee_directorate(actor, data.directorate_id)
    directorate = directorate_or_422(db, data.directorate_id)
    if directorate is not None and not directorate.allow_employee_creation \
            and permission_scopes(actor, "employees.manage") is not None:
        raise HTTPException(403, "إضافة الموظفين متوقفة لهذه الهيئة")
    if data.role_id is None:
        default_role = db.query(Role).filter_by(code="complaint_employee").first()
        role = single_role_or_422(db, actor, default_role.id, data.directorate_id)
    else:
        role = single_role_or_422(db, actor, data.role_id, data.directorate_id)
    if data.username == "system_admin":
        raise HTTPException(409, "اسم المستخدم system_admin محجوز لحساب إدارة النظام")
    if (db.query(User).filter((User.username == data.username) | (User.phone == data.phone)
                             | ((User.email == data.email) if data.email else False)).first()):
        raise HTTPException(409, "اسم المستخدم أو وسيلة الاتصال مستخدمة؛ لا يتم دمج السجلات تلقائيًا")
    user = User(first_name=data.first_name, last_name=data.last_name, phone=data.phone,
                email=data.email, username=data.username, hashed_password=hash_password(data.password),
                user_type="employee", needs_profile_completion=False)
    row = Employee(id=(db.query(func.max(Employee.id)).scalar() or 0) + 1,
                   user=user, full_name=f"{data.first_name} {data.last_name}", username=data.username,
                   hashed_password=user.hashed_password, role=UserRole.EMPLOYEE,
                   directorate_id=data.directorate_id, rbac_initialized=True)
    db.add(row)
    db.flush()
    if role is not None:
        set_single_role(db, row, role, data.directorate_id)
    finish_change(db, actor, "employee.create", "employee", row.id)
    return employee_data(row)


@router.put("/employees/{employee_id}")
def edit_employee(employee_id: int, data: EmployeeUpdate,
                  actor=Depends(manage_employees), db: Session = Depends(get_db)):
    begin_change(db, actor, "employees.manage", global_only=False)
    row = employee_in_scope(db, actor, employee_id)
    require_employee_directorate(actor, row.directorate_id)
    require_employee_directorate(actor, data.directorate_id)
    directorate_or_422(db, data.directorate_id)
    for field in ("first_name", "last_name", "phone", "email", "is_active"):
        setattr(row.user, field, getattr(data, field))
    row.user.needs_profile_completion = False
    row.directorate_id = data.directorate_id
    if data.role_id is not None:
        role = single_role_or_422(db, actor, data.role_id, data.directorate_id)
        current = {a.role_id for a in row.role_assignments}
        if len(row.role_assignments) > 1 and not data.confirm_legacy_role_change:
            raise HTTPException(409, "الحساب يملك عدة أدوار قديمة؛ يلزم تأكيد صريح قبل تحويله إلى دور واحد")
        if current != {role.id} or len(row.role_assignments) != 1:
            set_single_role(db, row, role, data.directorate_id)
    # Disable/reactivate never resurrects a previously issued session.
    row.password_version += 1
    finish_change(db, actor, "employee.update", "employee", employee_id,
                  {"fields": ["profile", "directorate_id", "is_active"]})
    return employee_data(row)


@router.post("/employees/{employee_id}/roles", status_code=201)
def assign_role(employee_id: int, data: AssignmentInput,
                actor=Depends(manage), db: Session = Depends(get_db)):
    begin_change(db, actor)
    employee = find(db, Employee, employee_id)
    role = find(db, Role, data.role_id)
    if role.code not in CANONICAL_ROLES and role.is_system:
        raise HTTPException(422, "Role is not available for employee assignment")
    if role.code == "system_admin":
        if data.scope_type != "global" or data.directorate_id is not None:
            raise HTTPException(422, "The system administrator role requires global scope")
    else:
        if data.scope_type != "directorate" or data.directorate_id is None:
            raise HTTPException(422, "Authority roles require a directorate scope")
        directorate = directorate_or_422(db, data.directorate_id)
        if role.code == "main_authority_admin" and directorate.parent_id is not None:
            raise HTTPException(422, "A main-authority manager must be assigned to a root authority")
        if role.code == "sub_authority_manager" and directorate.parent_id is None:
            raise HTTPException(422, "A sub-authority manager must be assigned to a child directorate")
    scope_key = data.directorate_id or 0
    if db.query(RoleAssignment).filter_by(employee_id=employee_id, role_id=role.id, scope_key=scope_key).first():
        raise HTTPException(409, "Role is already assigned at this scope")
    row = RoleAssignment(employee=employee, role=role, scope_type=data.scope_type,
                         directorate_id=data.directorate_id, scope_key=scope_key)
    db.add(row)
    db.flush()
    finish_change(db, actor, "role.assign", "assignment", row.id,
                  {"employee_id": employee_id, "role_id": role.id, "scope_key": scope_key})
    return assignment_data(row)


@router.delete("/employees/{employee_id}/roles/{assignment_id}")
def revoke_role(employee_id: int, assignment_id: int,
                actor=Depends(manage), db: Session = Depends(get_db)):
    begin_change(db, actor)
    row = find(db, RoleAssignment, assignment_id)
    if row.employee_id != employee_id:
        raise HTTPException(404, "التكليف غير موجود لهذا الموظف")
    db.delete(row)
    finish_change(db, actor, "role.revoke", "assignment", assignment_id, {"employee_id": employee_id})
    return {"ok": True}


@router.get("/audit")
def audit(page: int = Query(1, ge=1), page_size: int = Query(25, ge=1, le=100),
          actor=Depends(manage), db: Session = Depends(get_db)):
    query = db.query(AccessAudit).order_by(AccessAudit.id.desc())
    return {"total": query.count(), "page": page, "items": [
        {"id": row.id, "actor_id": row.actor_id, "action": row.action,
         "target_type": row.target_type, "target_id": row.target_id,
         "details": row.details, "created_at": row.created_at}
        for row in query.offset((page - 1) * page_size).limit(page_size)]}
