import os

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.security import check_login_rate, current_employee, hash_password, verify_password
from app.core.tokens import create_access_token
from app.db.session import get_db
from app.models.access import Directorate, Role, RoleAssignment, User
from app.models.user import Employee, UserRole

router = APIRouter()


class LoginInput(BaseModel):
    username: str = Field(min_length=1, max_length=50)
    password: str = Field(min_length=1, max_length=256)


class PasswordChange(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=12, max_length=256)


def is_production():
    return os.environ.get("REPLIT_DEPLOYMENT") == "1" or os.environ.get("APP_ENV") == "production"


def demo_enabled():
    return os.environ.get("ENABLE_DEMO_ACCOUNTS") == "1" and not is_production()


def employee_data(employee):
    from app.services.access import permission_scopes, PERMISSIONS
    from app.services.translations import localized
    assigned_codes = {item.role.code for item in employee.role_assignments}
    role = next((code for code in ("system_admin", "main_authority_admin", "sub_authority_manager", "complaint_employee")
                 if code in assigned_codes), "complaint_employee")
    return {
        "id": employee.id, "username": employee.username,
        "full_name": employee.full_name, "role": role,
        "directorate_id": employee.directorate_id,
        "is_demo": employee.is_demo, "password_version": employee.password_version,
        "user_id": employee.user_id,
        "roles": [{"id": row.role.id, "code": row.role.code, "name": localized(row.role)["name"],
                   "scope_type": row.scope_type, "directorate_id": row.directorate_id}
                  for row in employee.role_assignments],
        "permissions": {
            code: {"scope_type": "global" if scopes is None else "directorate",
                   "directorate_ids": None if scopes is None else sorted(scopes)}
            for code in PERMISSIONS
            if (scopes := permission_scopes(employee, code)) is None or scopes
        },
    }


def provision_accounts(db: Session):
    """Create missing canonical accounts only; never overwrite passwords at startup."""
    if is_production():
        if os.environ.get("ENABLE_DEMO_ACCOUNTS") == "1":
            raise RuntimeError("Demo accounts must be disabled before production")
        if any(employee.is_demo or verify_password("123456", employee.hashed_password)
               for employee in db.query(Employee).all()):
            raise RuntimeError("Change all temporary demo passwords before production")

    system_admin = db.query(Employee).filter_by(username="system_admin").first()
    if system_admin is None:
        password = os.environ.get("SYSTEM_ADMIN_PASSWORD")
        if not password:
            raise RuntimeError("SYSTEM_ADMIN_PASSWORD must be configured to create the system administrator")
        if len(password) < 12:
            raise RuntimeError("SYSTEM_ADMIN_PASSWORD must have at least 12 characters")
        system_role = db.query(Role).filter_by(code="system_admin").first()
        if system_role is None:
            raise RuntimeError("The system_admin role must be initialized before provisioning accounts")
        next_id = (db.query(func.max(Employee.id)).scalar() or 0) + 1
        password_hash = hash_password(password)
        admin_user = User(first_name="System", last_name="Administrator", username="system_admin",
                          hashed_password=password_hash, user_type="employee", needs_profile_completion=False)
        system_admin = Employee(
            id=next_id, user=admin_user, username="system_admin", full_name="System administrator",
            hashed_password=password_hash, role=UserRole.EMPLOYEE, rbac_initialized=True,
        )
        db.add(system_admin)
        db.flush()
        db.add(RoleAssignment(employee=system_admin, role=system_role, scope_type="global", scope_key=0))
        db.commit()

    accounts = []
    root_authority = db.query(Directorate).filter_by(parent_id=None).order_by(Directorate.id).first()
    if root_authority is not None:
        accounts.append(("governor", "GOVERNOR_PASSWORD", "main_authority_admin",
                         root_authority.id, "Main authority administrator"))
    elif os.environ.get("GOVERNOR_PASSWORD") or demo_enabled():
        print("Skipping the main-authority account because no root authority exists yet.", flush=True)

    services_directorate_id = os.environ.get("SERVICES_DIRECTORATE_ID", "").strip()
    if services_directorate_id:
        try:
            parsed_directorate_id = int(services_directorate_id)
        except ValueError as exc:
            raise RuntimeError("SERVICES_DIRECTORATE_ID must be a numeric directorate id") from exc
        if db.get(Directorate, parsed_directorate_id) is not None:
            accounts.append(("services", "SERVICES_PASSWORD", "complaint_employee",
                             parsed_directorate_id, "Complaint employee"))
        elif os.environ.get("SERVICES_PASSWORD") or demo_enabled():
            print("Skipping the services account because its directorate does not exist yet.", flush=True)
    elif os.environ.get("SERVICES_PASSWORD") or demo_enabled():
        print("Skipping the services account: set SERVICES_DIRECTORATE_ID or create it in the admin portal.", flush=True)

    for username, secret_key, role_code, directorate_id, name in accounts:
        if db.query(Employee).filter_by(username=username).first():
            continue
        password = os.environ.get(secret_key)
        is_demo = False
        if not password and demo_enabled():
            password = "123456"
            is_demo = True
        if not password:
            continue
        if not is_demo and len(password) < 12:
            raise RuntimeError(f"{secret_key} must have at least 12 characters")
        role = db.query(Role).filter_by(code=role_code).first()
        if role is None:
            raise RuntimeError(f"The {role_code} role must be initialized before provisioning accounts")
        next_id = (db.query(func.max(Employee.id)).scalar() or 0) + 1
        password_hash = hash_password(password)
        account_user = User(first_name=name, username=username, hashed_password=password_hash,
                            user_type="employee", needs_profile_completion=False)
        employee = Employee(id=next_id, user=account_user, username=username, full_name=name,
                            hashed_password=password_hash, role=UserRole.EMPLOYEE, is_demo=is_demo,
                            directorate_id=directorate_id, rbac_initialized=True)
        db.add(employee)
        db.flush()
        db.add(RoleAssignment(employee=employee, role=role, scope_type="directorate",
                              directorate_id=directorate_id, scope_key=directorate_id))
        db.commit()


