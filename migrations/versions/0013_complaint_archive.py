"""Add complaint archiving fields."""
from alembic import op
from sqlalchemy import Boolean, Column, DateTime, inspect, text

revision = "0013_complaint_archive"
down_revision = "0012_brand_hero_image_opacity"
branch_labels = depends_on = None


def upgrade():
    inspector = inspect(op.get_bind())
    columns = {c["name"] for c in inspector.get_columns("complaints")}
    if "is_archived" not in columns:
        op.add_column("complaints", Column("is_archived", Boolean(), nullable=False, server_default=text("0")))
    if "archived_at" not in columns:
        op.add_column("complaints", Column("archived_at", DateTime(timezone=True), nullable=True))
    indexes = {i["name"] for i in inspector.get_indexes("complaints")}
    if "ix_complaints_is_archived" not in indexes:
        op.create_index("ix_complaints_is_archived", "complaints", ["is_archived"])


def downgrade():
    raise RuntimeError("Archive downgrade is disabled; restore a verified database backup.")
