"""Turn a complaint from the API into clean, readable Telegram messages."""
from html import escape

from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

from bot.i18n import t
from bot.keyboards.inline import format_complaint_duration
from bot.services.evidence import send_complaint_evidence_files


# Telegram rejects messages over 4096 characters.
MESSAGE_LIMIT = 4000
EXPANDABLE_THRESHOLD = 280
DIVIDER = "────────────"


def _chunks(text, limit=3500):
    text = str(text or "")
    return [text[index:index + limit] for index in range(0, len(text), limit)] or [""]


def _progress_bar(percent):
    filled = max(0, min(10, round(percent / 10)))
    return "▰" * filled + "▱" * (10 - filled) + f" {percent}%"


def _summary(complaint, lang):
    """Clear, scannable header with explicit labels."""
    status_code = str(complaint.get("status", "")).lower()
    status_text = escape(t(lang, f"status_{status_code}"))
    title = escape(str(complaint.get("title", "")))
    category = escape(str(complaint.get("category", "")))
    tracking = escape(str(complaint.get("tracking_code", "")))

    lines = [f"<b>{title}</b>"]
    if category:
        lines.append(f"<b>{escape(t(lang, 'card_category'))}:</b> {category}")
    lines.append(f"<b>{escape(t(lang, 'card_status'))}:</b> {status_text}")

    progress = int(complaint.get("progress") or 0)
    if progress:
        lines.append(_progress_bar(progress))

    duration = (complaint.get("complaint_type") or {}).get("sla_duration_minutes")
    if duration:
        value = format_complaint_duration(duration, lang)
        lines.append(t(lang, "estimated_duration", duration=value))

    files = complaint.get("attachments") or []
    if files:
        lines.append(t(lang, "card_files", count=len(files)))
        if any(item.get("is_available") is False for item in files):
            lines.append(t(lang, "retention_file_purged"))

    lines.append(f"<b>{escape(t(lang, 'card_tracking_code'))}:</b> <code>{tracking}</code>")
    lines.append(DIVIDER)
    return "\n".join(lines)


def _exchange_html(index, request, lang):
    """Format one completed evidence request cleanly with bold labels."""
    prompt = escape(str(request.get("prompt") or "").strip())
    req_label = escape(t(lang, "card_request_item", index=index))
    reply_label = escape(t(lang, "card_reply_label"))
    lines = [f"<b>{req_label}</b> {prompt}"]
    for reply in request.get("replies") or []:
        reply_text = escape(str(reply.get("text") or "").strip())
        files = reply.get("attachments") or []
        if reply_text:
            lines.append(f"<b>{reply_label}</b> {reply_text}")
        if files:
            files_text = escape(t(lang, "card_reply_files", count=len(files)))
            if reply_text:
                lines.append(files_text)
            else:
                lines.append(f"<b>{reply_label}</b> {files_text}")
    return "\n".join(lines)


def complaint_detail_sections(complaint, lang):
    """Summary plus (label, body, already_html) sections, most important first."""
    sections = []
    requests = complaint.get("evidence_requests") or []
    pending = [r for r in requests if r.get("status") == "pending"]
    if pending:
        sections.append((
            t(lang, "card_action_needed"),
            "\n\n".join(str(r.get("prompt") or "") for r in pending),
            False,
        ))
    if complaint.get("resolution_report"):
        sections.append((
            t(lang, "resolution_report_label"),
            str(complaint["resolution_report"]),
            False,
        ))

    notes = [
        str(note.get("note") or "").strip()
        for note in complaint.get("notes") or []
        if note.get("audience") != "internal" and not note.get("is_internal")
    ]
    notes = [n for n in notes if n]
    if notes:
        sections.append((
            t(lang, "updates_label"),
            "\n\n".join(notes),
            False,
        ))
    elif complaint.get("admin_notes"):
        sections.append((
            t(lang, "admin_note_label"),
            str(complaint["admin_notes"]),
            False,
        ))

    details = str(complaint.get("details") or "").strip() or t(lang, "card_no_details")
    sections.append((t(lang, "comp_details_label"), details, False))
    if complaint.get("address"):
        sections.append((t(lang, "comp_location_label"), str(complaint["address"]), False))
    elif complaint.get("latitude") is not None and complaint.get("longitude") is not None:
        lat, lng = complaint["latitude"], complaint["longitude"]
        map_link = f'<a href="https://maps.google.com/?q={lat},{lng}">{escape(t(lang, "view_on_map"))}</a>'
        sections.append((t(lang, "comp_location_label"), map_link, True))

    answered = [r for r in requests if r.get("status") != "pending"]
    if answered:
        history_html = "\n\n".join(
            _exchange_html(idx, req, lang)
            for idx, req in enumerate(answered, start=1)
        )
        sections.append((
            f"{DIVIDER}\n{t(lang, 'card_history', count=len(answered))}",
            history_html,
            True,
        ))
    return _summary(complaint, lang), sections


def _render_block(heading, body, already_html=False):
    safe_body = body if already_html else escape(body)
    if len(body) > EXPANDABLE_THRESHOLD and not already_html:
        return f"{heading}\n<blockquote expandable>{safe_body}</blockquote>"
    return f"{heading}\n{safe_body}"


def pack_messages(summary, sections, lang):
    """Join the summary and sections into clean, readable Telegram messages."""
    messages = [summary]
    for label, body, already_html in sections:
        chunks = [body] if already_html else _chunks(body)
        for index, chunk in enumerate(chunks):
            heading = label if index == 0 else t(lang, "continued_label")
            block = _render_block(heading, chunk, already_html=already_html)
            if len(messages[-1]) + len(block) + 2 <= MESSAGE_LIMIT:
                messages[-1] += f"\n\n{block}"
            else:
                messages.append(block)
    return messages


def evidence_reply_keyboard(complaint, lang, enabled):
    if not enabled:
        return None
    pending = [
        request for request in complaint.get("evidence_requests") or []
        if request.get("status") == "pending"
    ]
    if not pending:
        return None
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(
            text=t(lang, "btn_reply_evidence"),
            callback_data=f"evidence_{complaint['id']}_{request['id']}",
        )]
        for request in pending
    ])


async def send_complaint_detail(
    message, complaint, lang, *, session=None, edit=False, allow_evidence_reply=False,
):
    summary, sections = complaint_detail_sections(complaint, lang)
    keyboard = evidence_reply_keyboard(complaint, lang, allow_evidence_reply)
    first, *rest = pack_messages(summary, sections, lang)
    if edit:
        await message.edit_text(first, reply_markup=keyboard, parse_mode="HTML", disable_web_page_preview=True)
    else:
        await message.answer(first, reply_markup=keyboard, parse_mode="HTML", disable_web_page_preview=True)
    for text in rest:
        await message.answer(text, parse_mode="HTML", disable_web_page_preview=True)
    if session is not None:
        await send_complaint_evidence_files(message, session, complaint, lang)