"""Focused tests for public transparency status visibility and its submission QR."""
import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool
from starlette.requests import Request

import app.main  # noqa: F401 - register all application models
from app.db.base import Base
from app.models.access import Directorate
from app.models.complaint import Complaint, StatusEnum
from app.models.user import Citizen
from app.api.v1.endpoints.public import public_detail, public_list, submit_qr


def test_public_list_only_returns_in_progress_resolved_or_rejected():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        authority = Directorate(name="Test authority")
        citizen = Citizen(first_name="Test", last_name="Citizen", phone="0900000001", national_id="10000000001")
        db.add_all([authority, citizen])
        db.flush()
        statuses = [
            StatusEnum.PENDING,
            StatusEnum.IN_PROGRESS,
            StatusEnum.RESOLVED,
            StatusEnum.REJECTED,
        ]
        complaint_ids = {}
        for index, status in enumerate(statuses):
            complaint = Complaint(
                citizen_id=citizen.id,
                tracking_code=f"CMP-PUBLIC-{index}",
                directorate_id=authority.id,
                title="Example complaint",
                details="Details",
                category="General",
                is_public=True,
                status=status,
            )
            db.add(complaint)
            db.flush()
            complaint_ids[status] = complaint.id
        db.commit()

        result = public_list(
            page=1, page_size=12, category=None, complaint_type_id=None,
            status=None, directorate_id=None, db=db,
        )
        assert {item["status"] for item in result["items"]} == {
            "IN_PROGRESS", "RESOLVED", "REJECTED",
        }
        assert result["total"] == 3
        pending = public_list(
            page=1, page_size=12, category=None, complaint_type_id=None,
            status=StatusEnum.PENDING, directorate_id=None, db=db,
        )
        assert pending["items"] == [] and pending["total"] == 0
        with pytest.raises(HTTPException) as exc:
            public_detail(complaint_ids[StatusEnum.PENDING], db=db)
        assert exc.value.status_code == 404
        assert public_detail(complaint_ids[StatusEnum.IN_PROGRESS], db=db)["status"] == "IN_PROGRESS"
    engine.dispose()


def test_authority_public_list_includes_only_its_subtree():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        authority = Directorate(name="Main")
        other = Directorate(name="Other")
        citizen = Citizen(first_name="Test", last_name="Citizen", phone="0900000002", national_id="10000000002")
        db.add_all([authority, other, citizen])
        db.flush()
        child = Directorate(name="Child", parent_id=authority.id)
        db.add(child)
        db.flush()
        rows = []
        for index, directorate_id in enumerate([authority.id, child.id, other.id]):
            row = Complaint(
                citizen_id=citizen.id,
                tracking_code=f"CMP-SCOPE-{index}",
                directorate_id=directorate_id,
                title=f"Complaint {index}",
                details="Public details",
                category="General",
                is_public=True,
                status=StatusEnum.IN_PROGRESS,
            )
            db.add(row)
            rows.append(row)
        db.commit()
        result = public_list(
            page=1, page_size=12, category=None, complaint_type_id=None,
            status=None, directorate_id=None, authority_id=authority.id, db=db,
        )
        assert {item["id"] for item in result["items"]} == {rows[0].id, rows[1].id}
        assert result["total"] == 2
        assert public_detail(rows[1].id, authority_id=authority.id, db=db)["id"] == rows[1].id
        with pytest.raises(HTTPException) as exc:
            public_detail(rows[2].id, authority_id=authority.id, db=db)
        assert exc.value.status_code == 404
    engine.dispose()


def _request(base_url="https://portal.example/"):
    from urllib.parse import urlsplit
    parsed = urlsplit(base_url)
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    return Request({
        "type": "http", "http_version": "1.1", "method": "GET",
        "scheme": parsed.scheme, "server": (parsed.hostname, port),
        "client": ("127.0.0.1", 12345), "root_path": "",
        "path": "/api/v1/complaints/public/submit-qr.png",
        "raw_path": b"/api/v1/complaints/public/submit-qr.png",
        "query_string": b"", "headers": [],
    })


def test_qr_image_encodes_same_site_complaint_form_and_downloads():
    import qrcode
    encoded = []
    original = qrcode.make

    def capture(value, **kwargs):
        encoded.append(value)
        return original(value, **kwargs)

    qrcode.make = capture
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        authority = Directorate(name="QR authority")
        db.add(authority)
        db.commit()
        guid = authority.public_id
        try:
            response = submit_qr(_request(), download=False)
            downloaded = submit_qr(_request(), download=True)
            authority_qr = submit_qr(_request(), download=True, authority_id=authority.id, db=db)
            guid_qr = submit_qr(_request(), download=True, authority_id=authority.public_id, db=db)
        finally:
            qrcode.make = original
        assert f"authority-{guid}-qr.png" in authority_qr.headers["content-disposition"]
        assert f"authority-{guid}-qr.png" in guid_qr.headers["content-disposition"]
    engine.dispose()

    assert encoded == [
        "https://portal.example/complaints/new",
        "https://portal.example/complaints/new",
        f"https://portal.example/?authority_id={guid}",
        f"https://portal.example/?authority_id={guid}",
    ]
    assert response.media_type == "image/png"
    assert response.body.startswith(b"\x89PNG\r\n\x1a\n")
    assert "attachment" in downloaded.headers["content-disposition"]