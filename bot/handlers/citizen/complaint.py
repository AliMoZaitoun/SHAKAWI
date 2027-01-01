"""Filing a complaint: directorate, type, location, title and details."""
import logging
from html import escape
from bot.i18n import all_variants, t

from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, KeyboardButton, Message, ReplyKeyboardMarkup, ReplyKeyboardRemove

from bot.i18n import t
from bot.keyboards.inline import (
    format_complaint_duration, get_complaint_types_keyboard, get_directorates_keyboard,
)
from bot.services import api
from bot.states.complaint_states import ComplaintForm

from . import keyboards
from .common import current_citizen, get_lang
from .flows import show_complaint_types, show_directorates

router = Router(name="citizen.complaint")
logger = logging.getLogger(__name__)


@router.callback_query(F.data == "action_new_complaint")
async def action_new_complaint(callback: CallbackQuery, state: FSMContext):
    if not await current_citizen(callback, state):
        await callback.answer()
        return
    await show_directorates(callback.message, state, await get_lang(state), edit=True)
    await callback.answer()


def _parse_directorate_action(data):
    """'dir_open_3' -> ('open', 3). Plain 'dir_3' is the pre-hierarchy format."""
    if data == "dir_root":
        return "root", None
    for prefix, action in (("dir_open_", "open"), ("dir_select_", "select"), ("dir_", "select")):
        if data.startswith(prefix):
            try:
                return action, int(data.removeprefix(prefix))
            except ValueError:
                break
    return "invalid", None


@router.callback_query(F.data.startswith("dir_"), ComplaintForm.directorate_id)
async def process_directorate(callback: CallbackQuery, state: FSMContext):
    data = await state.get_data()
    lang = data.get("lang", "ar")
    catalog = data.get("directorate_catalog", [])
    allowed = {int(identifier) for identifier in data.get("allowed_directorates", [])}
    action, selected_id = _parse_directorate_action(callback.data)

    async def fail():
        await callback.answer(t(lang, "reg_error"), show_alert=True)

    if action != "root" and (action == "invalid" or selected_id not in allowed):
        await fail()
        return

    if action in {"root", "open"}:
        directorate = next((row for row in catalog if int(row["id"]) == selected_id), None)
        if action == "open" and directorate is None:
            await fail()
            return
        try:
            keyboard = get_directorates_keyboard(
                lang, catalog, **({"selected_id": selected_id} if action == "open" else {}),
            )
        except ValueError:
            await fail()
            return
        text = (
            t(lang, "ask_directorate") if action == "root" else
            t(lang, "ask_directorate_children", name=escape(str(directorate.get("name", ""))))
        )
        await state.update_data(current_directorate_id=selected_id)
        await callback.message.edit_text(text, reply_markup=keyboard, parse_mode="HTML")
        await callback.answer()
        return

    await state.update_data(directorate_id=selected_id, current_directorate_id=None)
    if not data.get("citizen_id"):
        await callback.message.edit_text(t(lang, "ask_id_image"), parse_mode="HTML")
        await state.set_state(ComplaintForm.waiting_for_id_image)
        await callback.answer()
        return
    await show_complaint_types(callback.message, state, lang, selected_id, edit=True)
    await callback.answer()


@router.callback_query(F.data.startswith("ct_page_"), ComplaintForm.category)
async def change_complaint_type_page(callback: CallbackQuery, state: FSMContext):
    data = await state.get_data()
    lang = data.get("lang", "ar")
    if callback.data == "ct_page_noop":
        await callback.answer()
        return
    try:
        page = int(callback.data.rsplit("_", 1)[-1])
        keyboard = get_complaint_types_keyboard(lang, data.get("complaint_types") or [], page)
    except (TypeError, ValueError):
        await callback.answer(t(lang, "reg_error"), show_alert=True)
        return
    await state.update_data(complaint_type_page=page)
    await callback.message.edit_reply_markup(reply_markup=keyboard)
    await callback.answer()


def _type_intro(complaint_type, lang):
    lines = []
    if complaint_type.get("description"):
        lines.append(escape(str(complaint_type["description"])))
    duration = complaint_type.get("sla_duration_minutes")
    if complaint_type.get("is_system"):
        lines.append(t(lang, "no_sla_for_other"))
    elif duration:
        lines.append(t(lang, "estimated_duration", duration=format_complaint_duration(duration, lang)))
    else:
        lines.append(t(lang, "sla_not_set"))
    return f"<b>{escape(str(complaint_type.get('name', '')))}</b>\n" + "\n".join(lines)


def _location_keyboard(lang: str) -> ReplyKeyboardMarkup:
    return ReplyKeyboardMarkup(
        keyboard=[
            [KeyboardButton(text=t(lang, "btn_send_location"), request_location=True)],
            [KeyboardButton(text=t(lang, "btn_manual_address"))],
        ],
        resize_keyboard=True,
        one_time_keyboard=True,
    )

