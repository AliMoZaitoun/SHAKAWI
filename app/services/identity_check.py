"""Automatic check of an uploaded Syrian ID card photo.

Local OCR only (Tesseract with the Arabic language pack); the photo never leaves the server.
The check cannot prove a card is genuine. It does two things:
  1. rejects photos that do not look like a Syrian national ID card;
  2. compares first name, last name and national number with what the citizen typed and
     flags differences for the employee. A mismatch never blocks the complaint.
When Tesseract is not installed the status is "unchecked" and nothing is rejected.
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
from dataclasses import dataclass, field
from difflib import SequenceMatcher
from pathlib import Path

from app.models.identity_check import IdentityCheck  # noqa: F401  (registers the table)

_TASHKEEL = re.compile(r"[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]")
_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")

# Words printed on every Syrian ID card (normalised form). Each group counts once.
_CARD_MARKERS = [
    ("الجمهوريه", "العربيه", "السوريه"),
    ("وزاره", "الداخليه"),
    ("بطاقه", "شخصيه"),
    ("الاسم",),
    ("النسبه", "النسبة"),
    ("الاب",),
    ("الام",),
    ("الولاده", "الولادة"),
    ("الرقم", "الوطني"),
]
_LABEL_WORDS = {
    "الجمهوريه", "العربيه", "السوريه", "وزاره", "الداخليه", "بطاقه", "شخصيه", "الاسم",
    "النسبه", "اسم", "الاب", "و", "نسبه", "الام", "محل", "تاريخ", "الولاده", "الرقم", "الوطني",
}
MIN_MARKERS = 3
NAME_SIMILARITY = 0.8


def normalize_arabic(text: str) -> str:
    text = _TASHKEEL.sub("", text or "")
    for src, dst in (("أ", "ا"), ("إ", "ا"), ("آ", "ا"), ("ٱ", "ا"), ("ى", "ي"), ("ة", "ه"),
                     ("ؤ", "و"), ("ئ", "ي")):
        text = text.replace(src, dst)
    return re.sub(r"\s+", " ", text).strip()


def digits_only(text: str) -> str:
    return re.sub(r"\D", "", (text or "").translate(_DIGITS))


def card_marker_count(text: str) -> int:
    norm = normalize_arabic(text)
    return sum(1 for group in _CARD_MARKERS if any(word in norm for word in group))


def looks_like_syrian_id(text: str) -> bool:
    return card_marker_count(text) >= MIN_MARKERS


def _tokens(text: str) -> list[str]:
    cleaned = re.sub(r"[^\w\s]", " ", normalize_arabic(text))
    return [t for t in cleaned.split() if t and not t.isdigit()]


def _similar(a: str, b: str) -> bool:
    a, b = normalize_arabic(a), normalize_arabic(b)
    return bool(a) and bool(b) and SequenceMatcher(None, a, b).ratio() >= NAME_SIMILARITY


def _labelled_value(text: str, label_words: tuple[str, ...]) -> str:
    for line in text.splitlines():
        norm = normalize_arabic(line)
        if any(label in norm for label in label_words):
            rest = re.sub(r"^.*?(?:%s)" % "|".join(label_words), "", norm, count=1)
            words = [w for w in re.sub(r"[^\w\s]", " ", rest).split() if w not in _LABEL_WORDS]
            if words:
                return " ".join(words)
    return ""


def name_in_text(entered: str, text: str, label_words: tuple[str, ...]) -> bool:
    """True when the typed name matches the labelled value or any word read from the card."""
    entered_tokens = _tokens(entered)
    if not entered_tokens:
        return False
    labelled = _labelled_value(text, label_words)
    pool = _tokens(labelled) if labelled else []
    pool_all = [t for t in _tokens(text) if t not in _LABEL_WORDS]
    candidates = pool or pool_all
    return all(any(_similar(tok, cand) for cand in candidates) for tok in entered_tokens)


def national_id_in_text(entered: str, text: str) -> bool:
    wanted = digits_only(entered)
    if len(wanted) < 5:
        return False
    stream = digits_only(text)
    if wanted in stream:
        return True
    # OCR often confuses a digit: accept a window with at most one wrong digit.
    for i in range(len(stream) - len(wanted) + 1):
        if sum(x != y for x, y in zip(stream[i:i + len(wanted)], wanted)) <= 1:
            return True
    return False


@dataclass
class IdentityResult:
    status: str  # verified | review | unchecked | rejected
    first_name_match: bool | None = None
    last_name_match: bool | None = None
    national_id_match: bool | None = None
    reasons: list[str] = field(default_factory=list)

    @property
    def message(self) -> str:
        return "؛ ".join(self.reasons)


def evaluate(text: str, first_name: str, last_name: str, national_id: str) -> IdentityResult:
    """Pure decision logic over OCR text (testable without Tesseract)."""
    if not looks_like_syrian_id(text):
        return IdentityResult(
            "rejected",
            reasons=["الصورة لا تبدو بطاقة شخصية سورية. صوّر الوجه الأمامي للبطاقة بوضوح وإضاءة جيدة وأعد الرفع"],
        )
    first = name_in_text(first_name, text, ("الاسم",))
    last = name_in_text(last_name, text, ("النسبه",))
    nid = national_id_in_text(national_id, text)
    reasons = []
    if not first:
        reasons.append("الاسم المدخل لا يطابق الاسم في الصورة")
    if not last:
        reasons.append("الكنية المدخلة لا تطابق النسبة في الصورة")
    if not nid:
        reasons.append("الرقم الوطني المدخل لا يطابق الرقم في الصورة")
    return IdentityResult("verified" if not reasons else "review", first, last, nid, reasons)


def find_tesseract() -> str | None:
    candidates = [
        os.environ.get("TESSERACT_CMD", ""),
        shutil.which("tesseract") or "",
        r"C:\Program Files\Tesseract-OCR\tesseract.exe",
        r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe",
    ]
    return next((c for c in candidates if c and Path(c).exists()), None)


def read_text(image_path: str | Path) -> str | None:
    """OCR the image locally. Returns None when Tesseract (or its Arabic data) is unavailable."""
    exe = find_tesseract()
    if not exe:
        return None
    from PIL import Image, ImageOps

    with Image.open(image_path) as img:
        img = ImageOps.exif_transpose(img).convert("L")
        scale = 1800 / max(img.size) if max(img.size) < 1800 else 1
        if scale > 1:
            img = img.resize((int(img.width * scale), int(img.height * scale)), Image.LANCZOS)
        img = ImageOps.autocontrast(img)
        with tempfile.TemporaryDirectory() as tmp:
            prepared = Path(tmp) / "id.png"
            img.save(prepared)
            # Digits print in the national-number line, so run Arabic and Arabic+English passes.
            outputs = []
            for lang in ("ara", "ara+eng"):
                try:
                    run = subprocess.run(
                        [exe, str(prepared), "stdout", "-l", lang, "--psm", "6"],
                        capture_output=True, timeout=60,
                    )
                except (OSError, subprocess.TimeoutExpired):
                    continue
                if run.returncode == 0:
                    outputs.append(run.stdout.decode("utf-8", "ignore"))
                elif lang == "ara":
                    return None  # Arabic language data missing
            return "\n".join(outputs) if outputs else None


def check_image(image_path: str | Path, first_name: str, last_name: str, national_id: str) -> IdentityResult:
    text = read_text(image_path)
    if text is None:
        return IdentityResult(
            "unchecked",
            reasons=["لم يُجرَ التحقق الآلي من الصورة لأن أداة قراءة النص (Tesseract) غير مثبتة على الخادم"],
        )
    return evaluate(text, first_name, last_name, national_id)


def save_result(db, citizen_id: int, result: IdentityResult) -> None:
    row = db.get(IdentityCheck, citizen_id) or IdentityCheck(citizen_id=citizen_id)
    row.status = result.status
    row.first_name_match = result.first_name_match
    row.last_name_match = result.last_name_match
    row.national_id_match = result.national_id_match
    row.reasons = result.message
    db.add(row)


def result_data(db, citizen_id: int) -> dict | None:
    row = db.get(IdentityCheck, citizen_id)
    if not row:
        return None
    return {
        "status": row.status, "first_name_match": row.first_name_match,
        "last_name_match": row.last_name_match, "national_id_match": row.national_id_match,
        "reasons": row.reasons,
    }
