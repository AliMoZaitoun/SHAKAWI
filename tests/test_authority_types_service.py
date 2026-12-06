"""Authority-level complaint types: scope, creation policy, deletion rules (no HTTP sockets)."""
import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

import app.main  # noqa: F401  (registers all models)
from app.api.v1.endpoints import complaint_types as ep
from app.db.base import Base
from app.models.access import Directorate
from app.models.complaint import Complaint, ComplaintType
from app.models.user import Citizen
from app.schemas.complaint_type import ComplaintTypeCreate, ComplaintTypeUpdate


@pytest.fixture()
def env(monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    state = {"scopes": None}
    monkeypatch.setattr(ep, "begin_change", lambda *a, **k: None)
    monkeypatch.setattr(ep, "finish_change", lambda db, *a, **k: db.commit())
    monkeypatch.setattr(ep, "permission_scopes", lambda actor, perm: state["scopes"])
    with Session(engine) as db:
        a = Directorate(name="A")
        b = Directorate(name="B", allow_type_creation=False)
        db.add_all([a, b])
        db.commit()
        yield db, state, a, b


def make(db, d, name="نوع"):
    row = ep.create_type(ComplaintTypeCreate(name=name, sla_duration_days=3, directorate_id=d.id), object(), db)
    return row


def test_days_are_converted_to_minutes(env):
    db, state, a, b = env
    assert make(db, a)["sla_duration_minutes"] == 3 * 1440
    assert ComplaintTypeUpdate(name="نوع", sla_duration_days=2).sla_duration_minutes == 2880


def test_authority_admin_limited_to_own_authority(env):
    db, state, a, b = env
    state["scopes"] = {a.id}
    assert make(db, a)["directorate_id"] == a.id
    with pytest.raises(HTTPException) as err:
        make(db, b)
    assert err.value.status_code == 403
    listed = ep.admin_types(None, object(), db)
    assert listed and all(item["directorate_id"] == a.id for item in listed)
    selected = ep.admin_types(None, object(), db, a.id)
    assert selected == listed
    assert all(item["directorate_id"] == a.id for item in ep.public_types(None, db, a.id))


def test_type_creation_uses_user_scope_not_authority_policy(env):
    db, state, a, b = env
    state["scopes"] = {b.id}
    assert make(db, b)["directorate_id"] == b.id  # B's legacy flag does not override user permission.
    with pytest.raises(HTTPException) as err:
        make(db, a)
    assert err.value.status_code == 403
    state["scopes"] = None
    assert make(db, a)["directorate_id"] == a.id


def test_types_can_be_local_or_inherited_by_nested_directorates(env):
    from app.schemas.complaint import ComplaintCreate
    from app.services.complaint_service import ComplaintService

    db, state, parent, _ = env
    child = Directorate(name="فرع", parent_id=parent.id)
    db.add(child)
    db.flush()
    grandchild = Directorate(name="قسم", parent_id=child.id)
    db.add(grandchild)
    db.commit()
    parent_local = make(db, parent, "محلي للأم")
    parent_inherited = make(db, parent, "موروث")
    inherited_row = db.get(ComplaintType, parent_inherited["id"])
    inherited_row.inherit_to_children = True
    child_local = make(db, child, "محلي للفرع")
    db.commit()

    child_types = {item["id"] for item in ep.public_types(None, db, child.id)}
    assert parent_inherited["id"] in child_types
    assert child_local["id"] in child_types
    assert parent_local["id"] not in child_types

    grandchild_types = {item["id"] for item in ep.public_types(None, db, grandchild.id)}
    assert parent_inherited["id"] in grandchild_types
    assert child_local["id"] not in grandchild_types

    citizen = Citizen(first_name="a", last_name="b", phone="0999000111", national_id="12345678901")
    db.add(citizen)
    db.commit()
    complaint = ComplaintService.create_complaint(db, ComplaintCreate(
        citizen_id=citizen.id, directorate_id=grandchild.id,
        title="شكوى اختبار", details="تفاصيل كافية لاختبار النوع الموروث",
        complaint_type_id=parent_inherited["id"],
    ))
    assert complaint.complaint_type_id == parent_inherited["id"]


def test_directorate_cannot_be_deleted_while_a_type_is_attached(env, monkeypatch):
    from app.api.v1.endpoints import directorates as directorate_endpoint

    db, _, directorate, _ = env
    make(db, directorate, "نوع مرتبط")
    monkeypatch.setattr(directorate_endpoint, "begin_change", lambda *a, **k: None)
    monkeypatch.setattr(directorate_endpoint, "finish_change", lambda *a, **k: db.commit())
    monkeypatch.setattr(directorate_endpoint, "permission_scopes", lambda *a, **k: None)
    with pytest.raises(HTTPException) as error:
        directorate_endpoint.delete(directorate.id, object(), db)
    assert error.value.status_code == 409
    assert db.get(Directorate, directorate.id) is not None


def test_delete_only_when_unlinked(env):
    db, state, a, b = env
    state["scopes"] = {a.id}
    free = make(db, a, "حر")
    linked = make(db, a, "مرتبط")
    citizen = Citizen(first_name="a", last_name="b", phone="0999000111", national_id="12345678901")
    db.add(citizen)
    db.flush()
    db.add(Complaint(tracking_code="D1", citizen_id=citizen.id, directorate_id=a.id, title="شكوى اختبار",
                     details="تفاصيل الشكوى هنا", category="مرتبط", complaint_type_id=linked["id"]))
    db.commit()
    with pytest.raises(HTTPException) as err:
        ep.delete_type(linked["id"], object(), db)
    assert err.value.status_code == 409
    ep.delete_type(free["id"], object(), db)
    assert db.get(ComplaintType, free["id"]) is None
    assert db.get(ComplaintType, linked["id"]) is not None
    state["scopes"] = {b.id}
    with pytest.raises(HTTPException) as err:
        ep.delete_type(linked["id"], object(), db)  # other authority's type
    assert err.value.status_code == 403


def test_transfer_requires_destination_type_and_updates_both(env, monkeypatch):
    from app.api.v1.endpoints import foundations
    from app.models.complaint import Complaint

    db, state, source, target = env
    source_type = make(db, source, "source type")
    target_type = make(db, target, "target type")
    citizen = Citizen(first_name="a", last_name="b", phone="0999000111", national_id="12345678901")
    db.add(citizen)
    db.flush()
    complaint = Complaint(
        tracking_code="TRANSFER1", citizen_id=citizen.id, directorate_id=source.id,
        title="Test", details="Complaint details", category="source type",
        complaint_type_id=source_type["id"], sla_duration_minutes=source_type["sla_duration_minutes"],
    )
    db.add(complaint)
    db.commit()
    monkeypatch.setattr(foundations, "authorize_complaint", lambda *a, **k: None)
    monkeypatch.setattr(foundations, "check_permission", lambda *a, **k: None)
    monkeypatch.setattr(foundations, "directorate_or_422", lambda *a, **k: None)

    foundations.transfer(complaint.id, foundations.TransferInput(
        directorate_id=target.id, complaint_type_id=target_type["id"], reason="Wrong authority",
    ), object(), db)
    db.refresh(complaint)
    assert complaint.directorate_id == target.id
    assert complaint.complaint_type_id == target_type["id"]
    assert complaint.category == "target type"

