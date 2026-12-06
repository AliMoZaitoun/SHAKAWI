"""Permission catalog, conservative legacy grants, and live scope evaluation."""
from fastapi import Depends, HTTPException
from sqlalchemy.orm import object_session

from app.models.access import Directorate, Permission, Role, RoleAssignment
from app.models.user import Employee, UserRole

PERMISSIONS = {
    "complaints.view": "عرض الشكاوى",
    "complaints.update": "تحديث معالجة الشكاوى",
    "complaints.resolve": "إغلاق الشكاوى كمحلولة",
    "complaints.files.read": "تنزيل مرفقات الشكوى",
    "complaints.notes.create": "إضافة ملاحظات الشكوى",
    "notifications.retry": "إعادة محاولة الإشعارات",
    "evidence.request": "طلب استكمال الأدلة",
    "evidence.read": "قراءة مراسلات الأدلة",
    "evidence.files.read": "تنزيل ملفات الأدلة",
    "public.review": "مراجعة بلاغات النصوص العامة",
    "reports.view": "عرض إحصائيات الشكاوى",
    "rbac.manage": "إدارة الأدوار والصلاحيات وإسنادها",
    "employees.manage": "إدارة حسابات الموظفين",
    "directorates.manage": "إدارة المديريات",
    "audit.view": "عرض سجل تدقيق النظام",
    "files.identity.read": "قراءة وثائق الهوية",
    "complaints.transfer": "تحويل الشكاوى بين المديريات",
    "complaint_types.manage": "إدارة أنواع الشكاوى",
    "files.manage": "إدارة حدود الملفات والاحتفاظ",
    "branding.manage": "إدارة هوية الموقع",
    "authority.settings.manage": "إدارة إعدادات الهيئة",
}
COMPLAINT_PERMISSIONS = {
    "complaints.view", "complaints.update", "complaints.resolve",
    "complaints.files.read", "complaints.notes.create", "notifications.retry",
    "evidence.request", "evidence.read", "evidence.files.read", "complaints.transfer",
}

ROLE_NAMES = {
    "system_admin": "\u0645\u062f\u064a\u0631 \u0627\u0644\u0646\u0638\u0627\u0645",
    "main_authority_admin": "\u0645\u062f\u064a\u0631 \u0647\u064a\u0626\u0629 \u0631\u0626\u064a\u0633\u064a\u0629",
    "sub_authority_manager": "\u0645\u062f\u064a\u0631 \u0647\u064a\u0626\u0629 \u0641\u0631\u0639\u064a\u0629",
    "complaint_employee": "\u0645\u0648\u0638\u0641 \u0634\u0643\u0627\u0648\u0649",
}

ROLE_PERMISSION_SETS = {
    "system_admin": set(PERMISSIONS),
    "main_authority_admin": COMPLAINT_PERMISSIONS | {
        "reports.view", "employees.manage", "directorates.manage",
        "files.identity.read", "complaint_types.manage", "authority.settings.manage",
        "public.review",
    },
    "sub_authority_manager": COMPLAINT_PERMISSIONS | {"reports.view", "employees.manage"},
    "complaint_employee": COMPLAINT_PERMISSIONS,
}

CANONICAL_ROLES = tuple(ROLE_NAMES)


def _role_scope_directory(db, employee, assignment, root_ids):
    if assignment.scope_type == "directorate" and assignment.directorate_id:
        return db.get(Directorate, assignment.directorate_id)
    if employee.directorate_id:
        return db.get(Directorate, employee.directorate_id)
    root_id = 1 if 1 in root_ids else (min(root_ids) if root_ids else None)
    return db.get(Directorate, root_id) if root_id else None


def _role_target_code(old_role, directorate):
    code = old_role.code
    is_root = bool(directorate and directorate.parent_id is None)
    if code in {"governor", "main_authority_admin"}:
        return "main_authority_admin" if is_root else "sub_authority_manager"
    if code in {"services", "branch_manager", "sub_authority_manager"}:
        return "sub_authority_manager" if directorate and not is_root else "main_authority_admin"
    if code in {"technical_assistant", "complaint_receiver", "legacy_department_staff", "complaint_employee"}:
        return "complaint_employee"
    permissions = {permission.code for permission in old_role.permissions}
    if permissions & {"directorates.manage", "complaint_types.manage", "authority.settings.manage"}:
        return "main_authority_admin" if is_root else "sub_authority_manager"
    if permissions & {"employees.manage", "reports.view"}:
        return "main_authority_admin" if is_root else "sub_authority_manager"
    return "complaint_employee"


def _migrate_legacy_roles(db, roles):
    """Collapse known legacy role aliases while preserving user-defined roles."""
    from app.models.foundations import RoleTranslation
    legacy_codes = {
        "governor", "services", "branch_manager", "technical_assistant",
        "complaint_receiver", "legacy_department_staff",
    }
    root_ids = {row.id for row in db.query(Directorate).filter(Directorate.parent_id.is_(None)).all()}
    for old_role in list(db.query(Role).all()):
        if old_role.code in CANONICAL_ROLES or old_role.code not in legacy_codes:
            continue
        for assignment in list(old_role.assignments):
            employee = assignment.employee
            directorate = _role_scope_directory(db, employee, assignment, root_ids)
            if directorate is None:
                db.delete(assignment)
                continue
            target_code = _role_target_code(old_role, directorate)
            # Manager tiers are structural: root authorities get main managers, descendants get sub-managers.
            if target_code in {"main_authority_admin", "sub_authority_manager"}:
                target_code = "main_authority_admin" if directorate.parent_id is None else "sub_authority_manager"
            target = roles[target_code]
            duplicate = db.query(RoleAssignment).filter_by(
                employee_id=assignment.employee_id, role_id=target.id, scope_key=directorate.id,
            ).first()
            if duplicate and duplicate.id != assignment.id:
                if assignment in old_role.assignments:
                    old_role.assignments.remove(assignment)
                db.delete(assignment)
            else:
                assignment.role = target
                assignment.role_id = target.id
                assignment.scope_type = "directorate"
                assignment.directorate_id = directorate.id
                assignment.scope_key = directorate.id
        db.flush()
        db.query(RoleTranslation).filter_by(role_id=old_role.id).delete(synchronize_session=False)
        db.delete(old_role)
    db.flush()


