"""Add stable citizen complaint portals and inheritable complaint types."""
from alembic import op
import sqlalchemy as sa


revision = "0021_citizen_portal_and_type_inheritance"
down_revision = "0020_report_telegram_delivery"
branch_labels = depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    citizen_columns = {column["name"] for column in inspector.get_columns("citizens")}
    if "complaints_portal_id" not in citizen_columns:
        op.add_column("citizens", sa.Column("complaints_portal_id", sa.String(length=32), nullable=True))
    citizen_indexes = {index["name"] for index in inspector.get_indexes("citizens")}
    if "ix_citizens_complaints_portal_id" not in citizen_indexes:
        op.create_index("ix_citizens_complaints_portal_id", "citizens", ["complaints_portal_id"], unique=True)

    type_columns = {column["name"] for column in inspector.get_columns("complaint_types")}
    if "inherit_to_children" not in type_columns:
        op.add_column(
            "complaint_types",
            sa.Column("inherit_to_children", sa.Boolean(), nullable=False, server_default=sa.false()),
        )
        # Preserve the behavior existing root-owned types had before explicit
        # child inheritance was configurable.
        op.execute(
            "UPDATE complaint_types SET inherit_to_children = 1 "
            "WHERE directorate_id IN (SELECT id FROM directorates WHERE parent_id IS NULL)"
        )


def downgrade():
    raise RuntimeError("Downgrade is disabled; restore a verified database backup.")
