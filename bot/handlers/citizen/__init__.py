"""Citizen-facing handlers.

The include order below is behaviour, not style: aiogram stops at the first
handler that matches. For example /cancel must come before the form states,
and the catch-all must be last.
"""
from aiogram import Router

from . import attachments, complaint, fallback, ownership, registration, start, tracking

router = Router(name="citizen")
router.include_routers(
    ownership.router,
    start.router,
    registration.router,
    complaint.router,
    attachments.router,
    tracking.router,
    fallback.router,
)

__all__ = ["router"]
