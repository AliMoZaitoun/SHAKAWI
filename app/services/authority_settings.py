"""Authority settings, archive timing, report simulation and scoped backup."""
import asyncio
import logging
import os
import re
import zipfile
from datetime import datetime, timedelta, timezone
from io import BytesIO

from fastapi import HTTPException

from app.models.access import Directorate
from app.models.authority import AuthoritySettings
from app.models.complaint import Complaint, StatusEnum

ARCHIVE_DAYS = (None, 7, 30, 90)
ARCHIVE_MONTHS = (None, 1, 3)
UPLOAD_GROUPS = ("image", "audio", "video", "document")
PROFILE_ID = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")
EMAIL = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
TELEGRAM_RECIPIENT = re.compile(r"^(?:-?\d{1,20}|@[A-Za-z0-9_]{5,32})$")
SCOPES = ("authority", "authority_and_children")
COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")
REPORT_INTERVAL_DAYS = {
    "disabled": None,
    "daily": 1,
    "every_3_days": 3,
    "weekly": 7,
    "monthly": 30,
    "quarterly": 90,
}
SCHEDULES = tuple(REPORT_INTERVAL_DAYS)
CHANNELS = ("email", "telegram")
MAX_REPORT_ROWS = 200
logger = logging.getLogger(__name__)


def root_directorate(db, directorate_id):
    """Walk up to the parent authority (guards against cycles)."""
    seen = set()
    row = db.get(Directorate, directorate_id)
    while row is not None and row.parent_id is not None and row.id not in seen:
        seen.add(row.id)
        row = db.get(Directorate, row.parent_id)
    return row


def get_settings(db, directorate_id):
    row = db.get(AuthoritySettings, directorate_id)
    if row is None:
        row = AuthoritySettings(directorate_id=directorate_id)
        db.add(row)
        db.flush()
    return row


def _default_profiles(db):
    from app.services.branding import branding_data, get_brand_settings
    settings = get_brand_settings(db)
    current = branding_data(settings)
    return [{"id": "current", "name": "الهوية الحالية", "colors": current["colors"],
             "hero_art_style": current["hero_art_style"],
             "hero_image_opacity": current["hero_image_opacity"]}]


def _profiles(row, db):
    if not isinstance(row.brand_profiles, list) or not row.brand_profiles:
        row.brand_profiles = _default_profiles(db)
        row.active_brand_profile_id = "current"
    profiles = row.brand_profiles
    if not any(p.get("id") == row.active_brand_profile_id for p in profiles):
        row.active_brand_profile_id = profiles[0]["id"]
    return profiles


def identity_profile(db, directorate_id, profile_id=None):
    root = root_directorate(db, directorate_id)
    if root is None:
        return None
    row = get_settings(db, root.id)
    profiles = _profiles(row, db)
    selected = profile_id or row.active_brand_profile_id
    return next((profile for profile in profiles if profile.get("id") == selected), None)


def identity_profiles_data(db, directorate_id, profiles):
    from app.services.branding import branding_data, get_brand_settings, safe_logo_path
    base = branding_data(get_brand_settings(db))
    root = root_directorate(db, directorate_id)
    output = []
    for profile in profiles:
        profile_id = profile["id"]
        logo_path = safe_logo_path(profile.get("logo_path"))
        hero_path = safe_logo_path(profile.get("hero_image_path"))
        output.append({
            "id": profile_id, "name": profile["name"], "colors": profile["colors"],
            "logo_url": (f"/api/v1/branding/authority-logo?directorate_id={root.id}&profile_id={profile_id}&v={profile.get('logo_version', 0)}"
                         if logo_path and root else base["logo_url"]),
            "hero_image_url": (f"/api/v1/branding/authority-hero-image?directorate_id={root.id}&profile_id={profile_id}&v={profile.get('hero_image_version', 0)}"
                               if hero_path and root else base["hero_image_url"]),
            "has_custom_logo": bool(logo_path),
            "has_custom_hero_image": bool(hero_path),
            "hero_art_style": profile.get("hero_art_style", base["hero_art_style"]),
            "hero_image_opacity": profile.get("hero_image_opacity", base["hero_image_opacity"]),
        })
    return output


