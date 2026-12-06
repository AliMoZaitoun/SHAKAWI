"""Add periodic report delivery tracking."""
from alembic import op
import sqlalchemy as sa

revision = "0020_report_telegram_delivery"
down_revision = "0019_authority_expiry"
branch_labels = depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    existing = {column["name"] for column in inspector.get_columns("authority_settings")}
    if "report_last_sent_at" not in existing:
        op.add_column(
            "authority_settings",
            sa.Column("report_last_sent_at", sa.DateTime(timezone=True), nullable=True),
        )
    if "report_last_status" not in existing:
        op.add_column(
            "authority_settings",
            sa.Column("report_last_status", sa.String(length=32),
                      nullable=False, server_default="never"),
        )


def downgrade():
    raise RuntimeError("Downgrade is disabled; restore a verified database backup.")
