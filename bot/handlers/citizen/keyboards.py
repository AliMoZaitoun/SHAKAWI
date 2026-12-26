"""Keyboards built by the citizen handlers (shared ones stay in bot.keyboards)."""
from aiogram.types import (
    InlineKeyboardButton, InlineKeyboardMarkup, KeyboardButton, ReplyKeyboardMarkup,
)

from bot.i18n import LANGUAGES, t


def _inline(rows):
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text=text, callback_data=data) for text, data in row]
        for row in rows
    ])


def _reply(*buttons):
    return ReplyKeyboardMarkup(
        keyboard=[[button] for button in buttons],
        resize_keyboard=True,
        one_time_keyboard=True,
    )


def language():
    return _inline([[(t(code, "language_name"), f"set_lang_{code}") for code in LANGUAGES]])


def main_menu(lang):
    return _inline([
        [(t(lang, "btn_new_complaint"), "action_new_complaint")],
        [(t(lang, "btn_my_complaints"), "action_my_complaints")],
        [(t(lang, "btn_change_lang"), "action_change_lang")],
    ])


def ownership(lang, nonce):
    return _inline([[
        (t(lang, "btn_approve"), f"ownership_yes_{nonce}"),
        (t(lang, "btn_reject"), f"ownership_no_{nonce}"),
    ]])


def complaint_list(lang, complaints):
    rows = []
    for item in complaints:
        status = t(lang, f"status_{str(item['status']).lower()}")
        rows.append([(f"📌 {item['title']} ({status})", f"comp_detail_{item['id']}")])
    return _inline(rows)


def share_phone(lang):
    return _reply(KeyboardButton(text=t(lang, "btn_share_phone"), request_contact=True))


def location(lang):
    return _reply(
        KeyboardButton(text=t(lang, "btn_share_geo"), request_location=True),
        KeyboardButton(text=t(lang, "btn_manual_address")),
    )


def single(lang, key):
    return _reply(KeyboardButton(text=t(lang, key)))
