"""New citizen: phone, names, national id, then the ID card photo."""
import logging

from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.types import Message, ReplyKeyboardRemove

from bot.i18n import t
from bot.services import api
from bot.states.complaint_states import ComplaintForm
from bot.upload_policy import download_telegram_file, fetch_upload_policy

from .common import get_lang
from .flows import show_complaint_types, show_directorates

router = Router(name="citizen.registration")
logger = logging.getLogger(__name__)


@router.message(ComplaintForm.phone)
async def process_phone(message: Message, state: FSMContext):
    lang = await get_lang(state)
    if not message.contact or message.contact.user_id != message.from_user.id:
        await message.answer(t(lang, "share_own_contact"))
        return
    await state.update_data(phone=message.contact.phone_number)
    await message.answer(t(lang, "ask_first_name"), reply_markup=ReplyKeyboardRemove(), parse_mode="HTML")
    await state.set_state(ComplaintForm.first_name)


async def _save_text(message, state, field, next_question, next_state):
    lang = await get_lang(state)
    if not message.text:
        await message.answer(t(lang, "text_required"))
        return
    await state.update_data(**{field: message.text})
    await message.answer(t(lang, next_question), parse_mode="HTML")
    await state.set_state(next_state)


@router.message(ComplaintForm.first_name)
async def process_first_name(message: Message, state: FSMContext):
    await _save_text(message, state, "first_name", "ask_last_name", ComplaintForm.last_name)


@router.message(ComplaintForm.last_name)
async def process_last_name(message: Message, state: FSMContext):
    await _save_text(message, state, "last_name", "ask_national_id", ComplaintForm.national_id)


@router.message(ComplaintForm.national_id)
async def process_national_id(message: Message, state: FSMContext):
    lang = await get_lang(state)
    if not message.text:
        await message.answer(t(lang, "text_required"))
        return
    await state.update_data(national_id=message.text)
    await show_directorates(message, state, lang)


@router.message(ComplaintForm.waiting_for_id_image, F.photo)
async def process_id_image(message: Message, state: FSMContext):
    data = await state.get_data()
    lang = data.get("lang", "ar")
    directorate_id = data.get("directorate_id")
    if not directorate_id:
        await message.answer(t(lang, "reg_error"))
        return

    photo = message.photo[-1]
    try:
        limits = await fetch_upload_policy(lang, directorate_id)
        file_bytes = await download_telegram_file(
            message.bot, photo.file_id, "image/jpeg", limits,
            reported_size=photo.file_size, lang=lang,
        )
    except ValueError as exc:
        await message.answer(str(exc))
        return
    except Exception:
        await message.answer(t(lang, "upload_limit_unavailable"))
        return

    try:
        response = await api.create_citizen(message, {
            "first_name": data["first_name"],
            "last_name": data["last_name"],
            "phone": data["phone"],
            "national_id": data["national_id"],
            "telegram_id": message.from_user.id,
        })
        if not response.ok:
            await message.answer(t(lang, "reg_error"))
            await state.clear()
            return
        citizen_id = response.data["id"]
        await state.update_data(citizen_id=citizen_id)

        image = await api.upload_id_image(message, citizen_id, directorate_id, file_bytes)
        if not image.ok:
            detail = image.detail if image.status == 422 else None
            await message.answer(detail or t(lang, "reg_error"))
            return

        await message.answer(t(lang, "id_success"), parse_mode="HTML")
        await show_complaint_types(message, state, lang, int(directorate_id))
    except Exception:
        logger.exception("Citizen registration failed")
        await message.answer(t(lang, "reg_error"))
        await state.clear()
