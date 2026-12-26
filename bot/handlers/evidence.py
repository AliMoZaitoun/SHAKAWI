"""Isolated evidence drafts with button-driven UX and i18n text."""
import json
import secrets
from pathlib import Path

import aiohttp
from aiogram import F, Router
from aiogram.dispatcher.event.bases import UNHANDLED
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, Message

from bot.config import API_BASE_URL, API_HEADERS
from bot.upload_policy import download_telegram_file, fetch_upload_policy, format_limit

router = Router()
MIME_SUFFIX = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "application/pdf": ".pdf",
}

_I18N_DIR = Path(__file__).resolve().parents[1] / "i18n"
_TEXTS = {
    code: json.loads((_I18N_DIR / f"{code}.json").read_text(encoding="utf-8"))
    for code in ("ar", "en")
    if (_I18N_DIR / f"{code}.json").is_file()
}


def t(lang: str, key: str, **kwargs) -> str:
    bundle = _TEXTS.get(lang) or _TEXTS.get("ar", {})
    template = bundle.get(key) or _TEXTS.get("ar", {}).get(key, key)
    return template.format(**kwargs) if kwargs else template


class EvidenceFlow(StatesGroup):
    drafting = State()


def headers(event):
    return {**API_HEADERS, "X-Telegram-Id": str(event.from_user.id)}


def draft_keyboard(lang: str, draft: dict | None = None) -> InlineKeyboardMarkup:
    parts = []
    if draft:
        if draft.get("text"):
            parts.append(t(lang, "ev_summary_text"))
        if draft.get("files"):
            parts.append(t(lang, "ev_summary_files", count=len(draft["files"])))
    send_label = (
        t(lang, "ev_btn_send_count", summary=" · ".join(parts))
        if parts else t(lang, "ev_btn_send")
    )
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text=send_label, callback_data="ev_send")],
        [
            InlineKeyboardButton(text=t(lang, "ev_btn_pause"), callback_data="ev_pause"),
            InlineKeyboardButton(text=t(lang, "ev_btn_discard"), callback_data="ev_discard"),
        ],
    ])


def paused_keyboard(lang: str) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[
        [
            InlineKeyboardButton(text=t(lang, "ev_btn_resume"), callback_data="ev_resume"),
            InlineKeyboardButton(text=t(lang, "ev_btn_discard"), callback_data="ev_discard"),
        ],
    ])


async def authorized(event, cid, rid, allow_answered=False):
    async with aiohttp.ClientSession(
        headers=headers(event),
        timeout=aiohttp.ClientTimeout(total=15),
    ) as session:
        async with session.get(f"{API_BASE_URL}/complaints/{cid}/evidence") as response:
            if response.status != 200:
                raise ValueError("ownership")
            rows = await response.json()
    row = next((r for r in rows if r["id"] == rid), None)
    if not row or (row["status"] != "pending" and not allow_answered):
        raise ValueError("request")
    return row


async def _send_draft(event_message: Message, actor_event, state: FSMContext):
    data = await state.get_data()
    lang = data.get("lang", "ar")
    draft = data.get("evidence_draft")
    if not draft or draft["actor"] != actor_event.from_user.id:
        await event_message.answer(t(lang, "ev_no_draft"))
        return
    if not draft["text"] and not draft["files"]:
        await event_message.answer(t(lang, "ev_draft_empty"), reply_markup=draft_keyboard(lang, draft))
        return
    try:
        await authorized(actor_event, draft["cid"], draft["rid"], allow_answered=True)
        form = aiohttp.FormData()
        form.add_field("text", draft["text"])
        form.add_field("submission_key", draft["key"])
        limits = await fetch_upload_policy(lang)
        for item in draft["files"]:
            content = await download_telegram_file(
                event_message.bot, item["file_id"], item["mime"], limits, lang=lang,
            )
            form.add_field("files", content, filename=item["name"], content_type=item["mime"])
        draft["attempted"] = True
        await state.update_data(evidence_draft=draft)
        async with aiohttp.ClientSession(
            headers=headers(actor_event),
            timeout=aiohttp.ClientTimeout(total=90),
        ) as session:
            async with session.post(
                f"{API_BASE_URL}/complaints/{draft['cid']}/evidence/{draft['rid']}/reply",
                data=form,
            ) as response:
                result = await response.json()
                if response.status != 200:
                    detail = result.get("detail")
                    raise ValueError(detail if isinstance(detail, str) else t(lang, "ev_save_failed"))
        await state.update_data(evidence_draft=None)
        await state.set_state(None)
        await event_message.answer(t(lang, "ev_sent_ok"))
    except (aiohttp.ClientError, TimeoutError, ValueError) as exc:
        # Never echo network exceptions: they may contain service URLs.
        detail = (
            str(exc)
            if isinstance(exc, ValueError) and str(exc) not in {"ownership", "request"}
            else t(lang, "ev_generic_error")
        )
        await event_message.answer(
            t(lang, "ev_send_error", detail=detail),
            reply_markup=draft_keyboard(lang, draft),
        )