def default_upload_limits(db):
    from app.services.file_policy import get_file_policy
    from app.services.uploads import MIME_CATEGORIES
    policy = get_file_policy(db)
    limits = policy.mime_limits or {}
    defaults = {}
    for category in UPLOAD_GROUPS:
        values = [limits.get(mime) for mime, group in MIME_CATEGORIES.items() if group == category]
        values = [value for value in values if isinstance(value, int) and not isinstance(value, bool)]
        defaults[category] = min(values) if values else 10 * 1024 * 1024
    return defaults


def settings_data(db, directorate_id):
    row = get_settings(db, directorate_id)
    root = root_directorate(db, directorate_id)
    policy = get_settings(db, root.id) if root else row
    profiles = _profiles(policy, db)
    return {
        "directorate_id": directorate_id,
        "auto_archive_months": policy.auto_archive_months,
        "auto_archive_days": (policy.auto_archive_days if policy.auto_archive_days is not None
                              else policy.auto_archive_months * 30 if policy.auto_archive_months else None),
        "report": {"enabled": policy.report_enabled,
                   "schedule": policy.report_schedule if policy.report_enabled else "disabled",
                   "channel": policy.report_channel, "recipient": policy.report_recipient,
                   "scope": policy.report_scope,
                   "last_sent_at": policy.report_last_sent_at.isoformat() if policy.report_last_sent_at else None,
                   "last_status": policy.report_last_status},
        # Settings are managed on the main authority and inherited by its units.
        "identity": {"inherited_from": root.id if root else directorate_id,
                     "is_inherited": bool(root and root.id != directorate_id),
                     "brand_name": policy.brand_name,
                     "brand_primary_color": policy.brand_primary_color},
        "images_only_uploads": True,
        "upload_limits": {**default_upload_limits(db), **(policy.upload_limits if isinstance(policy.upload_limits, dict) else {})},
        "identity_check_enabled": policy.identity_check_enabled,
        "identity_profiles": identity_profiles_data(db, directorate_id, profiles),
        "active_identity_profile_id": policy.active_brand_profile_id,
    }


def validate_settings(payload):
    if "auto_archive_days" in payload:
        if payload.get("auto_archive_days") not in ARCHIVE_DAYS:
            raise HTTPException(422, "Archive period must be disabled, one week, one month, or three months")
    elif payload.get("auto_archive_months") not in ARCHIVE_MONTHS:
        raise HTTPException(422, "Archive period must be disabled, one month, or three months")
    report = payload.get("report") or {}
    if report.get("schedule", "monthly") not in SCHEDULES:
        raise HTTPException(422, "Unsupported report schedule")
    channel = report.get("channel", "email")
    if channel not in CHANNELS:
        raise HTTPException(422, "Unsupported report channel")
    if report.get("scope", "authority") not in SCOPES:
        raise HTTPException(422, "Unsupported report scope")
    if "enabled" in report and not isinstance(report["enabled"], bool):
        raise HTTPException(422, "Report enabled must be boolean")
    requested_schedule = report.get("schedule")
    report_enabled = (requested_schedule != "disabled" if requested_schedule is not None
                      else report.get("enabled", False))
    recipient = (report.get("recipient") or "").strip()
    if report_enabled and channel == "email" and not EMAIL.fullmatch(recipient):
        raise HTTPException(422, "A valid report email is required when reports are enabled")
    if report_enabled and channel == "telegram" and not TELEGRAM_RECIPIENT.fullmatch(recipient):
        raise HTTPException(422, "Enter a Telegram chat ID or @channel username")
    return report


