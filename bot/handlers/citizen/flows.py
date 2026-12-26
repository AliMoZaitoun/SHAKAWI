"""Steps reached from more than one handler module."""
from aiogram.fsm.context import FSMContext
from aiogram.types import Message

from bot.i18n import t
from bot.keyboards.inline import get_complaint_types_keyboard, get_directorates_keyboard
from bot.services import api
from bot.states.complaint_states import ComplaintForm


async def show_directorates(message: Message, state: FSMContext, lang, edit=False):
    """Use the same translated, active directory as web/API clients."""
    try:
        response = await api.get_directorates(lang)
        rows = response.data if response.ok else None
        if not rows:
            raise ValueError("No active directorates")
        keyboard = get_directorates_keyboard(lang, rows)
        await state.update_data(
            allowed_directorates=[row["id"] for row in rows],
            directorate_catalog=rows,
            current_directorate_id=None,
        )
        sender = message.edit_text if edit else message.answer
        await sender(t(lang, "ask_directorate"), reply_markup=keyboard, parse_mode="HTML")
        await state.set_state(ComplaintForm.directorate_id)
        return True
    except (*api.API_ERRORS, KeyError):
        await message.answer(t(lang, "reg_error"))
        return False


async def show_complaint_types(message: Message, state: FSMContext, lang, directorate_id, edit=False):
    try:
        response = await api.get_complaint_types(lang, directorate_id)
        catalog = response.data if response.ok else None
        if not isinstance(catalog, list) or not catalog:
            raise ValueError("complaint type catalog is unavailable")
        await state.update_data(complaint_types=catalog, complaint_type_page=0)
        sender = message.edit_text if edit else message.answer
        await sender(t(lang, "ask_category"),
                     reply_markup=get_complaint_types_keyboard(lang, catalog), parse_mode="HTML")
        await state.set_state(ComplaintForm.category)
        return True
    except api.API_ERRORS:
        await message.answer(t(lang, "complaint_types_unavailable"))
        return False