@router.get("/config")
def auth_config(db: Session = Depends(get_db)):
    return {"configured": db.query(Employee).count() > 0,
            "demo_mode": db.query(Employee).filter_by(is_demo=True).count() > 0}


@router.post("/login")
def login(data: LoginInput, request: Request, db: Session = Depends(get_db)):
    check_login_rate(request)
    employee = db.query(Employee).filter_by(username=data.username.strip()).first()
    # Run a hash even when the username is unknown, avoiding a fast existence check.
    valid = verify_password(data.password, employee.hashed_password) if employee else (
        verify_password(data.password, hash_password("non-account-placeholder"))
    )
    if not employee or not valid or not employee.user or not employee.user.is_active:
        raise HTTPException(401, "اسم المستخدم أو كلمة المرور غير صحيحة")
    from app.services.authority_access import employee_authority_available
    if not employee_authority_available(db, employee):
        raise HTTPException(403, "الهيئة التابع لها الحساب معطلة أو انتهت صلاحيتها")
    from app.services.audit import record_event
    record_event(db, "auth.login", "users", employee.user_id, actor_user_id=employee.user_id)
    db.commit()
    request.session.clear()
    request.session["employee_id"] = employee.id
    request.session["password_version"] = employee.password_version
    return {**employee_data(employee), **create_access_token(employee)}


@router.get("/me")
def me(request: Request, employee=Depends(current_employee)):
    result = employee_data(employee)
    # A browser reload has a valid HttpOnly session cookie but no in-memory
    # access token, so issue a fresh JWT only for cookie-authenticated requests.
    if request.headers.get("Authorization") is None:
        result.update(create_access_token(employee))
    return result


@router.post("/refresh")
def refresh_access_token(request: Request, employee=Depends(current_employee)):
    # Refresh is deliberately cookie-only; a bearer token cannot refresh itself.
    if request.headers.get("Authorization") is not None \
            or request.session.get("employee_id") != employee.id:
        raise HTTPException(401, "يلزم تجديد الرمز من جلسة المتصفح")
    return create_access_token(employee)


@router.post("/logout")
def logout(request: Request, db: Session = Depends(get_db)):
    from app.services.audit import record_event
    from app.services.request_context import request_context
    actor = request_context.get().get("actor_user_id")
    if actor:
        record_event(db, "auth.logout", "users", actor)
        db.commit()
    request.session.clear()
    return {"ok": True}


@router.post("/change-password")
def change_password(data: PasswordChange, request: Request,
                    employee=Depends(current_employee), db: Session = Depends(get_db)):
    check_login_rate(request)
    if not verify_password(data.current_password, employee.hashed_password):
        raise HTTPException(400, "كلمة المرور الحالية غير صحيحة")
    if data.current_password == data.new_password:
        raise HTTPException(422, "اختر كلمة مرور مختلفة")
    employee.hashed_password = hash_password(data.new_password)
    employee.is_demo = False
    employee.password_version += 1
    db.commit()
    request.session["password_version"] = employee.password_version
    return employee_data(employee)