def _validate_profiles(profiles, selected_id, existing_profiles=None):
    from app.services.branding import DEFAULT_BRAND_COLORS
    if not isinstance(profiles, list) or not 1 <= len(profiles) <= 20:
        raise HTTPException(422, "Store between 1 and 20 visual identities")
    cleaned = []
    ids = set()
    existing = {item.get("id"): item for item in (existing_profiles or []) if isinstance(item, dict)}
    for profile in profiles:
        if not isinstance(profile, dict):
            raise HTTPException(422, "Invalid visual identity")
        identifier = str(profile.get("id", ""))
        name = (profile.get("name") or "").strip()
        if not PROFILE_ID.fullmatch(identifier) or identifier in ids or not 2 <= len(name) <= 60:
            raise HTTPException(422, "Identity name or id is invalid")
        colors = profile.get("colors")
        if not isinstance(colors, dict) or set(colors) != set(DEFAULT_BRAND_COLORS):
            raise HTTPException(422, "A complete color palette is required")
        if any(not COLOR.fullmatch(str(colors[key])) for key in DEFAULT_BRAND_COLORS):
            raise HTTPException(422, "Identity colors must use #RRGGBB format")
        ids.add(identifier)
        stored = existing.get(identifier) or existing.get(profile.get("source_profile_id"), {})
        style = profile.get("hero_art_style", stored.get("hero_art_style", "flowing_lines"))
        opacity = profile.get("hero_image_opacity", stored.get("hero_image_opacity", 85))
        if style not in {"flowing_lines", "architectural", "none"}:
            raise HTTPException(422, "Unsupported hero style")
        if isinstance(opacity, bool) or not isinstance(opacity, int) or not 0 <= opacity <= 100:
            raise HTTPException(422, "Hero image opacity must be 0–100")
        item = {"id": identifier, "name": name,
                "colors": {k: str(colors[k]).lower() for k in DEFAULT_BRAND_COLORS},
                "hero_art_style": style, "hero_image_opacity": opacity}
        for asset_key in ("logo_path", "logo_version", "hero_image_path", "hero_image_mime", "hero_image_version"):
            if asset_key in stored:
                item[asset_key] = stored[asset_key]
        cleaned.append(item)
    if selected_id not in ids:
        raise HTTPException(422, "The selected identity must be saved")
    return cleaned


def apply_settings(db, directorate_id, payload):
    report = validate_settings(payload)
    row = get_settings(db, directorate_id)
    if "auto_archive_days" in payload:
        days = payload.get("auto_archive_days")
        row.auto_archive_days = days
        row.auto_archive_months = {30: 1, 90: 3}.get(days)
    else:
        row.auto_archive_months = payload.get("auto_archive_months")
        row.auto_archive_days = (payload["auto_archive_months"] * 30
                                 if payload.get("auto_archive_months") else None)
    requested_schedule = report.get("schedule")
    schedule = row.report_schedule if requested_schedule in (None, "disabled") else requested_schedule
    channel = report.get("channel", row.report_channel)
    recipient = (report.get("recipient") or "").strip()[:254]
    if (schedule, channel, recipient) != (row.report_schedule, row.report_channel, row.report_recipient):
        row.report_last_sent_at = None
        row.report_last_status = "never"
    row.report_schedule = schedule
    row.report_channel = channel
    row.report_recipient = recipient
    row.report_scope = report.get("scope", row.report_scope)
    # Saving this switch only stores the schedule; the app does not send email yet.
    row.report_enabled = (
        requested_schedule != "disabled" if requested_schedule is not None
        else report.get("enabled", row.report_enabled)
    )
    limits = payload.get("upload_limits")
    if limits is not None:
        from app.services.uploads import HARD_MAX_BYTES
        if not isinstance(limits, dict) or set(limits) != set(UPLOAD_GROUPS):
            raise HTTPException(422, "Set one limit for image, audio, video and document files")
        if any(isinstance(v, bool) or not isinstance(v, int) or not 1 <= v <= HARD_MAX_BYTES for v in limits.values()):
            raise HTTPException(422, "Each limit must be between 1 byte and the system maximum")
        row.upload_limits = dict(limits)
    if "identity_check_enabled" in payload:
        if not isinstance(payload["identity_check_enabled"], bool):
            raise HTTPException(422, "Identity-check enabled must be boolean")
        row.identity_check_enabled = payload["identity_check_enabled"]
    identity = payload.get("identity") or {}
    profiles = identity.get("profiles")
    selected_id = identity.get("active_profile_id")
    if profiles is not None or selected_id is not None:
        existing_profiles = _profiles(row, db)
        if profiles is None:
            profiles = existing_profiles
        if selected_id is None:
            selected_id = row.active_brand_profile_id
        row.brand_profiles = _validate_profiles(profiles, selected_id, existing_profiles)
        row.active_brand_profile_id = selected_id
    return row


def apply_identity(db, directorate_id, brand_name, color):
    root = root_directorate(db, directorate_id)
    if root is None or root.id != directorate_id:
        raise HTTPException(403, "الهيئة الفرعية ترث هوية الهيئة الأم ولا يمكنها تخصيصها")
    if color and not COLOR.match(color):
        raise HTTPException(422, "اللون يجب أن يكون بصيغة #RRGGBB")
    row = get_settings(db, directorate_id)
    row.brand_name = (brand_name or "").strip()[:100]
    row.brand_primary_color = color or ""
    return row


