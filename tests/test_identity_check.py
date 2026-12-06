"""Identity photo check: decision logic over OCR text (Tesseract itself is not needed here).

The OCR text below is synthetic (invented person), laid out like a Syrian ID card.
"""
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

import app.main  # noqa: F401  (registers all models)
from app.db.base import Base
from app.models.user import Citizen
from app.services import identity_check as ic

CARD = """الجمهورية العربية السورية
وزارة الداخلية
بطاقة شخصية
الاسم: سامر
النسبة: الخطيب
اسم الأب: خالد
اسم و نسبة الأم: ليلى حداد
محل و تاريخ الولادة: حمص ١٥-٣-١٩٩٠
الرقم الوطني: ٠١٢٣٤٥٦٧٨٩٠
"""


def test_random_text_is_rejected():
    result = ic.evaluate("a photo of a cat on a sofa", "سامر", "الخطيب", "01234567890")
    assert result.status == "rejected"
    assert "بطاقة" in result.message


def test_empty_ocr_is_rejected():
    assert ic.evaluate("", "سامر", "الخطيب", "01234567890").status == "rejected"


def test_matching_card_is_verified():
    result = ic.evaluate(CARD, "سامر", "الخطيب", "01234567890")
    assert result.status == "verified", result.reasons
    assert (result.first_name_match, result.last_name_match, result.national_id_match) == (True, True, True)


def test_arabic_variants_and_digits_are_normalised():
    text = CARD.replace("الخطيب", "الخَطِيب").replace("سامر", "سامـر")
    assert ic.evaluate(text, "سامر", "الخطيب", "٠١٢٣٤٥٦٧٨٩٠").status == "verified"


def test_one_ocr_digit_error_is_tolerated_but_two_are_not():
    one_off = CARD.replace("٠١٢٣٤٥٦٧٨٩٠", "٠١٢٣٤٥٦٧٨٩١")
    assert ic.evaluate(one_off, "سامر", "الخطيب", "01234567890").national_id_match is True
    two_off = CARD.replace("٠١٢٣٤٥٦٧٨٩٠", "٠١٢٣٤٥٦٧٨٨١")
    assert ic.evaluate(two_off, "سامر", "الخطيب", "01234567890").national_id_match is False


def test_mismatches_flag_review_with_reasons_and_never_reject():
    result = ic.evaluate(CARD, "عمر", "الحلبي", "99999999999")
    assert result.status == "review"
    assert (result.first_name_match, result.last_name_match, result.national_id_match) == (False, False, False)
    assert len(result.reasons) == 3


def test_name_must_come_from_the_name_field_not_the_parent_names():
    # "خالد" is the father's name; typing it as first name must not match.
    assert ic.evaluate(CARD, "خالد", "الخطيب", "01234567890").first_name_match is False


def test_ocr_unavailable_means_unchecked(monkeypatch, tmp_path):
    monkeypatch.setattr(ic, "find_tesseract", lambda: None)
    image = tmp_path / "x.png"
    image.write_bytes(b"not used")
    result = ic.check_image(image, "سامر", "الخطيب", "01234567890")
    assert result.status == "unchecked"
    assert "Tesseract" in result.message


def test_result_is_stored_and_read_back():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        citizen = Citizen(first_name="سامر", last_name="الخطيب", phone="0911111111", national_id="01234567890")
        db.add(citizen)
        db.commit()
        assert ic.result_data(db, citizen.id) is None
        ic.save_result(db, citizen.id, ic.evaluate(CARD, "عمر", "الخطيب", "01234567890"))
        db.commit()
        data = ic.result_data(db, citizen.id)
        assert data["status"] == "review"
        assert data["first_name_match"] is False and data["last_name_match"] is True
        ic.save_result(db, citizen.id, ic.evaluate(CARD, "سامر", "الخطيب", "01234567890"))
        db.commit()
        assert ic.result_data(db, citizen.id)["status"] == "verified"
