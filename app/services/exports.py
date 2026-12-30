"""Excel and PDF exports for complaints (Arabic & English capable, no external services)."""
from datetime import datetime
from io import BytesIO
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parents[2]
FONT_PATH = BASE_DIR / "static" / "fonts" / "NotoNaskhArabic-Regular.ttf"
FONT_NAME = "NotoNaskhArabic"
IMAGES_DIR = BASE_DIR / "static" / "images"
DEFAULT_LOGO_PATH = IMAGES_DIR / "logo.png"

STATUS_AR = {
    "PENDING": "قيد الانتظار",
    "IN_PROGRESS": "قيد المعالجة",
    "RESOLVED": "تمت المعالجة",
    "REJECTED": "مرفوضة",
}
STATUS_EN = {
    "PENDING": "Pending",
    "IN_PROGRESS": "In Progress",
    "RESOLVED": "Resolved",
    "REJECTED": "Rejected",
}

PRIORITY_AR = {"LOW": "منخفضة", "MEDIUM": "متوسطة", "HIGH": "عالية", "URGENT": "عاجلة"}
PRIORITY_EN = {"LOW": "Low", "MEDIUM": "Medium", "HIGH": "High", "URGENT": "Urgent"}

HEADERS = [
    "الرقم", "رمز التتبع", "العنوان", "النوع", "الحالة", "الأولوية", "التقدم %",
    "عامة/خاصة", "الهيئة", "مؤرشفة", "تاريخ الإنشاء",
]


def _value(item):
    return getattr(item, "value", item)


def _is_en(lang):
    return str(lang or "ar").lower().startswith("en")


def _has_arabic(text):
    return any("\u0600" <= ch <= "\u06ff" or "\u0750" <= ch <= "\u077f" for ch in str(text))


def _label_status(key, lang="ar"):
    table = STATUS_EN if _is_en(lang) else STATUS_AR
    return table.get(key, str(key))


def _label_priority(key, lang="ar"):
    table = PRIORITY_EN if _is_en(lang) else PRIORITY_AR
    return table.get(key, str(key))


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

    raw = str(text if text is not None else "")
    if not raw or not _has_arabic(raw):
        return raw
    return get_display(arabic_reshaper.reshape(raw))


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


def _draw_aligned(pdf, text, x, y, is_rtl, align="start"):
    shaped = shape(text)
    if align == "center":
        pdf.drawCentredString(x, y, shaped)
    elif align == "end":
        if is_rtl:
            pdf.drawString(x, y, shaped)
        else:
            pdf.drawRightString(x, y, shaped)
    else:
        if is_rtl:
            pdf.drawRightString(x, y, shaped)
        else:
            pdf.drawString(x, y, shaped)


def _truncate(text, max_width, font_size, string_width_fn):
    val = str(text or "")
    if string_width_fn(shape(val), FONT_NAME, font_size) <= max_width:
        return val
    while len(val) > 1 and string_width_fn(shape(val + "…"), FONT_NAME, font_size) > max_width:
        val = val[:-1]
    return val + "…"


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