def active_identity_profile(db, directorate_id):
    root = root_directorate(db, directorate_id)
    if root is None:
        return None
    row = get_settings(db, root.id)
    profiles = _profiles(row, db)
    return next((p for p in profiles if p["id"] == row.active_brand_profile_id), profiles[0])


# ---- periodic archive ----
def authority_tree_ids(db, directorate_id):
    ids = {directorate_id}
    pending = [directorate_id]
    while pending:
        parent_id = pending.pop()
        children = [row.id for row in db.query(Directorate.id).filter(Directorate.parent_id == parent_id)]
        for child_id in children:
            if child_id not in ids:
                ids.add(child_id)
                pending.append(child_id)
    return sorted(ids)


def due_for_archive(db, directorate_ids, interval_days, now=None):
    """Closed, unarchived complaints older than the configured interval."""
    now = now or datetime.now(timezone.utc)
    cutoff = now - timedelta(days=interval_days)
    query = db.query(Complaint).filter(
        Complaint.is_archived.is_(False),
        Complaint.status.in_([StatusEnum.RESOLVED, StatusEnum.REJECTED]),
        Complaint.directorate_id.in_(directorate_ids),
    )
    rows = []
    for c in query:
        last = c.resolved_at or c.updated_at or c.created_at
        if last is not None and last.tzinfo is None:
            last = last.replace(tzinfo=timezone.utc)
        if last is not None and last <= cutoff:
            rows.append(c)
    return rows


def run_auto_archive(db, directorate_id, now=None, dry_run=True):
    """Archive due complaints. Never deletes; dry_run only counts."""
    row = get_settings(db, directorate_id)
    interval_days = (row.auto_archive_days if row.auto_archive_days is not None
                     else row.auto_archive_months * 30 if row.auto_archive_months else None)
    if not interval_days:
        return {"enabled": False, "due": 0, "archived": 0, "dry_run": dry_run}
    due = due_for_archive(db, authority_tree_ids(db, directorate_id), interval_days, now)
    if not dry_run:
        stamp = now or datetime.now(timezone.utc)
        for c in due:
            c.is_archived = True
            c.archived_at = stamp
        db.commit()
    return {"enabled": True, "due": len(due), "archived": 0 if dry_run else len(due), "dry_run": dry_run}


def run_scheduled_archives(session_factory, now=None):
    """Run enabled main-authority archive policies after their age threshold is met."""
    with session_factory() as db:
        roots = [row.id for row in db.query(Directorate.id).filter(Directorate.parent_id.is_(None))]
    outcomes = []
    for root_id in roots:
        with session_factory() as db:
            settings = get_settings(db, root_id)
            if settings.auto_archive_days is None and settings.auto_archive_months is None:
                continue
            result = run_auto_archive(db, root_id, now=now, dry_run=False)
            outcomes.append({"directorate_id": root_id, **result})
    return outcomes


# ---- report simulation ----
def simulate_report_delivery(db, directorate_id):
    """Builds the report PDF and describes delivery without contacting anyone."""
    from app.services import exports

    row = get_settings(db, directorate_id)
    ids = (authority_tree_ids(db, directorate_id)
           if row.report_scope == "authority_and_children" else [directorate_id])
    complaints = db.query(Complaint).filter(Complaint.directorate_id.in_(ids)).all()
    pdf = exports.complaints_pdf(complaints)
    return {"status": "simulated", "sent": False, "channel": row.report_channel,
            "recipient_configured": bool(row.report_recipient), "complaints": len(complaints),
            "pdf_bytes": len(pdf),
            "note": "محاكاة فقط؛ لم يُرسل شيء. يحتاج الإرسال المجدول إلى إعداد القناة والمستلم."}


def report_is_due(schedule, last_sent_at, now=None):
    """Use calendar-day gaps because the scheduler checks once each local UTC day."""
    interval = REPORT_INTERVAL_DAYS.get(schedule)
    if interval is None:
        return False
    if last_sent_at is None:
        return True
    now = now or datetime.now(timezone.utc)
    last_date = last_sent_at.date()
    return (now.date() - last_date).days >= interval


