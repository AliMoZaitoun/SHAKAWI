"""Effective availability and session invalidation for authority trees."""
import re
from datetime import datetime, timezone

from app.models.access import Directorate
from app.models.user import Employee

_GUID = re.compile(r"[0-9a-f]{32}")
_INT = re.compile(r"[0-9]+")


def normalize_public_id(value):
    """Canonical 32-char hex form of a GUID, or None when it is not one.

    Accepts both the bare form and the hyphenated UUID form.
    """
    if value is None:
        return None
    text = str(value).strip().lower().replace("-", "")
    return text if _GUID.fullmatch(text) else None


def resolve_public_directorate(db, identifier):
    """Resolve a public authority identifier to a Directorate row.

    Public URLs and QR codes carry an opaque GUID (``public_id``); the integer
    primary key stays internal. A GUID is matched against ``public_id``. A
    plain number is still accepted as the legacy integer id so previously
    distributed links keep working. Returns ``None`` when not found.
    """
    if identifier is None:
        return None
    text = str(identifier).strip()
    if not text:
        return None
    public_id = normalize_public_id(text)
    if public_id is not None:
        return db.query(Directorate).filter(Directorate.public_id == public_id).first()
    if _INT.fullmatch(text):
        return db.get(Directorate, int(text))
    return None


def _as_utc(value):
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def subtree_ids(db, directorate_id):
    """Return an authority and all descendants, including currently disabled units."""
    rows = db.query(Directorate.id, Directorate.parent_id).all()
    children = {}
    for identifier, parent_id in rows:
        if parent_id is not None:
            children.setdefault(parent_id, []).append(identifier)
    found = set()
    pending = [directorate_id]
    while pending:
        identifier = pending.pop()
        if identifier in found:
            continue
        found.add(identifier)
        pending.extend(children.get(identifier, ()))
    return found


def directorate_available(db, directorate_id, *, now=None):
    """A unit accepts submissions only if it and every ancestor are enabled."""
    current = db.get(Directorate, directorate_id)
    if current is None:
        return False
    instant = _as_utc(now or datetime.now(timezone.utc))
    visited = set()
    while current is not None and current.id not in visited:
        visited.add(current.id)
        if not current.is_active:
            return False
        if current.parent_id is None:
            expires_at = _as_utc(current.access_expires_at)
            return expires_at is None or expires_at > instant
        current = db.get(Directorate, current.parent_id)
    return current is None and bool(visited)


def employee_authority_available(db, employee):
    if employee.directorate_id is None:
        return True
    return directorate_available(db, employee.directorate_id)


def invalidate_subtree_sessions(db, directorate_id):
    identifiers = subtree_ids(db, directorate_id)
    if not identifiers:
        return 0
    return db.query(Employee).filter(Employee.directorate_id.in_(identifiers)).update(
        {Employee.password_version: Employee.password_version + 1},
        synchronize_session=False,
    )


def available_subtree_ids(db, directorate_id):
    return {
        identifier for identifier in subtree_ids(db, directorate_id)
        if directorate_available(db, identifier)
    }