def complaints_pdf(complaints, title="سجل الشكاوى", subtitle=None, logo_path=None):
    """Branded, lightweight landscape A4 PDF table for complaints (RTL)."""
    from reportlab.lib.colors import HexColor
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.pdfbase.pdfmetrics import stringWidth
    from reportlab.pdfgen import canvas

    _register_font()

    brand = HexColor("#1F4E5F")
    accent = HexColor("#2E8B9E")
    zebra = HexColor("#F8FAFC")
    border = HexColor("#DCE4EC")
    ink = HexColor("#0F172A")
    muted = HexColor("#64748B")
    white = HexColor("#FFFFFF")

    status_styles = {
        "تمت المعالجة": (HexColor("#DCFCE7"), HexColor("#166534")),
        "قيد المعالجة": (HexColor("#FEF3C7"), HexColor("#92400E")),
        "قيد الانتظار": (HexColor("#E0F2FE"), HexColor("#075985")),
        "مرفوضة": (HexColor("#FEE2E2"), HexColor("#991B1B")),
    }
    priority_colors = {
        "عاجلة": HexColor("#DC2626"),
        "عالية": HexColor("#D97706"),
        "متوسطة": HexColor("#1F4E5F"),
        "منخفضة": HexColor("#059669"),
    }

    def trim(text, max_w, size):
        val = str(text or "")
        if stringWidth(shape(val), FONT_NAME, size) <= max_w:
            return val
        while len(val) > 1 and stringWidth(shape(val + "…"), FONT_NAME, size) > max_w:
            val = val[:-1]
        return val + "…"

    def find_logo():
        if logo_path:
            p = Path(logo_path)
            if p.is_file():
                return p
        images_dir = BASE_DIR / "static" / "images"
        if images_dir.is_dir():
            for name in ("logo.png", "logo.jpg", "logo.jpeg"):
                p = images_dir / name
                if p.is_file():
                    return p
            for pattern in ("*logo*.png", "*logo*.jpg", "*logo*.jpeg"):
                matches = sorted(images_dir.glob(pattern))
                if matches:
                    return matches[0]
        return None

    out = BytesIO()
    page = landscape(A4)
    pdf = canvas.Canvas(out, pagesize=page)
    width, height = page
    margin = 30
    table_w = width - 2 * margin  # ~782pt
    generated_at = datetime.now().strftime("%Y-%m-%d %H:%M")

    # Columns sum = 782pt (fills full landscape width cleanly)
    columns = [
        ("الرقم", 44),
        ("رمز التتبع", 96),
        ("العنوان", 214),
        ("التصنيف", 108),
        ("الحالة", 92),
        ("الأولوية", 70),
        ("النوع", 68),
        ("التاريخ", 90),
    ]
    row_h = 24
    header_h = 26
    page_num = 1
    logo_file = find_logo()

    def draw_banner(first_page=True):
        banner_h = 64 if first_page else 42
        banner_y = height - banner_h
        pdf.setFillColor(brand)
        pdf.rect(0, banner_y, width, banner_h, stroke=0, fill=1)
        pdf.setFillColor(accent)
        pdf.rect(0, banner_y - 3, width, 3, stroke=0, fill=1)

        if first_page:
            text_x = width - margin
            if logo_file:
                try:
                    logo_size = 38
                    lx = width - margin - logo_size
                    pdf.setFillColor(white)
                    pdf.roundRect(lx, height - 13 - logo_size, logo_size, logo_size, 6, stroke=0, fill=1)
                    pdf.drawImage(
                        str(logo_file),
                        lx + 3,
                        height - 13 - logo_size + 3,
                        width=logo_size - 6,
                        height=logo_size - 6,
                        preserveAspectRatio=True,
                        mask="auto",
                    )
                    text_x = lx - 12
                except Exception:
                    pass

            pdf.setFillColor(white)
            pdf.setFont(FONT_NAME, 16)
            pdf.drawRightString(text_x, height - 31, shape(title))

            sub = subtitle or f"عدد الشكاوى بالتقرير: {len(complaints)}"
            pdf.setFillColor(HexColor("#D2E9EE"))
            pdf.setFont(FONT_NAME, 9.5)
            pdf.drawRightString(text_x, height - 49, shape(sub))

            pdf.setFillColor(HexColor("#D2E9EE"))
            pdf.setFont(FONT_NAME, 9)
            pdf.drawString(margin, height - 37, shape(f"تاريخ التصدير: {generated_at}"))
        else:
            pdf.setFillColor(white)
            pdf.setFont(FONT_NAME, 12.5)
            pdf.drawRightString(width - margin, height - 27, shape(title))
            pdf.setFillColor(HexColor("#D2E9EE"))
            pdf.setFont(FONT_NAME, 9)
            pdf.drawString(margin, height - 27, shape(f"صفحة {page_num}"))

        return banner_y - 18

    def draw_table_header(top_y):
        pdf.setFillColor(brand)
        pdf.roundRect(margin, top_y - header_h, table_w, header_h, 4, stroke=0, fill=1)
        pdf.setFillColor(white)
        pdf.setFont(FONT_NAME, 9.5)
        x = width - margin
        for col_name, col_w in columns:
            pdf.drawCentredString(x - col_w / 2, top_y - 17, shape(col_name))
            x -= col_w
        return top_y - header_h

    def draw_footer():
        pdf.setStrokeColor(border)
        pdf.setLineWidth(0.6)
        pdf.line(margin, 32, width - margin, 32)
        pdf.setFont(FONT_NAME, 8.5)
        pdf.setFillColor(muted)
        pdf.drawRightString(width - margin, 19, shape(f"تاريخ التصدير: {generated_at}"))
        pdf.drawString(margin, 19, shape(f"صفحة {page_num}"))

    y = draw_banner(first_page=True)
    y = draw_table_header(y)

    if not complaints:
        pdf.setFillColor(muted)
        pdf.setFont(FONT_NAME, 11)
        pdf.drawCentredString(width / 2, y - 36, shape("لا توجد شكاوى ضمن نطاق هذا التقرير."))
    else:
        for index, c in enumerate(complaints):
            if y - row_h < 42:
                draw_footer()
                pdf.showPage()
                page_num += 1
                y = draw_banner(first_page=False)
                y = draw_table_header(y)

            row_top = y
            row_bottom = y - row_h

            # Zebra stripe background + subtle bottom border
            pdf.setFillColor(zebra if index % 2 == 1 else white)
            pdf.rect(margin, row_bottom, table_w, row_h, stroke=0, fill=1)
            pdf.setStrokeColor(border)
            pdf.setLineWidth(0.4)
            pdf.line(margin, row_bottom, width - margin, row_bottom)

            row = complaint_row(c)
            # ID, tracking_code, title, category, status, priority, visibility, date
            values = [row[0], row[1], row[2], row[3], row[4], row[5], row[7], row[10]]

            x = width - margin
            for col_idx, ((_, col_w), value) in enumerate(zip(columns, values)):
                center_x = x - col_w / 2
                text_y = row_bottom + 8.5

                if col_idx == 4:  # الحالة (badge ملوّن)
                    bg_c, fg_c = status_styles.get(str(value), (HexColor("#F1F5F9"), HexColor("#334155")))
                    pill_w = col_w - 12
                    pill_h = 15
                    pdf.setFillColor(bg_c)
                    pdf.roundRect(center_x - pill_w / 2, row_bottom + 4.5, pill_w, pill_h, 7, stroke=0, fill=1)
                    pdf.setFillColor(fg_c)
                    pdf.setFont(FONT_NAME, 8.2)
                    pdf.drawCentredString(center_x, row_bottom + 9, shape(trim(value, pill_w - 8, 8.2)))
                elif col_idx == 5:  # الأولوية ملوّنة
                    pdf.setFillColor(priority_colors.get(str(value), ink))
                    pdf.setFont(FONT_NAME, 8.8)
                    pdf.drawCentredString(center_x, text_y, shape(trim(value, col_w - 8, 8.8)))
                elif col_idx == 2:  # العنوان محاذاة لليمين
                    pdf.setFillColor(ink)
                    pdf.setFont(FONT_NAME, 8.8)
                    pdf.drawRightString(x - 6, text_y, shape(trim(value, col_w - 12, 8.8)))
                else:
                    pdf.setFillColor(muted if col_idx in (0, 1, 7) else ink)
                    pdf.setFont(FONT_NAME, 8.5)
                    pdf.drawCentredString(center_x, text_y, shape(trim(value, col_w - 8, 8.5)))

                x -= col_w

            y = row_bottom

    draw_footer()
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
    return simple_pdf(
        f"شكوى رقم {c.id}",
        rows,
        footer=c.created_at.strftime("%Y-%m-%d") if c.created_at else "",
    )


