"""Translation Excel template: export, validation and all-or-nothing import (no sockets)."""
from io import BytesIO

import pytest
from openpyxl import Workbook, load_workbook
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

import app.main  # noqa: F401  (registers all models)
from app.db.base import Base
from app.models.complaint import ComplaintType
from app.models.foundations import ComplaintTypeTranslation, Language, UiTranslation
from app.services import translation_excel as tx


@pytest.fixture()
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        session.add_all([Language(code="ar", name="العربية", direction="rtl"),
                         Language(code="en", name="English", direction="ltr")])
        session.add(ComplaintType(code="roads", name="طرق", sla_duration_minutes=1440))
        session.commit()
        yield session


def workbook(rows, headers=tx.HEADERS):
    wb = Workbook()
    ws = wb.active
    ws.append(headers)
    for row in rows:
        ws.append(row)
    out = BytesIO()
    wb.save(out)
    return out.getvalue()


def test_export_has_template_rows(db):
    ws = load_workbook(BytesIO(tx.export_template(db, "en"))).active
    assert [c.value for c in ws[1]] == tx.HEADERS
    assert any(r[0].value == "complaint_types" for r in ws.iter_rows(min_row=2))


def test_valid_import_saves(db):
    type_id = db.query(ComplaintType).one().id
    rows, errors = tx.validate_import(db, workbook([["complaint_types", type_id, "en", "Roads", "", ""]]))
    assert not errors
    assert tx.apply_import(db, rows) == 1
    assert db.get(ComplaintTypeTranslation, (type_id, "en")).name == "Roads"


@pytest.mark.parametrize("row", [
    ["unknown", 1, "en", "x", "", ""],
    ["complaint_types", 1, "fr", "x", "", ""],          # inactive/unknown language
    ["complaint_types", 999, "en", "x", "", ""],        # missing record
    ["complaint_types", "abc", "en", "x", "", ""],      # bad id
    ["complaint_types", 1, "en", "x" * 60, "", ""],     # too long for a type name
])
def test_invalid_rows_are_reported_and_blocked(db, row):
    rows, errors = tx.validate_import(db, workbook([row]))
    assert errors and errors[0]["row"] == 2 and not rows


def test_bad_header_and_non_excel(db):
    assert tx.validate_import(db, workbook([], headers=["a", "b"]))[1]
    assert tx.validate_import(db, b"not an excel file")[1]


def test_duplicate_rows_rejected(db):
    type_id = db.query(ComplaintType).one().id
    row = ["complaint_types", type_id, "en", "Roads", "", ""]
    _, errors = tx.validate_import(db, workbook([row, row]))
    assert errors and errors[0]["row"] == 3


def test_template_includes_ui_phrases_and_imports_them(db):
    from app.services.ui_translation_catalog import ui_text_catalog
    source = "دليل المستخدم"
    assert source in ui_text_catalog()
    ws = load_workbook(BytesIO(tx.export_template(db, "en"))).active
    assert any(row[0].value == "ui" and row[1].value == source for row in ws.iter_rows(min_row=2))
    rows, errors = tx.validate_import(db, workbook([["ui", source, "en", "User guide", "", ""]]))
    assert not errors
    assert tx.apply_import(db, rows) == 1
    assert db.get(UiTranslation, ("en", source)).translated_text == "User guide"


def test_ui_import_rejects_phrases_not_in_current_source(db):
    rows, errors = tx.validate_import(db, workbook([["ui", "not a system phrase", "en", "x", "", ""]]))
    assert errors and not rows
