"""/myid and website-initiated account linking / recovery."""
import secrets

from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message

from bot.i18n import t
from bot.services import api

from . import keyboards
from .common import get_lang

router = Router(name="citizen.ownership")

_PROMPTS = {"/recover": "ownership_prompt_recover", "/link": "ownership_prompt_link"}


@router.message(F.text == "/myid")
async def show_telegram_id(message: Message, state: FSMContext):
    if message.chat.type == "private":
        lang = await get_lang(state)
        await message.answer(t(lang, "my_id", telegram_id=message.from_user.id))


async def _prompt_ownership(message: Message, state: FSMContext, command: str, token: str):
    lang = await get_lang(state)
    if message.chat.type != "private":
        await message.answer(t(lang, "ownership_private_only"))
        return
    if command not in _PROMPTS or not 32 <= len(token) <= 100:
        await message.answer(t(lang, "ownership_invalid_request"))
        return
    nonce = secrets.token_hex(8)
    await state.update_data(ownership_token=token, ownership_action=command, ownership_nonce=nonce)
    await message.answer(t(lang, _PROMPTS[command]), reply_markup=keyboards.ownership(lang, nonce))


@router.message(F.text.startswith("/start link_") | F.text.startswith("/start recover_"))
async def start_ownership_deeplink(message: Message, state: FSMContext):
    payload = message.text.strip().split(maxsplit=1)[1]
    prefix, token = payload.split("_", 1)
    await _prompt_ownership(message, state, f"/{prefix}", token)


@router.message(F.text.startswith("/recover ") | F.text.startswith("/link "))
async def ownership_command(message: Message, state: FSMContext):
    parts = message.text.strip().split(maxsplit=1)
    await _prompt_ownership(message, state, parts[0], parts[1] if len(parts) > 1 else "")


@router.callback_query(F.data.startswith("ownership_"))
async def ownership_confirmation(callback: CallbackQuery, state: FSMContext):
    data = await state.get_data()
    lang = data.get("lang", "ar")
    if not callback.message or callback.message.chat.type != "private":
        await callback.answer(t(lang, "ownership_use_private"), show_alert=True)
        return
    if callback.data.rsplit("_", 1)[-1] != data.get("ownership_nonce"):
        await callback.answer(t(lang, "ownership_expired"), show_alert=True)
        return
    await state.update_data(ownership_nonce=None)
    if callback.data.startswith("ownership_no_"):
        await state.update_data(ownership_token=None)
        await callback.message.edit_text(t(lang, "ownership_rejected"))
        await callback.answer()
        return

    path = "approve" if data.get("ownership_action") == "/recover" else "confirm-link"
    try:
        response = await api.confirm_ownership(path, data["ownership_token"], callback.from_user.id)
        if not response.ok:
            text = response.detail or t(lang, "ownership_failed")
        elif path == "confirm-link":
            # Drop stale complaint/identity state from any previous registration.
            await state.clear()
            await state.update_data(citizen_id=response.data["id"], lang=lang)
            text = t(lang, "ownership_linked")
        else:
            text = response.data["message"]
    except api.API_ERRORS:
        text = t(lang, "ownership_connection_error")
    await state.update_data(ownership_token=None)
    await callback.message.edit_text(text)
    await callback.answer()