@router.callback_query(F.data == "ev_send")
async def cb_send(callback: CallbackQuery, state: FSMContext):
    if not callback.message or callback.message.chat.type != "private":
        await callback.answer(t("ar", "ev_private_only"), show_alert=True)
        return
    await callback.answer()
    await _send_draft(callback.message, callback, state)


@router.callback_query(F.data == "ev_pause")
async def cb_pause(callback: CallbackQuery, state: FSMContext):
    data = await state.get_data()
    lang = data.get("lang", "ar")
    await state.set_state(None)
    if callback.message:
        await callback.message.answer(t(lang, "ev_paused"), reply_markup=paused_keyboard(lang))
    await callback.answer()


@router.callback_query(F.data == "ev_discard")
async def cb_discard(callback: CallbackQuery, state: FSMContext):
    data = await state.get_data()
    lang = data.get("lang", "ar")
    await state.update_data(evidence_draft=None)
    if await state.get_state() == EvidenceFlow.drafting.state:
        await state.set_state(None)
    if callback.message:
        await callback.message.answer(t(lang, "ev_discarded"))
    await callback.answer()


@router.callback_query(F.data == "ev_resume")
async def cb_resume(callback: CallbackQuery, state: FSMContext):
    data = await state.get_data()
    lang = data.get("lang", "ar")
    draft = data.get("evidence_draft")
    if not callback.message or not draft or draft["actor"] != callback.from_user.id:
        await callback.answer(t(lang, "ev_no_draft"), show_alert=True)
        return
    try:
        row = await authorized(callback, draft["cid"], draft["rid"], allow_answered=True)
    except (ValueError, aiohttp.ClientError, TimeoutError):
        await callback.answer(t(lang, "ev_auth_failed"), show_alert=True)
        return
    await state.set_state(EvidenceFlow.drafting)
    await callback.message.answer(
        t(lang, "ev_prompt_message", prompt=row["prompt"]),
        reply_markup=draft_keyboard(lang, draft),
        parse_mode="HTML",
    )
    await callback.answer()


@router.callback_query(F.data.startswith("evidence_"))
async def begin(callback: CallbackQuery, state: FSMContext):
    data = await state.get_data()
    lang = data.get("lang", "ar")
    if not callback.message or callback.message.chat.type != "private":
        await callback.answer(t(lang, "ev_private_only"), show_alert=True)
        return
    if await state.get_state():
        await callback.answer(t(lang, "ev_finish_current"), show_alert=True)
        return
    try:
        _, cid, rid = callback.data.split("_")
        cid, rid = int(cid), int(rid)
        saved = data.get("evidence_draft")
        same = saved and (saved["cid"], saved["rid"], saved["actor"]) == (cid, rid, callback.from_user.id)
        row = await authorized(callback, cid, rid, allow_answered=bool(same))
    except (ValueError, aiohttp.ClientError, TimeoutError):
        await callback.answer(t(lang, "ev_auth_failed"), show_alert=True)
        return
    draft = data.get("evidence_draft")
    if not draft or (draft["cid"], draft["rid"], draft["actor"]) != (cid, rid, callback.from_user.id):
        if draft:
            await callback.answer(t(lang, "ev_other_draft_exists"), show_alert=True)
            return
        draft = {
            "cid": cid,
            "rid": rid,
            "actor": callback.from_user.id,
            "text": "",
            "files": [],
            "key": secrets.token_hex(20),
        }
    await state.update_data(evidence_draft=draft)
    await state.set_state(EvidenceFlow.drafting)
    await callback.message.answer(
        t(lang, "ev_prompt_message", prompt=row["prompt"]),
        reply_markup=draft_keyboard(lang, draft),
        parse_mode="HTML",
    )
    await callback.answer()


