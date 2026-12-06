"""Track additional phone numbers without merging citizen records."""
from alembic import op
import sqlalchemy as sa


revision = "0023_citizen_additional_phones"
down_revision = "0022_archive_week_interval"
branch_labels = depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    if "citizen_phones" in inspector.get_table_names():
        return
    op.create_table(
        "citizen_phones",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("citizen_id", sa.Integer(), sa.ForeignKey("citizens.id", ondelete="CASCADE"), nullable=False),
        sa.Column("phone", sa.String(length=20), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.UniqueConstraint("phone", name="uq_citizen_phones_phone"),
    )
    op.create_index("ix_citizen_phones_citizen_id", "citizen_phones", ["citizen_id"])
    op.execute(
        "INSERT INTO citizen_phones (citizen_id, phone) "
        "SELECT id, phone FROM citizens WHERE phone IS NOT NULL"
    )


def downgrade():
    raise RuntimeError("Downgrade is disabled; restore a verified database backup.")