def _prepare_due_reports(session_factory, now):
    from app.models.authority import AuthoritySettings
    from app.services import exports

    jobs = []
    with session_factory() as db:
        roots = db.query(Directorate.id).filter(Directorate.parent_id.is_(None)).all()
        for (root_id,) in roots:
            settings = db.get(AuthoritySettings, root_id)
            if not settings or not settings.report_enabled:
                continue
            if not report_is_due(settings.report_schedule, settings.report_last_sent_at, now):
                continue
            if settings.report_channel == "email":
                if not EMAIL.fullmatch((settings.report_recipient or "").strip()):
                    settings.report_last_status = "invalid_recipient"
                    continue
            elif settings.report_channel == "telegram":
                if not TELEGRAM_RECIPIENT.fullmatch((settings.report_recipient or "").strip()):
                    settings.report_last_status = "invalid_recipient"
                    continue
            else:
                continue
            directorate_ids = (
                authority_tree_ids(db, root_id)
                if settings.report_scope == "authority_and_children" else [root_id]
            )
            complaints = db.query(Complaint).filter(
                Complaint.directorate_id.in_(directorate_ids),
            ).order_by(Complaint.created_at.desc(), Complaint.id.desc()).limit(MAX_REPORT_ROWS).all()
            try:
                pdf = exports.complaints_pdf(complaints)
            except Exception:
                settings.report_last_status = "failed"
                logger.exception("Could not create scheduled complaint report for authority %s", root_id)
                continue
            jobs.append({
                "directorate_id": root_id,
                "channel": settings.report_channel,
                "recipient": settings.report_recipient.strip(),
                "pdf": pdf,
                "complaint_count": len(complaints),
                "filename": f"complaints-report-{root_id}-{now:%Y%m%d}.pdf",
            })
        db.commit()
    return jobs


async def send_report_now(db, directorate_id):
    """Build a bounded report PDF and deliver it immediately via the configured channel."""
    from app.services import exports

    row = get_settings(db, directorate_id)
    recipient = (row.report_recipient or "").strip()
    channel = row.report_channel

    if channel == "email" and not EMAIL.fullmatch(recipient):
        raise HTTPException(422, "أدخل بريدًا إلكترونيًا صحيحًا للمستلم أولًا.")
    if channel == "telegram" and not TELEGRAM_RECIPIENT.fullmatch(recipient):
        raise HTTPException(422, "أدخل رقم chat_id رقمي أو @channel صحيح أولًا.")

    ids = (
        authority_tree_ids(db, directorate_id)
        if row.report_scope == "authority_and_children"
        else [directorate_id]
    )
    query = db.query(Complaint).filter(Complaint.directorate_id.in_(ids))
    total_count = query.count()
    complaints = (
        query.order_by(Complaint.created_at.desc(), Complaint.id.desc())
        .limit(MAX_REPORT_ROWS)
        .all()
    )

    now = datetime.now(timezone.utc)
    pdf = await asyncio.to_thread(exports.complaints_pdf, complaints)
    filename = f"complaints-report-{directorate_id}-{now:%Y%m%d}.pdf"
    caption = (
        f"تقرير الشكاوى — آخر {len(complaints)} من أصل {total_count} شكوى"
        if total_count > len(complaints)
        else f"تقرير الشكاوى — {total_count} شكوى"
    )

    if channel == "telegram":
        token = os.environ.get("BOT_TOKEN")
        if not token:
            status = "not_configured"
        else:
            delivered = await _send_telegram_report(token, recipient, pdf, filename, caption)
            status = "sent" if delivered else "failed"
    elif channel == "email":
        status = await asyncio.to_thread(
            _send_email_report, recipient, caption, f"مرفق {caption}.", pdf, filename
        )
    else:
        raise HTTPException(422, "قناة الإرسال غير مدعومة.")

    del pdf  # تحرير فوري للذاكرة

    row.report_last_status = status
    if status == "sent":
        row.report_last_sent_at = now
    db.commit()

    return {
        "status": status,
        "sent": status == "sent",
        "channel": channel,
        "total_complaints": total_count,
        "included_complaints": len(complaints),
        "note": (
            "تم إرسال التقرير بنجاح."
            if status == "sent"
            else f"تعذر إرسال التقرير ({status}). تحقق من إعدادات القناة والمستلم."
        ),
    }

