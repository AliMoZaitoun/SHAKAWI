from datetime import datetime, timedelta, timezone

from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool
import pytest
from fastapi import HTTPException
from starlette.requests import Request

import app.main  # noqa: F401 - register all application models
from app.api.v1.endpoints.auth import LoginInput, login
from app.api.v1.endpoints.public import public_authority
from app.api.v1.endpoints import directorates as directorates_endpoint
from app.schemas.access import DirectorateInput
from app.core.security import current_employee, hash_password
from app.db.base import Base
from app.models.access import Directorate, User
from app.models.complaint import ComplaintType
from app.models.foundations import ComplaintTypeTranslation
from app.models.user import Employee
from app.services.authority_access import (
    available_subtree_ids,
    directorate_available,
    invalidate_subtree_sessions,
)
from app.services.complaint_types import bootstrap_complaint_types


def _database():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    return engine


def test_complaint_type_bootstrap_copies_non_arabic_without_duplicate_mirror():
    engine = _database()
    with Session(engine) as db:
        root = Directorate(name="Root")
        legacy = ComplaintType(
            code="roads", name="Arabic roads", description="",
            is_active=True, is_system=False,
        )
        db.add_all([root, legacy])
        db.flush()
        db.add(ComplaintTypeTranslation(
            complaint_type_id=legacy.id,
            language_code="en",
            name="Roads",
            description="",
        ))
        db.commit()

        bootstrap_complaint_types(db)
        db.commit()

        scoped = db.query(ComplaintType).filter_by(
            code=f"roads-authority-{root.id}",
        ).one()
        translations = {
            item.language_code: item
            for item in db.query(ComplaintTypeTranslation).filter_by(
                complaint_type_id=scoped.id,
            ).all()
        }
        assert set(translations) == {"ar", "en"}
        assert translations["ar"].name == "Arabic roads"
        assert translations["en"].name == "Roads"
    engine.dispose()


def test_availability_inherits_disabled_and_expired_main_authority():
    engine = _database()
    with Session(engine) as db:
        root = Directorate(name="Root")
        db.add(root)
        db.flush()
        child = Directorate(name="Child", parent_id=root.id)
        db.add(child)
        db.flush()
        leaf = Directorate(name="Leaf", parent_id=child.id)
        db.add(leaf)
        db.commit()

        assert directorate_available(db, leaf.id)
        assert available_subtree_ids(db, root.id) == {root.id, child.id, leaf.id}

        root.is_active = False
        db.commit()
        assert not directorate_available(db, root.id)
        assert not directorate_available(db, leaf.id)
        assert available_subtree_ids(db, root.id) == set()

        root.is_active = True
        root.access_expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        db.commit()
        assert not directorate_available(db, leaf.id)
    engine.dispose()


def _request(session):
    return Request({
        "type": "http", "http_version": "1.1", "method": "POST",
        "scheme": "http", "server": ("127.0.0.1", 80),
        "client": ("127.0.0.1", 12345), "root_path": "",
        "path": "/api/v1/auth/login", "raw_path": b"/api/v1/auth/login",
        "query_string": b"", "headers": [], "session": session,
    })


def test_expired_authority_blocks_login_and_clears_existing_session():
    engine = _database()
    with Session(engine) as db:
        root = Directorate(
            name="Expired authority",
            access_expires_at=datetime.now(timezone.utc) - timedelta(minutes=1),
        )
        user = User(first_name="Test", last_name="Worker", username="expiryworker", user_type="employee")
        db.add_all([root, user])
        db.flush()
        employee = Employee(
            id=1, user=user, full_name="Test Worker", username="expiryworker",
            hashed_password=hash_password("long-test-password"), directorate_id=root.id,
        )
        db.add(employee)
        db.commit()

        with pytest.raises(HTTPException) as login_error:
            login(LoginInput(username="expiryworker", password="long-test-password"), _request({}), db)
        assert login_error.value.status_code == 403

        session = {"employee_id": employee.id, "password_version": employee.password_version}
        with pytest.raises(HTTPException) as session_error:
            current_employee(_request(session), db)
        assert session_error.value.status_code == 401
        assert session == {}
    engine.dispose()


def test_public_authority_exposes_active_descendants_only():
    engine = _database()
    with Session(engine) as db:
        root = Directorate(name="Public root", access_expires_at=datetime.now(timezone.utc) + timedelta(days=1))
        db.add(root)
        db.flush()
        active = Directorate(name="Active child", parent_id=root.id)
        inactive = Directorate(name="Inactive child", parent_id=root.id, is_active=False)
        db.add_all([active, inactive])
        db.commit()

        page = public_authority(root.id, db)
        assert page["accepting_complaints"] is True
        assert {unit["id"] for unit in page["descendants"]} == {active.id}
        assert "access_expires_at" not in page["descendants"][0]

        root.is_active = False
        db.commit()
        disabled = public_authority(root.id, db)
        assert disabled["accepting_complaints"] is False
        assert disabled["descendants"] == []
    engine.dispose()


def test_disabling_root_from_admin_route_invalidates_descendant_staff(monkeypatch):
    engine = _database()
    with Session(engine) as db:
        root = Directorate(name="Root")
        db.add(root)
        db.flush()
        child = Directorate(name="Child", parent_id=root.id)
        db.add(child)
        db.flush()
        db.add_all([
            Employee(id=1, full_name="Root worker", username="rootworker", hashed_password="x", directorate_id=root.id),
            Employee(id=2, full_name="Child worker", username="childworker", hashed_password="x", directorate_id=child.id),
        ])
        db.commit()
        monkeypatch.setattr(directorates_endpoint, "begin_change", lambda *args, **kwargs: None)
        monkeypatch.setattr(directorates_endpoint, "permission_scopes", lambda *args, **kwargs: None)
        monkeypatch.setattr(directorates_endpoint, "finish_change", lambda session, *args, **kwargs: session.commit())
        payload = DirectorateInput(name="Root", is_active=False, parent_id=None)

        directorates_endpoint.edit(root.id, payload, actor=object(), db=db)

        assert not directorate_available(db, root.id)
        assert db.get(Employee, 1).password_version == 2
        assert db.get(Employee, 2).password_version == 2
    engine.dispose()


def test_invalidate_subtree_sessions_only_changes_affected_employees():
    engine = _database()
    with Session(engine) as db:
        root = Directorate(name="Root")
        other = Directorate(name="Other")
        db.add_all([root, other])
        db.flush()
        child = Directorate(name="Child", parent_id=root.id)
        db.add(child)
        db.flush()
        employees = [
            Employee(id=1, full_name="Root worker", username="rootworker", hashed_password="x", directorate_id=root.id),
            Employee(id=2, full_name="Child worker", username="childworker", hashed_password="x", directorate_id=child.id),
            Employee(id=3, full_name="Other worker", username="otherworker", hashed_password="x", directorate_id=other.id),
        ]
        db.add_all(employees)
        db.commit()

        assert invalidate_subtree_sessions(db, root.id) == 2
        db.commit()
        assert db.get(Employee, 1).password_version == 2
        assert db.get(Employee, 2).password_version == 2
        assert db.get(Employee, 3).password_version == 1
    engine.dispose()