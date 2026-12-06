"""One per-language workbook for all UI phrases and dynamic system records."""
from io import BytesIO

from openpyxl import Workbook, load_workbook

from app.models.foundations import Language, UiTranslation
from app.services.translations import TRANSLATIONS
from app.services.ui_translation_catalog import english_ui_defaults, ui_text_catalog

HEADERS = ["entity", "id", "language", "name", "description", "location"]
MAX_ROWS = 5000
MAX_TRANSLATION_LENGTH = 4000


def export_template(db, language):
    """Export every translatable UI phrase and current record for one language."""
    wb = Workbook()
    ws = wb.active
    ws.title = "translations"
    ws.append(HEADERS)
    for entity, (parent, model, key) in TRANSLATIONS.items():
        for row in db.query(parent).all():
            identifier = row.code if entity == "permissions" else row.id
            existing = db.get(model, (identifier, language))
            ws.append([entity, identifier, language,
                       existing.name if existing else "",
                       existing.description if existing else "",
                       (getattr(existing, "location", "") if existing else "") if entity == "directorates" else ""])
    existing_ui = {row.source_text: row.translated_text
                   for row in db.query(UiTranslation).filter_by(language_code=language).all()}
    defaults = english_ui_defaults() if language == "en" else {}
    for source in ui_text_catalog():
        fallback = defaults.get(source, source if language == "ar" else "")
        ws.append(["ui", source, language, existing_ui.get(source, fallback), "", ""])
    out = BytesIO()
    wb.save(out)
    return out.getvalue()


def validate_import(db, content):
    """Validate the whole workbook before any write; UI and entity translations share one sheet."""
    errors, rows, seen, import_languages = [], [], set(), set()
    try:
        ws = load_workbook(BytesIO(content), read_only=True).active
    except Exception:
        return [], [{"row": 0, "error": "Invalid Excel workbook"}]
    data = list(ws.iter_rows(values_only=True))
    if not data or [str(c or "").strip() for c in data[0][:6]] != HEADERS:
        return [], [{"row": 1, "error": "Unexpected translation template headers"}]
    if len(data) - 1 > MAX_ROWS:
        return [], [{"row": 0, "error": "Workbook has too many rows"}]
    active = {item.code for item in db.query(Language).filter_by(is_active=True)}
    allowed_ui = set(ui_text_catalog())
    for number, raw in enumerate(data[1:], start=2):
        values = (list(raw) + [None] * 6)[:6]
        entity, identifier, language, name, description, location = values
        if not any(value not in (None, "") for value in raw):
            continue
        entity = str(entity or "").strip()
        language = str(language or "").strip()
        name = str(name or "").strip()
        if entity not in {*TRANSLATIONS, "ui"}:
            errors.append({"row": number, "error": "Unknown translation group"})
            continue
        if language not in active:
            errors.append({"row": number, "error": "Language is missing or inactive"})
            continue
        import_languages.add(language)
        if entity == "ui":
            ident = str(identifier or "").strip()
            if ident not in allowed_ui:
                errors.append({"row": number, "error": "UI phrase is not present in the current application source"})
                continue
            if not name:
                continue
            if len(name) > MAX_TRANSLATION_LENGTH:
                errors.append({"row": number, "error": "UI translation is too long"})
                continue
            marker = (entity, ident, language)
            if marker in seen:
                errors.append({"row": number, "error": "Duplicate phrase and language"})
                continue
            seen.add(marker)
            rows.append((entity, ident, language, name, "", ""))
            continue
        parent, model, key = TRANSLATIONS[entity]
        ident = str(identifier).strip() if identifier is not None else ""
        if entity != "permissions":
            if not ident.isdigit():
                errors.append({"row": number, "error": "Record id must be numeric"})
                continue
            ident = int(ident)
        if db.get(parent, ident) is None:
            errors.append({"row": number, "error": "Record does not exist"})
            continue
        if not name:
            continue
        if len(name) > (50 if entity == "complaint_types" else 150):
            errors.append({"row": number, "error": "Name is too long"})
            continue
        if (entity, ident, language) in seen:
            errors.append({"row": number, "error": "Duplicate record and language"})
            continue
        seen.add((entity, ident, language))
        rows.append((entity, ident, language, name, str(description or "").strip()[:4000],
                     str(location or "").strip()[:500]))
    if len(import_languages) > 1:
        errors.append({"row": 0, "error": "A workbook may contain translations for only one language"})
    return ([], errors) if errors else (rows, [])


def apply_import(db, rows):
    for entity, ident, language, name, description, location in rows:
        if entity == "ui":
            row = db.get(UiTranslation, (language, ident))
            if row is None:
                row = UiTranslation(language_code=language, source_text=ident, translated_text=name)
                db.add(row)
            else:
                row.translated_text = name
            continue
        parent, model, key = TRANSLATIONS[entity]
        row = db.get(model, (ident, language))
        if row is None:
            row = model(**{key: ident}, language_code=language)
            db.add(row)
        row.name, row.description = name, description
        if entity == "directorates":
            row.location = location
        if language == "ar":
            parent_row = db.get(parent, ident)
            parent_row.name, parent_row.description = name, description
    db.flush()
    return len(rows)
