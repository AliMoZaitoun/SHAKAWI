"""Authority settings table (archive schedule, reports, identity)."""
from alembic import op
import sqlalchemy as sa

revision = "0015_authority_settings"
down_revision = "0014_authority_types_policies"
branch_labels = depends_on = None


def upgrade():
    if "authority_settings" in sa.inspect(op.get_bind()).get_table_names():
        return
    op.create_table(
        "authority_settings",
        sa.Column("directorate_id", sa.Integer(), sa.ForeignKey("directorates.id"), primary_key=True),
        sa.Column("auto_archive_months", sa.Integer(), nullable=True),
        sa.Column("report_enabled", sa.Boolean(), nullable=False, server_default=sa.text("0")),
        sa.Column("report_schedule", sa.String(20), nullable=False, server_default="monthly"),
        sa.Column("report_channel", sa.String(20), nullable=False, server_default="email"),
        sa.Column("report_recipient", sa.String(254), nullable=False, server_default=""),
        sa.Column("report_scope", sa.String(20), nullable=False, server_default="authority"),
        sa.Column("brand_name", sa.String(100), nullable=False, server_default=""),
        sa.Column("brand_primary_color", sa.String(7), nullable=False, server_default=""),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )


def downgrade():
    raise RuntimeError("Downgrade is disabled; restore a verified database backup.")