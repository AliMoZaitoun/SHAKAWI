"""Add a day-based archive interval, including weekly archiving."""
from alembic import op
import sqlalchemy as sa


revision = "0022_archive_week_interval"
down_revision = "0021_citizen_portal_and_type_inheritance"
branch_labels = depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    columns = {column["name"] for column in inspector.get_columns("authority_settings")}
    if "auto_archive_days" not in columns:
        op.add_column("authority_settings", sa.Column("auto_archive_days", sa.Integer(), nullable=True))
        op.execute(
            "UPDATE authority_settings SET auto_archive_days = auto_archive_months * 30 "
            "WHERE auto_archive_months IS NOT NULL"
        )


def downgrade():
    raise RuntimeError("Downgrade is disabled; restore a verified database backup.")
