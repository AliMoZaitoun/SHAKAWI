"""/track, /mystatus and the "my complaints" menu."""
import logging

import aiohttp
from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message

from bot.config import API_HEADERS
from bot.i18n import t
from bot.services import api
from bot.states.complaint_states import ComplaintForm

from . import keyboards
from .common import current_citizen, get_lang, in_private_chat
from .detail import send_complaint_detail

router = Router(name="citizen.tracking")
logger = logging.getLogger(__name__)


@router.message(F.text == "/track")
async def cmd_track_prompt(message: Message, state: FSMContext):
    lang = await get_lang(state)
    if not in_private_chat(message):
        await message.answer(t(lang, "private_chat_required"))
        return
    await message.answer(t(lang, "ask_track_code"), parse_mode="HTML")
    await state.set_state(ComplaintForm.waiting_for_track_code)


@router.message(ComplaintForm.waiting_for_track_code, ~F.text.startswith("/"))
async def process_track_code_input(message: Message, state: FSMContext):
    lang = await get_lang(state)
    if not in_private_chat(message):
        await message.answer(t(lang, "private_chat_required"))
        await state.clear()
        return
    if not message.text:
        await message.answer(t(lang, "ask_track_code"), parse_mode="HTML")
        return

    try:
        response = await api.track_complaint(lang, message.text.strip())
        if response.ok:
            headers = {**API_HEADERS, "Accept-Language": lang}
            async with aiohttp.ClientSession(headers=headers) as session:
                await send_complaint_detail(message, response.data, lang, session=session)
        else:
            await message.answer(t(lang, "track_not_found"))
    except Exception:
        logger.exception("Tracking a complaint failed")
        await message.answer(t(lang, "service_unavailable"))
    await state.clear()


async def _show_my_complaints(event, state, lang, send):
    """Shared by the menu button and /mystatus; `send` edits or replies."""
    citizen_id = await current_citizen(event, state)
    if not citizen_id:
        return
    try:
        response = await api.list_complaints(event, lang, citizen_id)
        if not response.ok:
            await send(t(lang, "service_unavailable"))
        elif not response.data:
            await send(t(lang, "no_complaints"), parse_mode="HTML")
        else:
            await send(
                t(lang, "my_complaints_title"),
                reply_markup=keyboards.complaint_list(lang, response.data), parse_mode="HTML",
            )
    except Exception:
        logger.exception("Listing complaints failed")
        await send(t(lang, "service_unavailable"))


@router.callback_query(F.data == "action_my_complaints")
async def action_my_complaints(callback: CallbackQuery, state: FSMContext):
    lang = await get_lang(state)
    if not in_private_chat(callback):
        await callback.answer(t(lang, "private_chat_required"), show_alert=True)
        return
    await _show_my_complaints(callback, state, lang, callback.message.edit_text)
    await callback.answer()


@router.callback_query(F.data.startswith("comp_detail_"))
async def show_complaint_detail(callback: CallbackQuery, state: FSMContext):
    lang = await get_lang(state)
    if not in_private_chat(callback):
        await callback.answer(t(lang, "private_chat_required"), show_alert=True)
        return
    if not await current_citizen(callback, state):
        await callback.answer()
        return
    complaint_id = callback.data.removeprefix("comp_detail_")

    try:
        response = await api.get_complaint(callback, lang, complaint_id)
        if response.ok:
            async with aiohttp.ClientSession(headers=api.actor_headers(callback, lang)) as session:
                await send_complaint_detail(
                    callback.message, response.data, lang,
                    session=session, edit=True, allow_evidence_reply=True,
                )
        else:
            await callback.message.edit_text(t(lang, "server_error"))
    except Exception:
        logger.exception("Showing complaint %s failed", complaint_id)
        await callback.message.edit_text(t(lang, "server_error"))
    await callback.answer()


@router.message(F.text == "/mystatus")
async def cmd_mystatus(message: Message, state: FSMContext):
    lang = await get_lang(state)
    if not in_private_chat(message):
        await message.answer(t(lang, "private_chat_required"))
        return
    await _show_my_complaints(message, state, lang, message.answer)
