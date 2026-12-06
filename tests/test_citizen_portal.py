from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

import app.main  # noqa: F401
from app.api.v1.endpoints.citizens import (
    PortalOpen,
    complaints_portal,
    issue_complaints_portal_link,
    open_complaints_portal,
)
from app.core.security import verify_citizen_portal_token
from app.db.base import Base
from app.models.access import Directorate
from app.models.complaint import Complaint, StatusEnum
from app.models.user import Citizen


@pytest.fixture()
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        yield session
    engine.dispose()


def request(session):
    return SimpleNamespace(session=session, client=SimpleNamespace(host="127.0.0.1"))


def test_customer_portal_link_is_stable_and_lists_only_the_owner(monkeypatch, db):
    monkeypatch.setenv("SESSION_SECRET", "test-only-secret-for-portal")
    directorate = Directorate(name="جهة اختبار")
    db.add(directorate)
    owner = Citizen(first_name="مواطن", last_name="أول", phone="0999000111", national_id="10000000001")
    other = Citizen(first_name="مواطن", last_name="ثان", phone="0999000222", national_id="10000000002")
    db.add_all([owner, other])
    db.flush()

    def add_complaint(citizen, code, status, day):
        db.add(Complaint(
            tracking_code=code,
            citizen_id=citizen.id,
            directorate_id=directorate.id,
            title=f"شكوى {code}",
            details="تفاصيل اختبار كافية",
            category="اختبار",
            status=status,
            created_at=datetime(2026, 1, day, tzinfo=timezone.utc),
        ))

    add_complaint(owner, "OWN-OLD", StatusEnum.RESOLVED, 1)
    add_complaint(owner, "OWN-NEW", StatusEnum.PENDING, 3)
    add_complaint(other, "OTHER-ONLY", StatusEnum.REJECTED, 4)
    db.commit()

    owner_request = request({"citizen_id": owner.id, "citizen_ownership": "registration-v2"})
    first = issue_complaints_portal_link(owner_request, db)["token"]
    second = issue_complaints_portal_link(owner_request, db)["token"]
    assert first == second
    assert verify_citizen_portal_token(first) == owner.complaints_portal_id
    assert verify_citizen_portal_token(first[:-1] + ("0" if first[-1] != "0" else "1")) is None

    portal_request = request({})
    assert open_complaints_portal(PortalOpen(token=first), portal_request, db) == {"ok": True}
    response = complaints_portal(portal_request, lang="ar", db=db)
    assert [item["tracking_code"] for item in response["items"]] == ["OWN-NEW", "OWN-OLD"]
    assert response["statistics"] == {
        "total": 2, "pending": 1, "in_progress": 0, "resolved": 1, "rejected": 0,
    }


def test_customer_portal_link_requires_registration_ownership(db):
    owner = Citizen(first_name="مواطن", last_name="أول", phone="0999000111", national_id="10000000001")
    db.add(owner)
    db.commit()
    with pytest.raises(HTTPException) as error:
        issue_complaints_portal_link(request({"citizen_id": owner.id}), db)
    assert error.value.status_code == 403
