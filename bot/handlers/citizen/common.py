"""Small helpers shared by all citizen handlers."""
from bot.i18n import DEFAULT_LANGUAGE, t
from bot.services import api

# The backend answer that means "this Telegram account is not linked".
NOT_LINKED_STATUS = 404


async def get_lang(state):
    return (await state.get_data()).get("lang", DEFAULT_LANGUAGE)


def in_private_chat(event):
    message = getattr(event, "message", None) or event
    chat = getattr(message, "chat", None)
    return chat is None or getattr(chat, "type", None) == "private"


async def current_citizen(event, state):
    """Return the verified citizen id, or None after telling the user why.

    FSM data is a draft/cache, not an authorization capability.
    """
    data = await state.get_data()
    lang = data.get("lang", DEFAULT_LANGUAGE)
    target = getattr(event, "message", event)
    try:
        response = await api.get_citizen(event.from_user.id, api.actor_headers(event))
    except api.API_ERRORS:
        response = None

    if response is None or (not response.ok and response.status != NOT_LINKED_STATUS):
        # A temporary outage must not destroy the user's half-written complaint.
        await target.answer(t(lang, "service_unavailable"))
        return None

    citizen = response.data if response.ok else None
    if not citizen or (data.get("citizen_id") and data["citizen_id"] != citizen["id"]):
        await state.clear()
        await target.answer(t(lang, "identity_unverified"))
        return None

    await state.update_data(citizen_id=citizen["id"])
    return citizen["id"]
