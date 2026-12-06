"""Excel and PDF exports for complaints (Arabic-capable, no external services)."""
from io import BytesIO
from pathlib import Path

FONT_PATH = Path(__file__).resolve().parents[2] / "static" / "fonts" / "NotoNaskhArabic-Regular.ttf"
FONT_NAME = "NotoNaskhArabic"

STATUS_AR = {"PENDING": "قيد الانتظار", "IN_PROGRESS": "قيد المعالجة",
             "RESOLVED": "تمت المعالجة", "REJECTED": "مرفوضة"}
PRIORITY_AR = {"LOW": "منخفضة", "MEDIUM": "متوسطة", "HIGH": "عالية", "URGENT": "عاجلة"}

HEADERS = ["الرقم", "رمز التتبع", "العنوان", "النوع", "الحالة", "الأولوية", "التقدم %",
           "عامة/خاصة", "الهيئة", "مؤرشفة", "تاريخ الإنشاء"]


def _value(item):
    return getattr(item, "value", item)


def complaint_row(c):
    directorate = getattr(c, "directorate", None)
    return [
        c.id, c.tracking_code, c.title, c.category,
        STATUS_AR.get(_value(c.status), str(_value(c.status))),
        PRIORITY_AR.get(_value(c.priority), str(_value(c.priority))),
        c.progress or 0,
        "عامة" if c.is_public else "خاصة",
        getattr(directorate, "name", "") or "",
        "نعم" if getattr(c, "is_archived", False) else "لا",
        c.created_at.strftime("%Y-%m-%d") if c.created_at else "",
    ]


def complaints_xlsx(complaints):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill

    wb = Workbook()
    ws = wb.active
    ws.title = "الشكاوى"
    ws.sheet_view.rightToLeft = True
    ws.append(HEADERS)
    for cell in ws[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="1F4E5F")
        cell.alignment = Alignment(horizontal="center")
    for c in complaints:
        row = complaint_row(c)
        # Prevent spreadsheet formula injection from user-entered text.
        row = ["'" + v if isinstance(v, str) and v[:1] in "=+-@" else v for v in row]
        ws.append(row)
    for column, width in zip("ABCDEFGHIJK", (8, 18, 40, 18, 16, 12, 10, 12, 24, 10, 14)):
        ws.dimensions  # keep openpyxl lazily initialised
        ws.column_dimensions[column].width = width
    ws.freeze_panes = "A2"
    out = BytesIO()
    wb.save(out)
    return out.getvalue()


def _register_font():
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    if FONT_NAME not in pdfmetrics.getRegisteredFontNames():
        if not FONT_PATH.is_file():
            raise RuntimeError("Arabic PDF font is missing: static/fonts/NotoNaskhArabic-Regular.ttf")
        pdfmetrics.registerFont(TTFont(FONT_NAME, str(FONT_PATH)))


def shape(text):
    import arabic_reshaper
    from bidi.algorithm import get_display

    return get_display(arabic_reshaper.reshape(str(text if text is not None else "")))


def _wrap(text, width, font_size, canvas_width_fn):
    words, lines, current = str(text or "").split(), [], ""
    for word in words:
        trial = f"{current} {word}".strip()
        if canvas_width_fn(shape(trial), FONT_NAME, font_size) <= width or not current:
            current = trial
        else:
            lines.append(current)
            current = word
    if current:
        lines.append(current)
    return lines or [""]


def simple_pdf(title, rows, footer=""):
    """Render a right-to-left PDF of (label, value) pairs; long values wrap."""
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfbase.pdfmetrics import stringWidth
    from reportlab.pdfgen import canvas

    _register_font()
    out = BytesIO()
    pdf = canvas.Canvas(out, pagesize=A4)
    width, height = A4
    margin, y = 40, height - 50

    def new_page():
        nonlocal y
        pdf.showPage()
        y = height - 50

    pdf.setFont(FONT_NAME, 18)
    pdf.drawRightString(width - margin, y, shape(title))
    y -= 32
    for label, value in rows:
        pdf.setFont(FONT_NAME, 11)
        lines = _wrap(value, width - 2 * margin - 120, 11, stringWidth)
        if y - 16 * len(lines) < 50:
            new_page()
            pdf.setFont(FONT_NAME, 11)
        pdf.setFillGray(0.35)
        pdf.drawRightString(width - margin, y, shape(label))
        pdf.setFillGray(0)
        for line in lines:
            pdf.drawRightString(width - margin - 120, y, shape(line))
            y -= 16
        y -= 4
    if footer:
        pdf.setFont(FONT_NAME, 9)
        pdf.setFillGray(0.4)
        pdf.drawRightString(width - margin, 30, shape(footer))
    pdf.save()
    return out.getvalue()


