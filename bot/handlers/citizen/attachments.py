"""Optional files added right after a complaint is created."""
import logging

from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.types import Message, ReplyKeyboardRemove

from bot.i18n import all_variants, t
from bot.services import api
from bot.states.complaint_states import ComplaintForm
from bot.upload_policy import download_telegram_file, fetch_upload_policy

from . import keyboards
from .common import current_citizen

router = Router(name="citizen.attachments")
logger = logging.getLogger(__name__)


@router.message(ComplaintForm.waiting_for_attachment, F.photo | F.document)
async def process_attachment(message: Message, state: FSMContext):
    if not await current_citizen(message, state):
        return
    data = await state.get_data()
    lang = data.get("lang", "ar")

    if message.photo:
        file, mime_type, filename = message.photo[-1], "image/jpeg", "attachment.jpg"
    else:
        file = message.document
        mime_type = file.mime_type or "application/octet-stream"
        filename = file.file_name or "attachment"

    try:
        limits = await fetch_upload_policy(lang, data.get("directorate_id"))
        content = await download_telegram_file(
            message.bot, file.file_id, mime_type, limits,
            reported_size=file.file_size, lang=lang,
        )
    except ValueError as exc:
        await message.answer(str(exc))
        return
    except Exception:
        await message.answer(t(lang, "upload_limit_unavailable"))
        return

    try:
        response = await api.upload_attachment(
            message, data.get("complaint_id"), content, filename, mime_type,
        )
    except Exception:
        logger.exception("Attachment upload failed")
        await message.answer(t(lang, "service_unavailable"), reply_markup=ReplyKeyboardRemove())
        return
    if response.ok:
        await message.answer(
            t(lang, "attachment_saved_more"),
            reply_markup=keyboards.single(lang, "btn_finish_upload"), parse_mode="HTML",
        )
    else:
        await message.answer(response.detail or t(lang, "attachment_failed"),
                             reply_markup=ReplyKeyboardRemove())


@router.message(
    ComplaintForm.waiting_for_attachment,
    F.text.in_(all_variants("btn_finish_upload", "btn_skip_attachment")),
)
async def finish_attachment_process(message: Message, state: FSMContext):
    data = await state.get_data()
    lang = data.get("lang", "ar")
    await message.answer(
        t(lang, "final_complaint_done", code=data.get("tracking_code")),
        reply_markup=ReplyKeyboardRemove(), parse_mode="HTML",
    )
    await state.clear()