@router.callback_query(F.data.startswith("ct_"), ComplaintForm.category)
async def process_category(callback: CallbackQuery, state: FSMContext):
    data = await state.get_data()
    lang = data.get("lang", "ar")
    try:
        selected_id = int(callback.data.removeprefix("ct_"))
    except ValueError:
        await callback.answer(t(lang, "reg_error"), show_alert=True)
        return
    selected = next(
        (item for item in data.get("complaint_types", []) if int(item.get("id", -1)) == selected_id),
        None,
    )
    if not selected or not selected.get("is_active", True):
        await callback.answer(t(lang, "reg_error"), show_alert=True)
        return
    await state.update_data(
        complaint_type_id=selected_id,
        category=selected.get("name", ""),
        complaint_type_code=selected.get("code"),
        sla_duration_minutes=selected.get("sla_duration_minutes"),
    )
    await callback.message.answer(
        _type_intro(selected, lang) + "\n\n" + t(lang, "ask_location"),
        reply_markup=_location_keyboard(lang),
        parse_mode="HTML",
    )
    await state.set_state(ComplaintForm.waiting_for_location)
    await callback.answer()


async def _ask_title(message, state):
    lang = await get_lang(state)
    await message.answer(t(lang, "ask_title"), reply_markup=ReplyKeyboardRemove(), parse_mode="HTML")
    await state.set_state(ComplaintForm.title)


@router.message(ComplaintForm.waiting_for_location, F.location)
async def process_location_geo(message: Message, state: FSMContext):
    await state.update_data(
        latitude=message.location.latitude,
        longitude=message.location.longitude,
        manual_address=None,
    )
    await _ask_title(message, state)


@router.message(ComplaintForm.waiting_for_location, F.text.in_(all_variants("btn_manual_address")))
async def process_location_manual_prompt(message: Message, state: FSMContext):
    lang = await get_lang(state)
    await message.answer(
        t(lang, "ask_manual_address"),
        reply_markup=ReplyKeyboardRemove(),
        parse_mode="HTML",
    )

@router.message(ComplaintForm.waiting_for_location, F.text, ~F.text.startswith("/"))
async def process_location_manual_input(message: Message, state: FSMContext):
    await state.update_data(
        manual_address=message.text.strip(),
        latitude=None,
        longitude=None,
    )
    await _ask_title(message, state)

@router.message(ComplaintForm.title)
async def process_title(message: Message, state: FSMContext):
    lang = await get_lang(state)
    if not message.text:
        await message.answer(t(lang, "text_required"))
        return
    await state.update_data(title=message.text)
    await message.answer(t(lang, "ask_details"), parse_mode="HTML")
    await state.set_state(ComplaintForm.details)


@router.message(ComplaintForm.details)
async def process_details(message: Message, state: FSMContext):
    if not await current_citizen(message, state):
        return
    data = await state.get_data()
    lang = data.get("lang", "ar")
    if not message.text:
        await message.answer(t(lang, "text_required"))
        return

    await state.update_data(details=message.text.strip())

    keyboard = InlineKeyboardMarkup(inline_keyboard=[
        [
            InlineKeyboardButton(text=t(lang, "btn_privacy_public"), callback_data="pub_yes"),
            InlineKeyboardButton(text=t(lang, "btn_privacy_private"), callback_data="pub_no"),
        ]
    ])
    await message.answer(t(lang, "ask_privacy"), reply_markup=keyboard, parse_mode="HTML")
    await state.set_state(ComplaintForm.waiting_for_privacy)


@router.callback_query(F.data.in_({"pub_yes", "pub_no"}), ComplaintForm.waiting_for_privacy)
async def process_privacy(callback: CallbackQuery, state: FSMContext):
    if not await current_citizen(callback, state):
        await callback.answer()
        return
    data = await state.get_data()
    lang = data.get("lang", "ar")
    is_public = callback.data == "pub_yes"

    try:
        response = await api.create_complaint(callback, lang, {
            "citizen_id": data["citizen_id"],
            "directorate_id": data["directorate_id"],
            "title": data["title"],
            "details": data["details"],
            "is_public": is_public,
            "complaint_type_id": data["complaint_type_id"],
            "priority": "MEDIUM",
            "address": data.get("manual_address"),
            "latitude": data.get("latitude"),
            "longitude": data.get("longitude"),
        })
        if not response.ok:
            await callback.message.edit_text(t(lang, "server_error"))
            await state.clear()
            await callback.answer()
            return
        code = response.data.get("tracking_code")
        await state.update_data(complaint_id=response.data.get("id"), tracking_code=code)
        await callback.message.edit_text(
            t(lang, "complaint_created", code=escape(str(code))),
            parse_mode="HTML",
        )
        await callback.message.answer(
            t(lang, "ask_attachment"),
            reply_markup=keyboards.single(lang, "btn_skip_attachment"),
            parse_mode="HTML",
        )
        await state.set_state(ComplaintForm.waiting_for_attachment)
    except Exception:
        logger.exception("Creating a complaint failed")
        await callback.message.edit_text(t(lang, "service_unavailable"))
        await state.clear()
    await callback.answer()