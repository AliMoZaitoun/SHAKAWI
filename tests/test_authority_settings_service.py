"""Authority settings: archive timing, identity inheritance, report simulation, images-only (no sockets)."""
import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

import app.main  # noqa: F401  (registers all models)
from app.db.base import Base
from app.models.access import Directorate
from app.models.complaint import Complaint, StatusEnum
from app.models.user import Citizen
from app.services import authority_settings as svc
from app.services.uploads import ALLOWED_TYPES, IMAGE_TYPES, MIME_CATEGORIES, HARD_MAX_BYTES
from app.services.file_policy import max_upload_bytes


@pytest.fixture()
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        parent = Directorate(name="الأم")
        session.add(parent)
        session.flush()
        child = Directorate(name="الفرع", parent_id=parent.id)
        session.add(child)
        citizen = Citizen(first_name="a", last_name="b", phone="0999000111", national_id="12345678901")
        session.add(citizen)
        session.flush()
        now = datetime.now(timezone.utc)

        def mk(code, status, age_days):
            c = Complaint(tracking_code=code, citizen_id=citizen.id, directorate_id=parent.id,
                          title="شكوى " + code, details="تفاصيل الشكوى هنا", category="خدمات", status=status)
            c.created_at = now - timedelta(days=age_days)
            c.resolved_at = now - timedelta(days=age_days) if status == StatusEnum.RESOLVED else None
            session.add(c)

        mk("OLD", StatusEnum.RESOLVED, 100)      # due for 1 and 3 months
        mk("MID", StatusEnum.RESOLVED, 45)       # due for 1 month only
        mk("NEW", StatusEnum.RESOLVED, 5)        # not due
        mk("OPEN", StatusEnum.PENDING, 400)      # open complaints are never archived
        session.commit()
        session.info["ids"] = (parent.id, child.id)
        yield session


def test_archive_timing_rules(db):
    parent, _ = db.info["ids"]
    svc.get_settings(db, parent).auto_archive_months = 1
    db.commit()
    due = sorted(c.tracking_code for c in svc.due_for_archive(db, [parent], 1))
    assert due == ["MID", "OLD"]
    assert [c.tracking_code for c in svc.due_for_archive(db, [parent], 3)] == ["OLD"]
    # Dry run changes nothing.
    assert svc.run_auto_archive(db, parent, dry_run=True) == {"enabled": True, "due": 2, "archived": 0, "dry_run": True}
    assert db.query(Complaint).filter_by(is_archived=True).count() == 0


def test_archive_run_archives_but_never_deletes(db):
    parent, _ = db.info["ids"]
    svc.get_settings(db, parent).auto_archive_months = 1
    db.commit()
    result = svc.run_auto_archive(db, parent, dry_run=False)
    assert result["archived"] == 2
    assert db.query(Complaint).count() == 4
    assert db.query(Complaint).filter_by(is_archived=True).count() == 2
    assert svc.run_auto_archive(db, parent, dry_run=False)["archived"] == 0  # idempotent


def test_archive_disabled_does_nothing(db):
    parent, _ = db.info["ids"]
    assert svc.run_auto_archive(db, parent, dry_run=False)["enabled"] is False
    assert db.query(Complaint).filter_by(is_archived=True).count() == 0


def test_weekly_archive_and_disabled_report_are_selected_by_their_dropdown_values(db):
    parent, _ = db.info["ids"]
    svc.apply_settings(db, parent, {
        "auto_archive_days": 7,
        "auto_archive_months": None,
        "report": {"schedule": "disabled", "channel": "email", "recipient": ""},
    })
    settings = svc.get_settings(db, parent)
    assert settings.auto_archive_days == 7
    assert settings.auto_archive_months is None
    assert settings.report_enabled is False
    assert svc.settings_data(db, parent)["report"]["schedule"] == "disabled"
    due = svc.run_auto_archive(db, parent, dry_run=True)
    assert due["due"] == 2


def test_child_inherits_identity_and_cannot_customise(db):
    parent, child = db.info["ids"]
    svc.apply_identity(db, parent, "هوية الأم", "#112233")
    db.commit()
    data = svc.settings_data(db, child)
    assert data["identity"]["is_inherited"] is True
    assert data["identity"]["brand_name"] == "هوية الأم"
    with pytest.raises(HTTPException) as err:
        svc.apply_identity(db, child, "تخصيص", "#000000")
    assert err.value.status_code == 403
    with pytest.raises(HTTPException):
        svc.apply_identity(db, parent, "x", "red")


def test_settings_validation_and_external_sending_blocked(db):
    parent, _ = db.info["ids"]
    with pytest.raises(HTTPException):
        svc.apply_settings(db, parent, {"auto_archive_months": 2})
    with pytest.raises(HTTPException):
        svc.apply_settings(db, parent, {"auto_archive_months": 1, "report": {"channel": "fax"}})
    with pytest.raises(HTTPException) as err:
        svc.apply_settings(db, parent, {"auto_archive_months": 1, "report": {"enabled": True}})
    assert err.value.status_code == 422
    assert svc.get_settings(db, parent).report_enabled is False
    svc.apply_settings(db, parent, {"auto_archive_months": 1, "report": {
        "enabled": True, "channel": "email", "recipient": "reports@example.test",
        "schedule": "weekly", "scope": "authority_and_children",
    }})
    assert svc.get_settings(db, parent).report_enabled is True
    assert svc.simulate_report_delivery(db, parent)["sent"] is False


