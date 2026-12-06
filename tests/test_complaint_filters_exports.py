"""Service-level tests for complaint filters, archiving and exports (no HTTP sockets)."""
from datetime import date, datetime
from io import BytesIO
from types import SimpleNamespace as N

import pytest
from openpyxl import load_workbook
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

import app.main  # noqa: F401  (registers all models)
from app.api.v1.endpoints import complaints as ep
from app.db.base import Base
from app.models.access import Directorate
from app.models.complaint import Complaint, PriorityEnum, StatusEnum
from app.models.user import Citizen
from app.services import exports


@pytest.fixture()
def db(monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    # Permission scoping itself is covered by the RBAC tests; here we test the filters.
    monkeypatch.setattr(ep, "scope_query", lambda q, m, e, p: q)
    with Session(engine) as session:
        d = Directorate(name="هيئة تجريبية")
        session.add(d)
        citizen = Citizen(first_name="a", last_name="b", phone="0999000111", national_id="12345678901")
        session.add(citizen)
        session.flush()
        for code, status, prio, pub, arch, cat in [
            ("T1", StatusEnum.PENDING, PriorityEnum.HIGH, True, False, "خدمات"),
            ("T2", StatusEnum.RESOLVED, PriorityEnum.LOW, False, False, "طرق"),
            ("T3", StatusEnum.PENDING, PriorityEnum.HIGH, False, True, "خدمات"),
        ]:
            session.add(Complaint(tracking_code=code, citizen_id=citizen.id, directorate_id=d.id,
                                  title="شكوى " + code, details="تفاصيل الشكوى هنا", category=cat,
                                  status=status, priority=prio, is_public=pub, is_archived=arch))
        session.commit()
        yield session


def codes(db, **filters):
    return sorted(c.tracking_code for c in ep.filtered_complaints(db, None, **filters).all())


def test_single_filters(db):
    assert codes(db) == ["T1", "T2", "T3"]
    assert codes(db, status=StatusEnum.PENDING) == ["T1", "T3"]
    assert codes(db, category="طرق") == ["T2"]
    assert codes(db, archived=True) == ["T3"]
    assert codes(db, archived=False) == ["T1", "T2"]
    assert codes(db, is_public=True) == ["T1"]


def test_combined_filters_and_dates(db):
    assert codes(db, priority=PriorityEnum.HIGH, is_public=True) == ["T1"]
    assert codes(db, status=StatusEnum.PENDING, archived=False) == ["T1"]
    assert codes(db, date_from=date(2000, 1, 1), date_to=date(2100, 1, 1)) == ["T1", "T2", "T3"]
    assert codes(db, date_from=date(2100, 1, 1)) == []


def test_archive_never_deletes_and_is_reversible(db, monkeypatch):
    monkeypatch.setattr(ep, "authorize_complaint", lambda *a, **k: None)
    first = db.query(Complaint).filter_by(tracking_code="T1").one()
    ep._set_archived(db, None, first.id, True)
    db.refresh(first)
    assert first.is_archived and first.archived_at is not None
    ep._set_archived(db, None, first.id, False)
    db.refresh(first)
    assert not first.is_archived and first.archived_at is None
    assert db.query(Complaint).count() == 3


def test_exports_are_real_arabic_files(db):
    rows = ep.filtered_complaints(db, None, archived=False).all()
    sheet = load_workbook(BytesIO(exports.complaints_xlsx(rows))).active
    assert sheet.cell(1, 3).value == "العنوان"
    assert sheet.max_row == 3
    assert exports.complaints_pdf(rows).startswith(b"%PDF-")
    assert exports.complaint_detail_pdf(rows[0], ["ملاحظة"]).startswith(b"%PDF-")


def test_export_blocks_formula_injection():
    c = N(id=1, tracking_code="X", title="=HYPERLINK()", category="c", status="PENDING", priority="LOW",
          progress=0, is_public=False, is_archived=False, created_at=datetime(2026, 1, 1), directorate=None)
    sheet = load_workbook(BytesIO(exports.complaints_xlsx([c]))).active
    assert sheet.cell(2, 3).value.startswith("'")