def bootstrap_access(db):
    """Seed four fixed roles and migrate legacy assignments to safe directorate scopes."""
    for code, name in PERMISSIONS.items():
        if not db.get(Permission, code):
            db.add(Permission(code=code, name=name))
    db.flush()
    roles = {}
    for code in CANONICAL_ROLES:
        role = db.query(Role).filter_by(code=code).first()
        if role is None:
            role = Role(code=code, name=ROLE_NAMES[code], is_system=True)
            db.add(role)
            db.flush()
        role.name = ROLE_NAMES[code]
        role.is_system = True
        role.permissions = [db.get(Permission, permission) for permission in sorted(ROLE_PERMISSION_SETS[code])]
        roles[code] = role
    db.flush()
    _migrate_legacy_roles(db, roles)

    roots = db.query(Directorate).filter(Directorate.parent_id.is_(None)).order_by(Directorate.id).all()
    default_root = next((item for item in roots if item.id == 1), roots[0] if roots else None)
    for employee in db.query(Employee).all():
        if employee.username == "system_admin":
            for assignment in list(employee.role_assignments):
                if assignment.role.code != "system_admin" or assignment.scope_type != "global":
                    db.delete(assignment)
            if not any(item.role.code == "system_admin" and item.scope_type == "global"
                       for item in employee.role_assignments):
                db.add(RoleAssignment(employee=employee, role=roles["system_admin"],
                                      scope_type="global", scope_key=0))
            employee.rbac_initialized = True
            continue
        if not employee.rbac_initialized and not employee.role_assignments:
            directorate = db.get(Directorate, employee.directorate_id) if employee.directorate_id else None
            if employee.role == UserRole.GOVERNOR or employee.username in {"governor", "services"}:
                directorate = directorate or default_root
                code = "main_authority_admin" if directorate and directorate.parent_id is None else "sub_authority_manager"
            else:
                code = "complaint_employee"
            if directorate:
                db.add(RoleAssignment(employee=employee, role=roles[code], scope_type="directorate",
                                      directorate_id=directorate.id, scope_key=directorate.id))
        employee.rbac_initialized = True
    db.commit()

def permission_scopes(employee, permission):
    """None is global; directorate grants flow down the active tree only."""
    if not employee.user or not employee.user.is_active:
        return set()
    assigned_scopes = set()
    for assignment in employee.role_assignments:
        if not any(item.code == permission for item in assignment.role.permissions):
            continue
        if assignment.scope_type == "global":
            return None
        if assignment.directorate_id:
            assigned_scopes.add(assignment.directorate_id)
    if not assigned_scopes:
        return set()

    db = object_session(employee)
    if db is None:
        # Detached objects fail closed to their explicit assignments.
        return assigned_scopes

    active_ids = set()
    children_by_parent = {}
    for directorate_id, parent_id, is_active in db.query(
        Directorate.id, Directorate.parent_id, Directorate.is_active
    ).all():
        if not is_active:
            continue
        active_ids.add(directorate_id)
        if parent_id is not None:
            children_by_parent.setdefault(parent_id, []).append(directorate_id)

    scopes = set()
    pending = [identifier for identifier in assigned_scopes if identifier in active_ids]
    while pending:
        directorate_id = pending.pop()
        if directorate_id in scopes:
            continue
        scopes.add(directorate_id)
        pending.extend(children_by_parent.get(directorate_id, ()))
    return scopes


def check_permission(employee, permission, directorate_id=None, *, global_only=False):
    scopes = permission_scopes(employee, permission)
    allowed = scopes is None or (
        not global_only and bool(scopes)
        and (directorate_id is None or directorate_id in scopes)
    )
    if not allowed:
        raise HTTPException(403, "لا تملك الصلاحية المطلوبة ضمن هذا النطاق")


def has_permission(employee, permission, directorate_id):
    scopes = permission_scopes(employee, permission)
    return scopes is None or directorate_id in scopes


def scope_query(query, model, employee, permission):
    check_permission(employee, permission)
    scopes = permission_scopes(employee, permission)
    return query if scopes is None else query.filter(model.directorate_id.in_(scopes))


def require_permission(permission, *, global_only=False):
    # Local import avoids a security/authorization dependency cycle.
    from app.core.security import current_employee

    def dependency(employee=Depends(current_employee)):
        check_permission(employee, permission, global_only=global_only)
        return employee
    return dependency


def assert_admin_survives(db):
    """Changes are flushed before this check and rolled back on failure."""
    db.flush()
    for employee in db.query(Employee).all():
        # Flush/expire prevents a just-deleted grant surviving in a relationship.
        db.expire(employee, ["role_assignments"])
        if permission_scopes(employee, "rbac.manage") is None:
            return
    raise HTTPException(409, "لا يمكن إلغاء أو تعطيل آخر حساب فعال لإدارة الصلاحيات")
