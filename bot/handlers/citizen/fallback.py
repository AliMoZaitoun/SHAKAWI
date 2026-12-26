"""Anything no other handler claimed. Must stay the last router."""
from aiogram import Router
from aiogram.fsm.context import FSMContext
from aiogram.types import Message

from bot.i18n import t

from .common import get_lang

router = Router(name="citizen.fallback")


@router.message()
async def catch_all(message: Message, state: FSMContext):
    await message.answer(t(await get_lang(state), "unknown_command"), parse_mode="HTML")