@router.message(F.text == "/discard")
async def discard(message: Message, state: FSMContext):
    if message.chat.type != "private":
        return
    lang = (await state.get_data()).get("lang", "ar")
    await state.update_data(evidence_draft=None)
    if await state.get_state() == EvidenceFlow.drafting.state:
        await state.set_state(None)
    await message.answer(t(lang, "ev_discarded"))


@router.message(EvidenceFlow.drafting, F.text == "/cancel")
async def cancel(message: Message, state: FSMContext):
    lang = (await state.get_data()).get("lang", "ar")
    await state.set_state(None)
    await message.answer(t(lang, "ev_paused"), reply_markup=paused_keyboard(lang))


@router.message(EvidenceFlow.drafting)
async def collect(message: Message, state: FSMContext):
    data = await state.get_data()
    lang = data.get("lang", "ar")
    draft = data.get("evidence_draft")
    if message.chat.type != "private" or not draft or draft["actor"] != message.from_user.id:
        return
    if message.text == "/send":
        await _send_draft(message, message, state)
        return
    try:
        # No draft field, callback id, or previously linked account is trusted as ownership.
        await authorized(message, draft["cid"], draft["rid"])
        if message.text and message.text.startswith("/"):
            await message.answer(t(lang, "ev_in_progress"), reply_markup=draft_keyboard(lang, draft))
            return
        if draft.get("attempted"):
            await message.answer(t(lang, "ev_attempted_retry"), reply_markup=draft_keyboard(lang, draft))
            return
        if message.photo or message.document:
            item = message.photo[-1] if message.photo else message.document
            mime = "image/jpeg" if message.photo else item.mime_type
            if mime not in MIME_SUFFIX:
                raise ValueError(t(lang, "ev_unsupported_file"))
            if len(draft["files"]) >= 5:
                raise ValueError(t(lang, "ev_max_files"))
            limits = await fetch_upload_policy(lang)
            limit = limits.get(mime)
            if not isinstance(limit, int):
                raise ValueError(t(lang, "ev_unsupported_file"))
            if item.file_size and item.file_size > limit:
                raise ValueError(t(lang, "ev_file_too_large", limit=format_limit(limit, lang)))
            name = "photo.jpg" if message.photo else (item.file_name or "document" + MIME_SUFFIX[mime])
            draft["files"].append({"file_id": item.file_id, "name": name, "mime": mime})
            note = t(lang, "ev_draft_file_added", count=len(draft["files"]))
        elif message.text:
            text = (draft["text"] + "\n" + message.text).strip()
            if len(text) > 10000:
                raise ValueError(t(lang, "ev_text_too_long"))
            draft["text"] = text
            note = t(lang, "ev_draft_text_added")
        else:
            raise ValueError(t(lang, "ev_unsupported_file"))
        await state.update_data(evidence_draft=draft)
        await message.answer(note, reply_markup=draft_keyboard(lang, draft))
    except (aiohttp.ClientError, TimeoutError, ValueError) as exc:
        detail = (
            str(exc)
            if isinstance(exc, ValueError) and str(exc) not in {"ownership", "request"}
            else t(lang, "ev_generic_error")
        )
        await message.answer(
            t(lang, "ev_send_error", detail=detail),
            reply_markup=draft_keyboard(lang, draft),
        )


@router.callback_query(EvidenceFlow.drafting)
async def block_switch(callback: CallbackQuery, state: FSMContext):
    lang = (await state.get_data()).get("lang", "ar")
    await callback.answer(t(lang, "ev_in_progress"), show_alert=True)


@router.message()
async def protect_paused_draft(message: Message, state: FSMContext):
    data = await state.get_data()
    if not data.get("evidence_draft"):
        return UNHANDLED
    if message.chat.type == "private":
        lang = data.get("lang", "ar")
        await message.answer(t(lang, "ev_paused_reminder"), reply_markup=paused_keyboard(lang))


@router.callback_query()
async def protect_paused_callback(callback: CallbackQuery, state: FSMContext):
    data = await state.get_data()
    if not data.get("evidence_draft"):
        return UNHANDLED
    lang = data.get("lang", "ar")
    await callback.answer(t(lang, "ev_paused_reminder"), show_alert=True)