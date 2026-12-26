"""Turn a complaint from the API into Telegram messages."""
from html import escape

from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

from bot.i18n import t
from bot.keyboards.inline import format_complaint_duration
from bot.services.evidence import send_complaint_evidence_files


# Telegram rejects messages over 4096 characters.
MESSAGE_LIMIT = 4000


def _chunks(text, limit=3500):
    text = str(text or "")
    return [text[index:index + limit] for index in range(0, len(text), limit)] or [""]


def complaint_detail_sections(complaint, lang):
    status = t(lang, f"status_{str(complaint.get('status', '')).lower()}")
    priority = t(lang, f"priority_{str(complaint.get('priority', '')).lower()}")
    visibility = t(
        lang, "visibility_public" if complaint.get("is_public") else "visibility_private",
    )
    summary = (
        f"{t(lang, 'complaint_details_title')}\n\n"
        f"{t(lang, 'comp_title_label')} {escape(str(complaint.get('title', '')))}\n"
        f"{t(lang, 'comp_cat_label')} {escape(str(complaint.get('category', '')))}\n"
        f"{t(lang, 'comp_status_label')} <b>{escape(status)}</b>\n"
        f"{t(lang, 'comp_code_label')} <code>{escape(str(complaint.get('tracking_code', '')))}</code>\n"
        f"{t(lang, 'comp_progress_label')} <b>{complaint.get('progress', 0)}%</b>\n"
        f"{t(lang, 'comp_privacy_label')} <b>{escape(visibility)}</b>"
    )

    sections = [
        (t(lang, "comp_details_label"), str(complaint.get("details") or "")),
    ]
    complaint_type = complaint.get("complaint_type") or {}
    duration = complaint_type.get("sla_duration_minutes")
    if complaint_type:
        if duration:
            value = format_complaint_duration(duration, lang)
            sections.append((
                t(lang, "estimated_duration_label"),
                t(lang, "estimated_duration", duration=value),
            ))
        elif complaint_type.get("is_system"):
            sections.append((
                t(lang, "estimated_duration_label"),
                t(lang, "no_sla_for_other"),
            ))
        else:
            sections.append((
                t(lang, "estimated_duration_label"),
                t(lang, "sla_not_set"),
            ))
        if complaint_type.get("description"):
            sections.append((
                t(lang, "comp_cat_label").replace("<b>", "").replace("</b>", ""),
                str(complaint_type["description"]),
            ))
    visible_notes = [
        note for note in complaint.get("notes") or []
        if note.get("audience") != "internal" and not note.get("is_internal")
    ]
    if visible_notes:
        notes_text = "\n\n".join(
            f"{t(lang, 'note_audience_public' if note.get('audience') == 'public' else 'note_audience_private')}\n"
            f"{note.get('note', '')}"
            for note in visible_notes
        )
        sections.append((t(lang, "updates_label"), notes_text))
    elif complaint.get("admin_notes"):
        sections.append((t(lang, "admin_note_label"), str(complaint["admin_notes"])))
    if complaint.get("resolution_report"):
        sections.append((t(lang, "resolution_report_label"), str(complaint["resolution_report"])))

    attachments = complaint.get("attachments") or []
    if attachments:
        attachment_text = "\n".join(
            f"• {item.get('name') or t(lang, 'evidence_file_label')} "
            f"({item.get('file_type') or 'unknown'})"
            + (f" · {t(lang, 'retention_file_purged')}"
               if item.get("is_available") is False else "")
            for item in attachments
        )
        sections.append((t(lang, "attachments_label"), attachment_text))

    requests = complaint.get("evidence_requests") or []
    evidence_lines = []
    for request in requests:
        status_key = f"evidence_status_{str(request.get('status', '')).lower()}"
        request_status = t(lang, status_key) or str(request.get("status", ""))
        evidence_lines.extend([
            f"{t(lang, 'evidence_request_label')} · {request_status}",
            str(request.get("prompt") or ""),
        ])
        for reply in request.get("replies") or []:
            if reply.get("text"):
                evidence_lines.extend([
                    t(lang, "evidence_reply_label"),
                    str(reply["text"]),
                ])
            for item in reply.get("attachments") or []:
                evidence_lines.append(
                    f"• {item.get('name') or t(lang, 'evidence_file_label')} "
                    f"({item.get('file_type') or 'unknown'})"
                )
    if evidence_lines:
        sections.append((t(lang, "evidence_requests_label"), "\n\n".join(evidence_lines)))
    return summary, sections


def pack_messages(summary, sections, lang):
    """Join the summary and sections into as few messages as Telegram allows."""
    messages = [summary]
    for label, body in sections:
        for index, chunk in enumerate(_chunks(body)):
            heading = label if index == 0 else t(lang, "continued_label")
            block = f"{heading}\n{escape(chunk)}"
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
        await message.edit_text(first, reply_markup=keyboard, parse_mode="HTML")
    else:
        await message.answer(first, reply_markup=keyboard, parse_mode="HTML")
    for text in rest:
        await message.answer(text, parse_mode="HTML")
    if session is not None:
        await send_complaint_evidence_files(message, session, complaint, lang)