def statistics_pdf(data, employee_name="", lang="ar", logo_path=None, directorate_name=None):
    """Branded bilingual (Arabic RTL / English LTR) statistics PDF report."""
    from reportlab.lib.colors import HexColor
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfbase.pdfmetrics import stringWidth
    from reportlab.pdfgen import canvas

    _register_font()

    en = _is_en(lang)
    is_rtl = not en

    # Palette matching the app's brand teal
    brand = HexColor("#1F4E5F")
    brand_light = HexColor("#EBF3F5")
    accent = HexColor("#2E8B9E")
    surface = HexColor("#F8FAFC")
    border = HexColor("#DCE4EC")
    ink = HexColor("#0F172A")
    muted = HexColor("#64748B")
    track_bg = HexColor("#E2E8F0")
    white = HexColor("#FFFFFF")

    status_colors = {
        "PENDING": HexColor("#D97706"),
        "IN_PROGRESS": HexColor("#2563EB"),
        "RESOLVED": HexColor("#059669"),
        "REJECTED": HexColor("#DC2626"),
    }
    priority_colors = {
        "LOW": HexColor("#64748B"),
        "MEDIUM": HexColor("#2E8B9E"),
        "HIGH": HexColor("#D97706"),
        "URGENT": HexColor("#DC2626"),
    }

    t = {
        "eyebrow": "OFFICIAL PERFORMANCE REPORT" if en else "تقرير رسمي · لوحة الأداء",
        "title": "Complaints Statistics Report" if en else "تقرير إحصاءات الشكاوى",
        "subtitle": (
            "Actual figures within authorized scope, by submission date"
            if en
            else "أرقام فعلية ضمن نطاق الصلاحية، حسب تاريخ تقديم الشكوى"
        ),
        "employee": "Prepared by" if en else "إعداد الموظف",
        "period": "Reporting period" if en else "الفترة الزمنية",
        "directorate": "Directorate / Scope" if en else "الجهة / النطاق",
        "all_scope": "All authorized directorates" if en else "كل الهيئات ضمن الصلاحية",
        "total": "Total Complaints" if en else "إجمالي الشكاوى",
        "total_foot": "In selected period" if en else "ضمن الفترة المحددة",
        "resolution": "Resolution Rate" if en else "معدل الحل",
        "resolution_foot": "Of all complaints" if en else "من إجمالي الشكاوى",
        "progress": "Average Progress" if en else "متوسط التقدم",
        "progress_foot": "Average staff estimate" if en else "متوسط تقدير تقدم المعالجة",
        "by_status": "Complaints by Status" if en else "توزيع الشكاوى حسب الحالة",
        "by_priority": "Complaints by Priority" if en else "توزيع الشكاوى حسب الأولوية",
        "by_category": "Complaints by Category" if en else "توزيع الشكاوى حسب التصنيف",
        "no_data": "No data recorded for this period." if en else "لا توجد بيانات مسجّلة في هذه الفترة.",
        "generated": "Generated" if en else "تاريخ التصدير",
        "page": "Page" if en else "صفحة",
    }

    out = BytesIO()
    pdf = canvas.Canvas(out, pagesize=A4)
    width, height = A4
    margin = 36
    content_w = width - 2 * margin
    start_x = (width - margin) if is_rtl else margin
    end_x = margin if is_rtl else (width - margin)
    generated_at = datetime.now().strftime("%Y-%m-%d %H:%M")

    page_num = 1
    y = height - 28

    def draw_footer():
        pdf.setStrokeColor(border)
        pdf.setLineWidth(0.7)
        pdf.line(margin, 38, width - margin, 38)
        pdf.setFont(FONT_NAME, 8.5)
        pdf.setFillColor(muted)
        _draw_aligned(pdf, f"{t['generated']}: {generated_at}", start_x, 24, is_rtl, align="start")
        _draw_aligned(pdf, f"{t['page']} {page_num}", end_x, 24, is_rtl, align="end")

    def draw_logo(x, top_y, size=44):
        candidate = Path(logo_path) if logo_path else DEFAULT_LOGO_PATH
        if candidate.is_file():
            try:
                pdf.setFillColor(white)
                pdf.roundRect(x, top_y - size, size, size, 8, stroke=0, fill=1)
                pdf.drawImage(
                    str(candidate),
                    x + 4,
                    top_y - size + 4,
                    width=size - 8,
                    height=size - 8,
                    preserveAspectRatio=True,
                    mask="auto",
                )
                return True
            except Exception:
                return False
        # Clean fallback monogram badge if no logo image exists yet
        pdf.setFillColor(HexColor("#2B6A80"))
        pdf.roundRect(x, top_y - size, size, size, 8, stroke=0, fill=1)
        pdf.setFillColor(white)
        pdf.setFont(FONT_NAME, 18)
        pdf.drawCentredString(x + size / 2, top_y - size / 2 - 6, shape("ش" if is_rtl else "S"))
        return True

    def draw_header(first_page=True):
        nonlocal y
        banner_h = 84 if first_page else 52
        banner_y = height - banner_h
        pdf.setFillColor(brand)
        pdf.rect(0, banner_y, width, banner_h, stroke=0, fill=1)
        # Subtle accent strip along the bottom edge of the header
        pdf.setFillColor(accent)
        pdf.rect(0, banner_y - 3, width, 3, stroke=0, fill=1)

        if first_page:
            logo_size = 46
            logo_x = (width - margin - logo_size) if is_rtl else margin
            draw_logo(logo_x, height - 19, size=logo_size)
            text_x = (logo_x - 14) if is_rtl else (logo_x + logo_size + 14)

            pdf.setFillColor(HexColor("#BFE3EB"))
            pdf.setFont(FONT_NAME, 8.5)
            _draw_aligned(pdf, t["eyebrow"], text_x, height - 30, is_rtl)

            pdf.setFillColor(white)
            pdf.setFont(FONT_NAME, 18)
            _draw_aligned(pdf, t["title"], text_x, height - 53, is_rtl)

            pdf.setFillColor(HexColor("#DCEEF2"))
            pdf.setFont(FONT_NAME, 9.5)
            _draw_aligned(pdf, t["subtitle"], text_x, height - 70, is_rtl)
            y = banner_y - 20
        else:
            pdf.setFillColor(white)
            pdf.setFont(FONT_NAME, 13)
            _draw_aligned(pdf, t["title"], start_x, height - 32, is_rtl)
            filters = data.get("filters", {})
            period_str = f"{filters.get('start_date', '')} – {filters.get('end_date', '')}"
            pdf.setFillColor(HexColor("#DCEEF2"))
            pdf.setFont(FONT_NAME, 9)
            _draw_aligned(pdf, period_str, end_x, height - 32, is_rtl, align="end")
            y = banner_y - 18

    def ensure_space(needed):
        nonlocal page_num
        if y - needed < 52:
            draw_footer()
            pdf.showPage()
            page_num += 1
            draw_header(first_page=False)

    def draw_section_title(title_text):
        ensure_space(48)
        pdf.setFillColor(accent)
        bar_w = 4
        bar_x = (width - margin - bar_w) if is_rtl else margin
        pdf.rect(bar_x, y - 14, bar_w, 16, stroke=0, fill=1)
        pdf.setFillColor(ink)
        pdf.setFont(FONT_NAME, 12.5)
        tx = (bar_x - 8) if is_rtl else (bar_x + bar_w + 8)
        _draw_aligned(pdf, title_text, tx, y - 11, is_rtl)
        pdf.setStrokeColor(border)
        pdf.setLineWidth(0.6)
        pdf.line(margin, y - 20, width - margin, y - 20)

    def draw_bar_section(title_text, items, color_resolver=None):
        """items: list of (label, count, color_key)"""
        nonlocal y
        ensure_space(70)
        draw_section_title(title_text)
        y -= 30

        if not items:
            pdf.setFont(FONT_NAME, 10)
            pdf.setFillColor(muted)
            _draw_aligned(pdf, t["no_data"], start_x, y, is_rtl)
            y -= 26
            return

        total_ref = max(data.get("total") or 0, max((c for _, c, _ in items), default=0), 1)
        max_val = max((c for _, c, _ in items), default=1) or 1

        label_w = 150
        value_w = 78
        gap = 12
        bar_area_w = content_w - label_w - value_w - 2 * gap
        row_h = 22

        for label_text, count, color_key in items:
            ensure_space(row_h + 8)
            pct = (count / total_ref) * 100
            bar_color = color_resolver(color_key) if color_resolver else accent

            # Row label
            pdf.setFont(FONT_NAME, 10)
            pdf.setFillColor(ink)
            trimmed_label = _truncate(label_text, label_w - 4, 10, stringWidth)
            _draw_aligned(pdf, trimmed_label, start_x, y - 2, is_rtl)

            # Bar background track
            if is_rtl:
                bar_x = margin + value_w + gap
            else:
                bar_x = margin + label_w + gap
            bar_y = y - 5
            bar_h = 10
            pdf.setFillColor(track_bg)
            pdf.roundRect(bar_x, bar_y, bar_area_w, bar_h, 4, stroke=0, fill=1)

            # Filled bar
            fill_w = max(4, (count / max_val) * bar_area_w) if count > 0 else 0
            if fill_w > 0:
                fill_x = (bar_x + bar_area_w - fill_w) if is_rtl else bar_x
                pdf.setFillColor(bar_color)
                pdf.roundRect(fill_x, bar_y, fill_w, bar_h, 4, stroke=0, fill=1)

            # Count & percentage
            pdf.setFont(FONT_NAME, 9.5)
            pdf.setFillColor(muted)
            val_text = f"{count}  ({pct:.0f}%)"
            _draw_aligned(pdf, val_text, end_x, y - 2, is_rtl, align="end")

            y -= row_h

        y -= 14

    # --- Render Page 1 ---
    draw_header(first_page=True)

    # Metadata strip
    filters = data.get("filters", {})
    dir_display = (
        directorate_name
        or (str(filters["directorate_id"]) if filters.get("directorate_id") else t["all_scope"])
    )
    meta_items = [
        (t["period"], f"{filters.get('start_date', '')} – {filters.get('end_date', '')}"),
        (t["directorate"], dir_display),
        (t["employee"], employee_name or "—"),
    ]
    meta_h = 46
    pdf.setFillColor(surface)
    pdf.setStrokeColor(border)
    pdf.setLineWidth(0.8)
    pdf.roundRect(margin, y - meta_h, content_w, meta_h, 8, stroke=1, fill=1)

    col_w = content_w / 3
    for i, (m_label, m_val) in enumerate(meta_items):
        idx = (2 - i) if is_rtl else i
        cx = margin + idx * col_w
        inner_x = (cx + col_w - 14) if is_rtl else (cx + 14)
        pdf.setFont(FONT_NAME, 8.5)
        pdf.setFillColor(muted)
        _draw_aligned(pdf, m_label, inner_x, y - 16, is_rtl)
        pdf.setFont(FONT_NAME, 10)
        pdf.setFillColor(ink)
        _draw_aligned(pdf, _truncate(m_val, col_w - 24, 10, stringWidth), inner_x, y - 34, is_rtl)
        if i < 2:
            div_x = margin + (i + 1) * col_w
            pdf.setStrokeColor(border)
            pdf.line(div_x, y - 10, div_x, y - meta_h + 10)
    y -= meta_h + 18

    # 3 KPI Summary Cards
    cards = [
        (t["total"], str(data.get("total", 0)), t["total_foot"], True),
        (t["resolution"], f"{data.get('resolution_rate', 0)}%", t["resolution_foot"], False),
        (t["progress"], f"{data.get('average_progress', 0)}%", t["progress_foot"], False),
    ]
    card_gap = 12
    card_w = (content_w - 2 * card_gap) / 3
    card_h = 80
    for i, (c_title, c_value, c_foot, is_primary) in enumerate(cards):
        idx = (2 - i) if is_rtl else i
        cx = margin + idx * (card_w + card_gap)
        cy = y - card_h

        pdf.setFillColor(brand if is_primary else white)
        pdf.setStrokeColor(brand if is_primary else border)
        pdf.setLineWidth(0.9)
        pdf.roundRect(cx, cy, card_w, card_h, 10, stroke=1, fill=1)

        if not is_primary:
            pdf.setFillColor(accent)
            pdf.rect(cx + 10, y - 4, card_w - 20, 3, stroke=0, fill=1)

        text_x = (cx + card_w - 14) if is_rtl else (cx + 14)
        pdf.setFont(FONT_NAME, 9.5)
        pdf.setFillColor(HexColor("#D2E9EE") if is_primary else muted)
        _draw_aligned(pdf, c_title, text_x, y - 22, is_rtl)

        pdf.setFont(FONT_NAME, 22)
        pdf.setFillColor(white if is_primary else brand)
        _draw_aligned(pdf, c_value, text_x, y - 50, is_rtl)

        pdf.setFont(FONT_NAME, 8.5)
        pdf.setFillColor(HexColor("#BFE3EB") if is_primary else muted)
        _draw_aligned(pdf, c_foot, text_x, y - 68, is_rtl)
    y -= card_h + 24

    # Breakdowns with horizontal bars
    status_items = [
        (_label_status(k, lang), v, k) for k, v in (data.get("counts_by_status") or {}).items()
    ]
    draw_bar_section(
        t["by_status"],
        status_items,
        color_resolver=lambda k: status_colors.get(k, accent),
    )

    priority_items = [
        (_label_priority(k, lang), v, k) for k, v in (data.get("counts_by_priority") or {}).items()
    ]
    draw_bar_section(
        t["by_priority"],
        priority_items,
        color_resolver=lambda k: priority_colors.get(k, accent),
    )

    category_items = [
        (str(item.get("label", "")), item.get("count", 0), None)
        for item in (data.get("counts_by_category") or [])
    ]
    draw_bar_section(t["by_category"], category_items)

    # Subtle note box at bottom if room permits
    if data.get("definitions"):
        ensure_space(60)
        note_lines = []
        for k, v in data["definitions"].items():
            if not en:
                note_lines.append(f"• {v}")
        if note_lines:
            box_h = 18 + 14 * len(note_lines)
            pdf.setFillColor(brand_light)
            pdf.setStrokeColor(border)
            pdf.roundRect(margin, y - box_h, content_w, box_h, 8, stroke=1, fill=1)
            pdf.setFont(FONT_NAME, 8.5)
            pdf.setFillColor(muted)
            ny = y - 16
            for nl in note_lines:
                _draw_aligned(pdf, _truncate(nl, content_w - 24, 8.5, stringWidth), start_x - (10 if is_rtl else -10), ny, is_rtl)
                ny -= 14

    draw_footer()
    pdf.save()
    return out.getvalue()

