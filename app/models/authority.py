from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, JSON, String
from sqlalchemy.sql import func

from app.db.base import Base


class AuthoritySettings(Base):
    """Per-authority settings. Identity fields are only used on parent authorities."""
    __tablename__ = "authority_settings"

    directorate_id = Column(Integer, ForeignKey("directorates.id"), primary_key=True)
    # Legacy archive interval in months, retained for existing API clients.
    auto_archive_months = Column(Integer, nullable=True)
    # Current archive interval in days: None = off, otherwise 7, 30 or 90.
    auto_archive_days = Column(Integer, nullable=True)
    # Periodic report. Delivery to real recipients stays disabled until separately approved.
    report_enabled = Column(Boolean, nullable=False, default=False, server_default="0")
    report_schedule = Column(String(20), nullable=False, default="monthly", server_default="monthly")
    report_channel = Column(String(20), nullable=False, default="email", server_default="email")
    report_recipient = Column(String(254), nullable=False, default="", server_default="")
    report_scope = Column(String(32), nullable=False, default="authority", server_default="authority")
    report_last_sent_at = Column(DateTime(timezone=True), nullable=True)
    report_last_status = Column(String(32), nullable=False, default="never", server_default="never")
    # Visual identity of a parent authority (children inherit it fully).
    brand_name = Column(String(100), nullable=False, default="", server_default="")
    brand_primary_color = Column(String(7), nullable=False, default="", server_default="")
    upload_limits = Column(JSON, nullable=True)
    identity_check_enabled = Column(Boolean, nullable=False, default=True, server_default="1")
    brand_profiles = Column(JSON, nullable=True)
    active_brand_profile_id = Column(String(64), nullable=True)
    updated_at = Column(DateTime(timezone=True), onupdate=func.now(), server_default=func.now())