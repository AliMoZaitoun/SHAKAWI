"""Shared complaint-type catalog, localization, and safe bootstrap defaults."""
from app.models.complaint import ComplaintType
from app.services.translations import localized


DEFAULT_COMPLAINT_TYPES = (
    ("roads", "طرق"),
    ("building_violations", "مخالفات بناء"),
    ("excavations", "حفريات"),
    ("road_opening", "فتح طرق"),
    ("service_outage", "انقطاع خدمة"),
    ("technical_issue", "عطل فني"),
    ("administrative_complaint", "شكوى إدارية"),
    ("other", "أخرى"),
)


def bootstrap_complaint_types(db):
    """Keep legacy shared labels, and seed an authority-owned catalog for each root."""
    from app.models.access import Directorate
    from app.models.foundations import ComplaintTypeTranslation

    for code, name in DEFAULT_COMPLAINT_TYPES:
        existing = db.query(ComplaintType).filter_by(code=code).first()
        if existing is None:
            db.add(ComplaintType(
                code=code, name=name, description="", sla_duration_minutes=None,
                is_active=True, is_system=(code == "other"),
            ))
        elif code == "other" and existing.directorate_id is None:
            existing.is_system = True
            existing.sla_duration_minutes = None
    db.flush()
    roots = db.query(Directorate).filter(Directorate.parent_id.is_(None)).order_by(Directorate.id).all()
    for root in roots:
        for code, default_name in DEFAULT_COMPLAINT_TYPES:
            scoped_code = f"{code}-authority-{root.id}"
            if db.query(ComplaintType).filter_by(code=scoped_code).first():
                continue
            legacy = db.query(ComplaintType).filter_by(code=code, directorate_id=None).first()
            scoped = ComplaintType(
                code=scoped_code,
                name=legacy.name if legacy else default_name,
                description=legacy.description if legacy else "",
                sla_duration_minutes=(None if code == "other" else (legacy.sla_duration_minutes if legacy else None)),
                is_active=True,
                is_system=(code == "other"),
                directorate_id=root.id,
                inherit_to_children=True,
            )
            db.add(scoped)
            db.flush()
            if legacy:
                for translation in db.query(ComplaintTypeTranslation).filter_by(complaint_type_id=legacy.id):
                    # Arabic is maintained from the legacy columns by the
                    # translation mirror event when the scoped row is added.
                    if translation.language_code == "ar":
                        continue
                    db.add(ComplaintTypeTranslation(
                        complaint_type_id=scoped.id, language_code=translation.language_code,
                        name=translation.name, description=translation.description,
                    ))
    db.flush()


def complaint_type_data(row, language=None):
    values = localized(row, language)
    return {
        "id": row.id,
        "code": row.code,
        "name": values["name"],
        "description": values["description"],
        "sla_duration_minutes": row.sla_duration_minutes,
        "sla_duration_days": (row.sla_duration_minutes // 1440) if row.sla_duration_minutes else None,
        "directorate_id": row.directorate_id,
        "inherit_to_children": row.inherit_to_children,
        "is_active": row.is_active,
        "is_system": row.is_system,
    }


def complaint_snapshot_data(complaint, language=None):
    if not complaint.complaint_type:
        return None
    data = complaint_type_data(complaint.complaint_type, language)
    # The estimate belongs to the complaint at submission time, so a later
    # catalog edit cannot silently change an existing citizen's expectation.
    data["sla_duration_minutes"] = complaint.sla_duration_minutes
    return data


def complaint_category_label(complaint, language=None):
    if complaint.complaint_type:
        return localized(complaint.complaint_type, language)["name"]
    return complaint.category
