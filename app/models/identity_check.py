from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.sql import func

from app.db.base import Base


class IdentityCheck(Base):
    """Result of the automatic check of a citizen's uploaded ID photo.

    This is an aid for the employee, not proof of authenticity. status values:
    verified | review | unchecked (OCR unavailable). Photos that do not look like a
    Syrian ID card are rejected at upload time and never stored.
    """

    __tablename__ = "identity_checks"

    citizen_id = Column(Integer, ForeignKey("citizens.id"), primary_key=True)
    status = Column(String(20), nullable=False)
    first_name_match = Column(Boolean, nullable=True)
    last_name_match = Column(Boolean, nullable=True)
    national_id_match = Column(Boolean, nullable=True)
    reasons = Column(Text, nullable=False, default="")
    checked_at = Column(DateTime(timezone=True), server_default=func.now())
