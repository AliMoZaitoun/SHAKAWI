"""Regression tests for the four fixed authority-scoped roles."""
import os
os.environ.setdefault("SESSION_SECRET", "test-only-session-secret-not-for-deployment-000000000000")

import app.main  # noqa: F401; registers all models without starting the app
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.db.base import Base
from app.models.access import Directorate, Role, RoleAssignment, User
from app.models.user import Employee, UserRole
from app.services.access import CANONICAL_ROLES, COMPLAINT_PERMISSIONS, ROLE_PERMISSION_SETS
from app.services.access import bootstrap_access, permission_scopes
from app.api.v1.endpoints.access_admin import assignable_role_codes, single_role_or_422
from fastapi import HTTPException
import pytest


def test_legacy_roles_collapse_to_four_scoped_roles_and_bootstrap_is_repeatable():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    try:
        with Session(engine) as db:
            root = Directorate(id=1, name="root")
            child = Directorate(id=2, name="child", parent=root)
            outside = Directorate(id=3, name="outside")
            db.add_all([root, child, outside])
            db.flush()

            def employee(identifier, username, directorate_id):
                user = User(user_type="employee", username=username, hashed_password="test-hash")
                row = Employee(id=identifier, username=username, full_name=username,
                               hashed_password="test-hash", role=UserRole.EMPLOYEE,
                               directorate_id=directorate_id, user=user)
                db.add(row)
                return row

            admin = employee(1, "system_admin", 1)
            main = employee(2, "governor", 1)
            sub = employee(3, "branch_staff", 2)
            old_admin = Role(code="old_admin", name="old admin")
            old_main = Role(code="governor", name="old governor")
            old_sub = Role(code="branch_manager", name="old branch manager")
            db.add_all([old_admin, old_main, old_sub])
            db.flush()
            db.add_all([
                RoleAssignment(employee=admin, role=old_admin, scope_type="global", scope_key=0),
                RoleAssignment(employee=main, role=old_main, scope_type="global", scope_key=0),
                RoleAssignment(employee=sub, role=old_sub, scope_type="directorate",
                               directorate_id=2, scope_key=2),
            ])
            db.commit()

            bootstrap_access(db)
            assert {role.code for role in db.query(Role).all()} == set(CANONICAL_ROLES)
            assert db.query(RoleAssignment).count() == 3
            assert permission_scopes(admin, "rbac.manage") is None
            assert permission_scopes(main, "directorates.manage") == {1, 2}
            assert permission_scopes(sub, "employees.manage") == {2}
            assert permission_scopes(sub, "directorates.manage") == set()
            assert assignable_role_codes(main) == {"sub_authority_manager", "complaint_employee"}
            assert assignable_role_codes(sub) == {"complaint_employee"}

            from app.api.v1.endpoints.directorates import delete as delete_directorate
            from app.api.v1.endpoints.complaint_types import list_policies, update_policy
            from app.schemas.complaint_type import DirectoratePolicyUpdate
            policies = list_policies(actor=main, db=db)
            assert {item["directorate_id"] for item in policies} == {1, 2}
            data = DirectoratePolicyUpdate(allow_type_creation=False, allow_employee_creation=False)
            update_policy(2, data, actor=main, db=db)
            assert db.get(Directorate, 2).allow_employee_creation is False
            with pytest.raises(HTTPException) as policy_error:
                update_policy(3, data, actor=main, db=db)
            assert policy_error.value.status_code == 404
            with pytest.raises(HTTPException) as outside_error:
                delete_directorate(3, actor=main, db=db)
            assert outside_error.value.status_code == 404
            with pytest.raises(HTTPException) as root_error:
                delete_directorate(1, actor=main, db=db)
            assert root_error.value.status_code == 403

            roles = {role.code: role for role in db.query(Role).all()}
            assert set(roles["system_admin"].permissions[i].code for i in range(len(roles["system_admin"].permissions))) == set(ROLE_PERMISSION_SETS["system_admin"])
            assert {item.code for item in roles["main_authority_admin"].permissions} == ROLE_PERMISSION_SETS["main_authority_admin"]
            assert ROLE_PERMISSION_SETS["sub_authority_manager"] == COMPLAINT_PERMISSIONS | {"reports.view", "employees.manage"}
            assert ROLE_PERMISSION_SETS["complaint_employee"] == COMPLAINT_PERMISSIONS

            sub_role = roles["sub_authority_manager"]
            assert single_role_or_422(db, main, sub_role.id, 2).code == "sub_authority_manager"
            with pytest.raises(HTTPException):
                single_role_or_422(db, sub, sub_role.id, 2)
            bootstrap_access(db)
            assert db.query(Role).count() == 4
            assert db.query(RoleAssignment).count() == 3
    finally:
        engine.dispose()
