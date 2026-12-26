"""Replace the OLD handlers file's content with this (keep its original name).

Existing imports such as `from bot.handlers.<old_name> import router` keep working.
"""
from bot.handlers.citizen import router
from bot.handlers.citizen.common import current_citizen, in_private_chat
from bot.handlers.citizen.detail import (
    complaint_detail_sections, evidence_reply_keyboard, send_complaint_detail,
)
from bot.handlers.citizen.flows import show_complaint_types, show_directorates
from bot.services.api import actor_headers
from bot.services.evidence import (
    MAX_EVIDENCE_DOWNLOAD_BYTES, MAX_EVIDENCE_FILES_PER_DETAIL,
    complaint_evidence_files, send_complaint_evidence_files,
)

__all__ = [
    "router", "actor_headers", "in_private_chat", "current_citizen",
    "complaint_detail_sections", "evidence_reply_keyboard", "send_complaint_detail",
    "complaint_evidence_files", "send_complaint_evidence_files",
    "show_directorates", "show_complaint_types",
    "MAX_EVIDENCE_DOWNLOAD_BYTES", "MAX_EVIDENCE_FILES_PER_DETAIL",
]