def complaints_pdf(complaints):
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.pdfbase.pdfmetrics import stringWidth
    from reportlab.pdfgen import canvas

    _register_font()
    out = BytesIO()
    page = landscape(A4)
    pdf = canvas.Canvas(out, pagesize=page)
    width, height = page
    columns = [("الرقم", 40), ("العنوان", 230), ("النوع", 100), ("الحالة", 90),
               ("الأولوية", 70), ("عامة/خاصة", 70), ("التاريخ", 70)]
    margin = 30

    def header(y):
        pdf.setFont(FONT_NAME, 10)
        x = width - margin
        for name, w in columns:
            pdf.drawRightString(x, y, shape(name))
            x -= w
        pdf.line(margin, y - 4, width - margin, y - 4)
        return y - 20

    pdf.setFont(FONT_NAME, 16)
    pdf.drawRightString(width - margin, height - 40, shape("سجل الشكاوى"))
    y = header(height - 70)
    for c in complaints:
        row = complaint_row(c)
        values = [row[0], row[2], row[3], row[4], row[5], row[7], row[10]]
        pdf.setFont(FONT_NAME, 9)
        x = width - margin
        for (name, w), value in zip(columns, values):
            text = str(value)
            while text and stringWidth(shape(text), FONT_NAME, 9) > w - 6:
                text = text[:-1]
            pdf.drawRightString(x, y, shape(text))
            x -= w
        y -= 16
        if y < 40:
            pdf.showPage()
            y = header(height - 40)
    pdf.save()
    return out.getvalue()


def complaint_detail_pdf(c, notes=()):
    directorate = getattr(c, "directorate", None)
    rows = [
        ("رمز التتبع", c.tracking_code), ("العنوان", c.title), ("النوع", c.category),
        ("الحالة", STATUS_AR.get(_value(c.status), str(_value(c.status)))),
        ("الأولوية", PRIORITY_AR.get(_value(c.priority), str(_value(c.priority)))),
        ("التقدم", f"{c.progress or 0}%"),
        ("الهيئة", getattr(directorate, "name", "") or ""),
        ("التفاصيل", c.details),
    ]
    if c.resolution_report:
        rows.append(("تقرير الحل", c.resolution_report))
    for note in notes:
        rows.append(("ملاحظة", note))
    return simple_pdf(f"شكوى رقم {c.id}", rows, footer=c.created_at.strftime("%Y-%m-%d") if c.created_at else "")


def statistics_pdf(data, employee_name=""):
    """Statistics report built from the same payload the dashboard shows."""
    filters = data["filters"]
    rows = [
        ("الموظف", employee_name),
        ("الفترة", f"{filters['start_date']} - {filters['end_date']}"),
        ("الهيئة", str(filters["directorate_id"] or "كل الهيئات ضمن الصلاحية")),
        ("إجمالي الشكاوى", str(data["total"])),
        ("نسبة الحل", f"{data['resolution_rate']}%"),
        ("متوسط التقدم", f"{data['average_progress']}%"),
    ]
    for key, count in data["counts_by_status"].items():
        rows.append(("الحالة: " + STATUS_AR.get(key, key), str(count)))
    for key, count in data["counts_by_priority"].items():
        rows.append(("الأولوية: " + PRIORITY_AR.get(key, key), str(count)))
    for item in data["counts_by_category"]:
        rows.append(("النوع: " + str(item["label"]), str(item["count"])))
    return simple_pdf("تقرير الإحصاءات", rows)