async def _send_telegram_report(token, recipient, pdf, filename, caption):
    import aiohttp

    data = aiohttp.FormData()
    data.add_field("chat_id", recipient)
    data.add_field("caption", caption)
    data.add_field("document", pdf, filename=filename, content_type="application/pdf")
    timeout = aiohttp.ClientTimeout(total=25)
    try:
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.post(
                f"https://api.telegram.org/bot{token}/sendDocument",
                data=data,
            ) as response:
                payload = await response.json(content_type=None)
                return response.status == 200 and isinstance(payload, dict) and payload.get("ok") is True
    except (aiohttp.ClientError, TimeoutError, ValueError):
        return False


def _send_email_report(recipient, subject, body, pdf, filename):
    import smtplib
    from email.message import EmailMessage

    host = os.environ.get("SMTP_HOST", "smtp.gmail.com")
    port = int(os.environ.get("SMTP_PORT", "465"))
    user = (os.environ.get("SMTP_USER") or "").strip()
    password = (os.environ.get("SMTP_PASSWORD") or "").strip()
    sender = (os.environ.get("SMTP_FROM") or user).strip()

    if not user or not password or not sender:
        return "not_configured"

    msg = EmailMessage()
    msg["From"] = sender
    msg["To"] = recipient
    msg["Subject"] = subject
    msg.set_content(body)
    msg.add_attachment(
        pdf,
        maintype="application",
        subtype="pdf",
        filename=filename,
    )

    try:
        if port == 465:
            with smtplib.SMTP_SSL(host, port, timeout=25) as smtp:
                smtp.login(user, password)
                smtp.send_message(msg)
        else:
            with smtplib.SMTP(host, port, timeout=25) as smtp:
                smtp.starttls()
                smtp.login(user, password)
                smtp.send_message(msg)
        return "sent"
    except Exception:
        logger.exception("Email report delivery failed for %s", recipient)
        return "failed"

def _record_report_delivery(session_factory, job, status, sent_at=None):
    from app.models.authority import AuthoritySettings

    with session_factory() as db:
        settings = db.get(AuthoritySettings, job["directorate_id"])
        if (settings and settings.report_enabled
                and settings.report_channel == job["channel"]
                and settings.report_recipient.strip() == job["recipient"]):
            settings.report_last_status = status
            if status == "sent" and sent_at is not None:
                settings.report_last_sent_at = sent_at
            db.commit()


async def run_scheduled_reports(session_factory, now=None):
    """Send due Telegram or Email PDFs once per configured interval."""
    now = now or datetime.now(timezone.utc)
    jobs = await asyncio.to_thread(_prepare_due_reports, session_factory, now)
    token = os.environ.get("BOT_TOKEN")
    sent = failed = 0
    for job in jobs:
        status = "not_configured"
        caption = f"تقرير الشكاوى الدوري — {job['complaint_count']} شكوى"

        if job["channel"] == "telegram":
            if token:
                try:
                    delivered = await _send_telegram_report(
                        token, job["recipient"], job["pdf"], job["filename"], caption,
                    )
                    status = "sent" if delivered else "failed"
                except Exception:
                    logger.warning(
                        "Scheduled Telegram report failed for authority %s",
                        job["directorate_id"],
                    )
                    status = "failed"
        elif job["channel"] == "email":
            status = await asyncio.to_thread(
                _send_email_report,
                job["recipient"],
                caption,
                f"مرفق {caption}.",
                job["pdf"],
                job["filename"],
            )

        await asyncio.to_thread(
            _record_report_delivery,
            session_factory,
            job,
            status,
            now if status == "sent" else None,
        )
        if status == "sent":
            sent += 1
        else:
            failed += 1
            logger.warning(
                "%s report %s for authority %s",
                job["channel"], status, job["directorate_id"],
            )
    return {"due": len(jobs), "sent": sent, "failed": failed}

# ---- backup ----
def build_backup_zip(engine, uploads_root="uploads"):
    """Full database + uploads archive. Global-only because the database holds every authority."""
    import tempfile
    from pathlib import Path
    from app.db.backup import create_backup

    with tempfile.TemporaryDirectory() as tmp:
        destination = create_backup(engine, root=Path(tmp), uploads=Path(uploads_root))
        if destination is None:
            raise HTTPException(409, "النسخ الاحتياطي يتطلب قاعدة SQLite مخزنة في ملف")
        out = BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
            for path in Path(destination).rglob("*"):
                if path.is_file():
                    archive.write(path, path.relative_to(destination).as_posix())
        return out.getvalue()