def _load_logo(logo_path=None, max_w_pt=62, max_h_pt=62):
    from reportlab.platypus import Image as RLImage

    path = Path(logo_path) if logo_path else None
    if not path or not path.is_file():
        if DEFAULT_LOGO_PATH.is_file():
            path = DEFAULT_LOGO_PATH
        elif IMAGES_DIR.is_dir():
            for ext in ("*logo*.png", "*logo*.jpg", "*logo*.jpeg", "*.png", "*.jpg", "*.jpeg"):
                found = sorted(IMAGES_DIR.glob(ext))
                if found:
                    path = found[0]
                    break
    if not path or not path.is_file():
        return None
    try:
        from PIL import Image as PILImage
        with PILImage.open(path) as im:
            w, h = im.size
        if not w or not h:
            return None
        ratio = min(max_w_pt / w, max_h_pt / h)
        return RLImage(str(path), width=w * ratio, height=h * ratio)
    except Exception:
        return None


def complaint_statement_pdf(
    complaint,
    *,
    sections=None,
    lang="ar",
    title=None,
    entity_name="",
    directorate_name="",
    country_name="",
    system_name="",
    exporter_name="",
    exporter_role="",
    attachments=None,
    public_notes=None,
    logo_path=None,
    category_label="",
    include_citizen_contact=False,
) -> bytes:
    from html import escape
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import (
        HRFlowable,
        Paragraph,
        SimpleDocTemplate,
        Spacer,
        Table,
        TableStyle,
    )

    _register_font()

    is_ar = not _is_en(lang)
    align = 2 if is_ar else 0
    brand = colors.HexColor("#1F4E5F")
    muted = colors.HexColor("#64748B")
    soft_bg = colors.HexColor("#F1F5F9")
    border_c = colors.HexColor("#CBD5E1")

    def txt(val):
        s = "" if val is None else str(val).strip()
        if not s:
            return ""
        return escape(shape(s) if is_ar else s)

    default_sections = [
        "tracking_code", "title", "details", "directorate",
        "category", "created_at", "status", "progress",
        "resolution_report", "public_updates",
    ]
    active = set(sections if sections is not None else default_sections)
    if not include_citizen_contact:
        active.discard("citizen_contact")

    now = datetime.now()
    tail = "".join(c for c in (complaint.tracking_code or "") if c.isalnum())[-6:].upper() or "000000"
    export_no = f"{'ص' if is_ar else 'OUT'}-{now.strftime('%Y%m%d-%H%M')}-{tail}"
    doc_title = title or ("إفادة متابعة شكوى" if is_ar else "Complaint Follow-up Statement")

    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        rightMargin=15 * mm,
        leftMargin=15 * mm,
        topMargin=14 * mm,
        bottomMargin=16 * mm,
        title=doc_title,
    )

    s_title = ParagraphStyle("s_title", fontName=FONT_NAME, fontSize=15, leading=21, alignment=1, textColor=brand)
    s_h2 = ParagraphStyle("s_h2", fontName=FONT_NAME, fontSize=11, leading=16, alignment=align, textColor=brand, spaceBefore=8, spaceAfter=4)
    s_body = ParagraphStyle("s_body", fontName=FONT_NAME, fontSize=9.5, leading=15, alignment=align, textColor=colors.HexColor("#1E293B"))
    s_label = ParagraphStyle("s_label", fontName=FONT_NAME, fontSize=9, leading=14, alignment=align, textColor=brand)
    s_meta = ParagraphStyle("s_meta", fontName=FONT_NAME, fontSize=8.5, leading=13, alignment=0 if is_ar else 2, textColor=muted)
    s_small = ParagraphStyle("s_small", fontName=FONT_NAME, fontSize=8, leading=12, alignment=align, textColor=muted)

    story = []

    logo = _load_logo(logo_path)
    identity_lines = [
        x for x in (
            country_name,
            entity_name,
            directorate_name,
            system_name or ("نظام الشكاوى الإلكتروني" if is_ar else "Complaints System"),
        ) if x
    ]
    id_para = Paragraph("<br/>".join(txt(line) for line in identity_lines), s_body)
    meta_para = Paragraph(
        f"{txt('للاستخدام الرسمي' if is_ar else 'Official Use')}<br/>{escape(export_no)}<br/>{now.strftime('%Y-%m-%d %H:%M')}",
        s_meta,
    )

    if is_ar:
        head_row = [meta_para, id_para, logo or ""]
        head_widths = [45 * mm, 107 * mm, 28 * mm]
    else:
        head_row = [logo or "", id_para, meta_para]
        head_widths = [28 * mm, 107 * mm, 45 * mm]

    header_tbl = Table([head_row], colWidths=head_widths)
    header_tbl.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("ALIGN", (2 if is_ar else 0, 0), (2 if is_ar else 0, 0), "CENTER"),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
    ]))
    story.append(header_tbl)
    story.append(Spacer(1, 3 * mm))
    story.append(HRFlowable(width="100%", thickness=1.5, color=brand))
    story.append(Spacer(1, 4 * mm))

    story.append(Paragraph(txt(doc_title), s_title))
    story.append(Paragraph(
        txt(f"الموضوع: متابعة الشكوى رقم {complaint.tracking_code}" if is_ar else f"Subject: Complaint #{complaint.tracking_code}"),
        ParagraphStyle("subj", fontName=FONT_NAME, fontSize=9.5, leading=14, alignment=1, textColor=muted),
    ))
    story.append(Spacer(1, 4 * mm))

    created_str = complaint.created_at.strftime("%Y-%m-%d %H:%M") if getattr(complaint, "created_at", None) else "-"
    progress_val = max(0, min(100, int(getattr(complaint, "progress", 0) or 0)))
    status_key = _value(complaint.status)

    field_defs = [
        ("tracking_code", "رمز المتابعة" if is_ar else "Tracking code", complaint.tracking_code or "-"),
        ("title", "عنوان الشكوى" if is_ar else "Title", complaint.title or "-"),
        ("directorate", "الجهة المختصة" if is_ar else "Directorate", directorate_name or "-"),
        ("category", "التصنيف" if is_ar else "Category", category_label or getattr(complaint, "category", "") or "-"),
        ("created_at", "تاريخ التقديم" if is_ar else "Submitted at", created_str),
        ("status", "الحالة" if is_ar else "Status", _label_status(status_key, lang)),
        ("progress", "تقدم المعالجة" if is_ar else "Progress", f"{progress_val}%"),
    ]
    rows = []
    for key, label, value in field_defs:
        if key not in active:
            continue
        p_lbl = Paragraph(txt(label), s_label)
        p_val = Paragraph(txt(value), s_body)
        rows.append([p_val, p_lbl] if is_ar else [p_lbl, p_val])

    if rows:
        story.append(Paragraph(txt("بيانات الشكوى" if is_ar else "Complaint Details"), s_h2))
        col_w = [132 * mm, 48 * mm] if is_ar else [48 * mm, 132 * mm]
        tbl = Table(rows, colWidths=col_w, repeatRows=0)
        tbl.setStyle(TableStyle([
            ("GRID", (0, 0), (-1, -1), 0.5, border_c),
            ("BACKGROUND", (1 if is_ar else 0, 0), (1 if is_ar else 0, -1), soft_bg),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("TOPPADDING", (0, 0), (-1, -1), 5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ("LEFTPADDING", (0, 0), (-1, -1), 7),
            ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ]))
        story.append(tbl)
        story.append(Spacer(1, 3 * mm))

    empty_txt = "لا يوجد" if is_ar else "None"
    if "details" in active:
        story.append(Paragraph(txt("تفاصيل الشكوى" if is_ar else "Details"), s_h2))
        story.append(Paragraph(txt(getattr(complaint, "details", "") or empty_txt), s_body))

    if "resolution_report" in active:
        story.append(Paragraph(txt("تقرير المعالجة" if is_ar else "Resolution Report"), s_h2))
        story.append(Paragraph(txt(getattr(complaint, "resolution_report", "") or empty_txt), s_body))

    if "public_updates" in active:
        story.append(Paragraph(txt("التحديثات العامة" if is_ar else "Public Updates"), s_h2))
        notes = public_notes or []
        if not notes:
            story.append(Paragraph(txt(empty_txt), s_small))
        else:
            for n in notes:
                body = n.get("note", "") if isinstance(n, dict) else getattr(n, "note", "")
                ts = n.get("created_at", "") if isinstance(n, dict) else getattr(n, "created_at", "")
                ts_str = ts.strftime("%Y-%m-%d %H:%M") if hasattr(ts, "strftime") else str(ts or "")
                story.append(Paragraph(txt(body) + (f"<br/><font size='7.5' color='#64748B'>{escape(ts_str)}</font>" if ts_str else ""), s_body))
                story.append(Spacer(1, 1.5 * mm))

    if "citizen_contact" in active and getattr(complaint, "citizen", None):
        cit = complaint.citizen
        full_name = " ".join(p for p in (getattr(cit, "first_name", ""), getattr(cit, "last_name", "")) if p)
        story.append(Paragraph(txt("بيانات التواصل" if is_ar else "Contact Info"), s_h2))
        story.append(Paragraph(txt(f"{'الاسم' if is_ar else 'Name'}: {full_name or empty_txt}   |   {'الهاتف' if is_ar else 'Phone'}: {getattr(cit, 'phone', '') or empty_txt}"), s_body))

    story.append(Paragraph(txt("المرفقات" if is_ar else "Attachments"), s_h2))
    att_names = [a for a in (attachments or []) if a]
    if not att_names:
        story.append(Paragraph(txt("لا يوجد مرفقات" if is_ar else "No attachments"), s_small))
    else:
        for i, name in enumerate(att_names, 1):
            story.append(Paragraph(f"{i}. {txt(name)}", s_body))
    story.append(Paragraph(
        txt("أسماء المرفقات للعلم فقط، والملفات نفسها غير مضمّنة في هذه النسخة." if is_ar else "Attachment names are listed for reference only; files are not embedded."),
        s_small,
    ))

    story.append(Spacer(1, 8 * mm))
    sign_left = Paragraph(txt("التوقيع" if is_ar else "Signature") + "<br/><br/>____________________", s_small)
    sign_right = Paragraph(txt(f"المُعد: {exporter_name or '-'}" if is_ar else f"Prepared by: {exporter_name or '-'}") + (f"<br/>{txt(exporter_role)}" if exporter_role else ""), s_body)
    sign_tbl = Table([[sign_left, sign_right] if is_ar else [sign_right, sign_left]], colWidths=[90 * mm, 90 * mm])
    sign_tbl.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP")]))
    story.append(sign_tbl)

    story.append(Spacer(1, 6 * mm))
    story.append(HRFlowable(width="100%", thickness=0.5, color=border_c))
    story.append(Paragraph(
        txt("أُخرجت هذه الإفادة آلياً من النظام للعلم بمتابعة الشكوى (نسخة غير مختومة)." if is_ar else "Auto-generated follow-up statement (unstamped copy)."),
        s_small,
    ))

    def _draw_footer(canvas, d):
        canvas.saveState()
        canvas.setFont(FONT_NAME, 7.5)
        canvas.setFillColor(muted)
        canvas.drawCentredString(A4[0] / 2, 9 * mm, f"{export_no}  |  {canvas.getPageNumber()}")
        canvas.restoreState()

    doc.build(story, onFirstPage=_draw_footer, onLaterPages=_draw_footer)
    pdf_bytes = buf.getvalue()
    buf.close()
    return pdf_bytes