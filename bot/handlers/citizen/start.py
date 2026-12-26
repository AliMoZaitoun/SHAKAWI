"""/cancel, /start, /new and language selection."""
from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message, ReplyKeyboardRemove

from bot.i18n import t
from bot.services import api
from bot.states.complaint_states import ComplaintForm

from . import keyboards
from .common import current_citizen, get_lang
from .flows import show_directorates

router = Router(name="citizen.start")


async def _find_citizen(telegram_id):
    """The linked citizen, or None (also when the backend can't be reached)."""
    try:
        response = await api.get_citizen(telegram_id)
    except api.API_ERRORS:
        return None
    return response.data if response.ok else None


@router.message(F.text == "/cancel")
async def cmd_cancel(message: Message, state: FSMContext):
    lang = await get_lang(state)
    await state.clear()
    await message.answer(t(lang, "cancel_success"), reply_markup=ReplyKeyboardRemove(), parse_mode="HTML")


@router.message(F.text == "/start")
async def cmd_start(message: Message, state: FSMContext):
    citizen = await _find_citizen(message.from_user.id)
    if citizen:
        lang = await get_lang(state)
        await state.update_data(citizen_id=citizen["id"], lang=lang)
        await message.answer(
            t(lang, "welcome_back", name=citizen["first_name"]),
            reply_markup=keyboards.main_menu(lang), parse_mode="HTML",
        )
        return
    await state.clear()
    await message.answer(t("ar", "choose_language"), reply_markup=keyboards.language(), parse_mode="HTML")


@router.message(F.text == "/new")
async def cmd_new_complaint_shortcut(message: Message, state: FSMContext):
    if not await current_citizen(message, state):
        return
    await show_directorates(message, state, await get_lang(state))


@router.callback_query(F.data.startswith("set_lang_"))
async def set_language(callback: CallbackQuery, state: FSMContext):
    lang = callback.data.removeprefix("set_lang_")
    await state.update_data(lang=lang)

    citizen = await _find_citizen(callback.from_user.id)
    if citizen:
        await state.update_data(citizen_id=citizen["id"])
        await callback.message.edit_text(
            t(lang, "welcome_back", name=citizen["first_name"]),
            reply_markup=keyboards.main_menu(lang), parse_mode="HTML",
        )
        await callback.answer()
        return

    await callback.message.answer(
        t(lang, "welcome_new"), reply_markup=keyboards.share_phone(lang), parse_mode="HTML",
    )
    await state.set_state(ComplaintForm.phone)
    await callback.answer()


@router.callback_query(F.data == "action_change_lang")
async def action_change_lang(callback: CallbackQuery, state: FSMContext):
    await callback.message.edit_text(
        t("ar", "choose_language"), reply_markup=keyboards.language(), parse_mode="HTML",
    )
    await callback.answer()
