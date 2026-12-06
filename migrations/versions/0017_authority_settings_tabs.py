"""Add grouped upload limits, identity check, and brand profiles per authority."""
from alembic import op
import sqlalchemy as sa

revision = "0017_authority_settings_tabs"
down_revision = "0016_identity_checks"
branch_labels = depends_on = None


def upgrade():
    columns = {column["name"] for column in sa.inspect(op.get_bind()).get_columns("authority_settings")}
    if op.get_bind().dialect.name != "sqlite":
        op.alter_column("authority_settings", "report_scope", existing_type=sa.String(length=20), type_=sa.String(length=32), existing_nullable=False)
    if "upload_limits" not in columns:
        op.add_column("authority_settings", sa.Column("upload_limits", sa.JSON(), nullable=True))
    if "identity_check_enabled" not in columns:
        op.add_column("authority_settings", sa.Column(
            "identity_check_enabled", sa.Boolean(), nullable=False, server_default=sa.true()
        ))
    if "brand_profiles" not in columns:
        op.add_column("authority_settings", sa.Column("brand_profiles", sa.JSON(), nullable=True))
    if "active_brand_profile_id" not in columns:
        op.add_column("authority_settings", sa.Column("active_brand_profile_id", sa.String(64), nullable=True))


def downgrade():
    raise RuntimeError("Downgrade is disabled; restore a verified database backup.")
