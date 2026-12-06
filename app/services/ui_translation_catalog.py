"""Collect every static UI phrase used by the React application."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PROPERTY = re.compile(r'^\s*(?:"((?:\\.|[^"\\])*)"|([\w$\u0080-\uffff]+))\s*:', re.M)
CALL = re.compile(r'\btText\(\s*(["\'])(.*?)\1', re.S)
PROP = re.compile(r'<UiText\b[^>]*\bsource\s*=\s*(["\'])(.*?)\1', re.S)
I18N_ENTRY = re.compile(r'^\s*([A-Za-z_$][\w$]*)\s*:\s*"((?:\\.|[^"\\])*)"', re.M)


def _decode(value):
    try:
        return json.loads('"' + value + '"')
    except (ValueError, TypeError):
        return value


def _dictionary_entries():
    path = ROOT / "frontend/src/shared/i18n/LocalizedContent.tsx"
    if not path.is_file():
        return {}, {}
    source = path.read_text(encoding="utf-8")
    block = source.split("export const english", 1)[1].split("\n};", 1)[0]
    defaults = {}
    entry = re.compile(
        r'^\s*(?:"((?:\\.|[^"\\])*)"|([\w$\u0080-\uffff]+))\s*:\s*"((?:\\.|[^"\\])*)"', re.M
    )
    for match in entry.finditer(block):
        key = _decode(match.group(1)) if match.group(1) is not None else match.group(2)
        defaults[key] = _decode(match.group(3))
    return defaults, _language_words()


def _language_words():
    path = ROOT / "frontend/src/shared/i18n/I18n.tsx"
    if not path.is_file():
        return {}, {}
    source = path.read_text(encoding="utf-8")
    ar_match = re.search(r"\bar:\s*\{(.*?)\n\s*\},\s*\n\s*en:", source, re.S)
    en_match = re.search(r"\ben:\s*\{(.*?)\n\s*\},", source, re.S)
    if not ar_match or not en_match:
        return {}, {}
    arabic = {key: _decode(value) for key, value in I18N_ENTRY.findall(ar_match.group(1))}
    english = {key: _decode(value) for key, value in I18N_ENTRY.findall(en_match.group(1))}
    return arabic, english


def ui_text_catalog():
    phrases = set()
    dictionary = ROOT / "frontend/src/shared/i18n/LocalizedContent.tsx"
    if dictionary.is_file():
        source = dictionary.read_text(encoding="utf-8")
        block = source.split("export const english", 1)[1].split("\n};", 1)[0]
        phrases.update(_decode(match.group(1)) if match.group(1) is not None else match.group(2)
                       for match in PROPERTY.finditer(block))
    arabic, _ = _language_words()
    phrases.update(arabic.values())
    frontend = ROOT / "frontend/src"
    for path in (*frontend.rglob("*.tsx"), *frontend.rglob("*.ts")):
        if path == dictionary:
            continue
        source = path.read_text(encoding="utf-8")
        phrases.update(_decode(match.group(2)) for match in CALL.finditer(source))
        phrases.update(_decode(match.group(2)) for match in PROP.finditer(source))
    phrases = {phrase.strip() for phrase in phrases if isinstance(phrase, str) and phrase.strip()}
    if any(len(phrase) > 500 for phrase in phrases):
        raise ValueError("A UI source phrase exceeds the 500-character translation key limit")
    return sorted(phrases)


def english_ui_defaults():
    defaults, _ = _dictionary_entries()
    arabic, english = _language_words()
    for key, source in arabic.items():
        if key in english:
            defaults.setdefault(source, english[key])
    return defaults
