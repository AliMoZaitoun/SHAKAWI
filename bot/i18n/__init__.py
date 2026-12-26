"""One entry point for user-facing text.

Keys defined in the local JSON catalogs are served from them; every other key
falls through to the project's existing ``bot.locales.get_txt``. This lets the
old locales move over gradually (or never) without breaking anything.
"""
import json
from pathlib import Path

from bot.locales import get_txt

LANGUAGES = ("ar", "en")
DEFAULT_LANGUAGE = "ar"

_CATALOGS = {
    lang: json.loads((Path(__file__).with_name(f"{lang}.json")).read_text(encoding="utf-8"))
    for lang in LANGUAGES
}


def t(lang, key, **kwargs):
    if lang not in LANGUAGES:
        lang = DEFAULT_LANGUAGE
    template = _CATALOGS[lang].get(key)
    if template is None:
        return get_txt(lang, key, **kwargs)
    return template.format(**kwargs) if kwargs else template


def all_variants(*keys):
    """Every translation of the given keys: used to match reply-keyboard presses."""
    return frozenset(t(lang, key) for key in keys for lang in LANGUAGES)