def test_telegram_reports_accept_chat_ids_and_daily_schedules(db):
    parent, _ = db.info["ids"]
    svc.apply_settings(db, parent, {
        "auto_archive_months": None,
        "report": {
            "enabled": True,
            "channel": "telegram",
            "recipient": "-1001234567890",
            "schedule": "every_3_days",
            "scope": "authority",
        },
    })
    settings = svc.get_settings(db, parent)
    assert settings.report_channel == "telegram"
    assert settings.report_schedule == "every_3_days"
    with pytest.raises(HTTPException):
        svc.apply_settings(db, parent, {
            "auto_archive_months": None,
            "report": {"enabled": True, "channel": "telegram", "recipient": "not-a-chat", "schedule": "daily"},
        })


def test_report_schedule_due_dates():
    now = datetime(2026, 12, 3, 0, 0, tzinfo=timezone.utc)
    assert svc.report_is_due("daily", now - timedelta(days=1), now)
    assert not svc.report_is_due("daily", now, now)
    assert svc.report_is_due("every_3_days", now - timedelta(days=3), now)
    assert not svc.report_is_due("every_3_days", now - timedelta(days=2), now)
    assert svc.report_is_due("daily", None, now)


def test_scheduled_telegram_report_records_success(tmp_path, monkeypatch):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'scheduled-report.db'}",
        connect_args={"check_same_thread": False},
    )
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    with Session(engine) as session:
        authority = Directorate(name="Report authority")
        citizen = Citizen(first_name="Test", last_name="Citizen", phone="0999000222", national_id="12345678902")
        session.add_all([authority, citizen])
        session.flush()
        complaint = Complaint(
            tracking_code="CMP-REPORT",
            citizen_id=citizen.id,
            directorate_id=authority.id,
            title="Scheduled report test",
            details="Synthetic test data",
            category="General",
            status=StatusEnum.IN_PROGRESS,
        )
        session.add(complaint)
        settings = svc.get_settings(session, authority.id)
        settings.report_enabled = True
        settings.report_channel = "telegram"
        settings.report_recipient = "-1001234567890"
        settings.report_schedule = "daily"
        session.commit()
        authority_id = authority.id

    sent_jobs = []

    async def fake_send(token, recipient, pdf, filename, caption):
        sent_jobs.append((recipient, filename, pdf.startswith(b"%PDF"), caption))
        return True

    monkeypatch.setattr(svc, "_send_telegram_report", fake_send)
    monkeypatch.setenv("BOT_TOKEN", "test-only-token")
    now = datetime(2026, 12, 3, 0, 0, tzinfo=timezone.utc)
    result = asyncio.run(svc.run_scheduled_reports(factory, now=now))
    assert result == {"due": 1, "sent": 1, "failed": 0}
    assert sent_jobs[0][0] == "-1001234567890"
    assert sent_jobs[0][2] is True
    with Session(engine) as session:
        settings = svc.get_settings(session, authority_id)
        assert settings.report_last_status == "sent"
        assert settings.report_last_sent_at.replace(tzinfo=timezone.utc) == now
    engine.dispose()


def test_report_is_simulated_only(db):
    parent, _ = db.info["ids"]
    svc.apply_settings(db, parent, {"auto_archive_months": None,
                                    "report": {"channel": "email", "recipient": "report@example.test", "scope": "authority"}})
    result = svc.simulate_report_delivery(db, parent)
    assert result["status"] == "simulated" and result["sent"] is False
    assert result["complaints"] == 4 and result["pdf_bytes"] > 0


def test_supported_upload_types_are_grouped_and_identity_stays_image_only():
    assert set(IMAGE_TYPES) == {"image/jpeg", "image/png", "image/webp"}
    assert set(MIME_CATEGORIES.values()) == {"image", "audio", "video", "document"}
    assert set(MIME_CATEGORIES) == set(ALLOWED_TYPES)
    assert "application/x-msdownload" not in ALLOWED_TYPES
    assert HARD_MAX_BYTES == 10 * 1024 * 1024


def test_authority_upload_limits_apply_to_subauthorities_and_profiles(db):
    parent, child = db.info["ids"]
    data = svc.settings_data(db, parent)
    profile = data["identity_profiles"][0]
    limits = {"image": 2 * 1024 * 1024, "audio": 3 * 1024 * 1024,
              "video": 4 * 1024 * 1024, "document": 5 * 1024 * 1024}
    svc.apply_settings(db, parent, {
        "auto_archive_months": None,
        "report": {"enabled": False, "channel": "email", "scope": "authority", "schedule": "monthly"},
        "upload_limits": limits,
        "identity_check_enabled": False,
        "identity": {"profiles": [profile], "active_profile_id": profile["id"]},
    })
    db.commit()
    child_data = svc.settings_data(db, child)
    assert child_data["identity_check_enabled"] is False  # main authority setting is inherited
    assert child_data["identity"]["is_inherited"] is True
    assert max_upload_bytes(db, "image/png", child) == limits["image"]
    root_data = svc.settings_data(db, parent)
    assert root_data["identity_check_enabled"] is False
    assert root_data["upload_limits"] == limits

