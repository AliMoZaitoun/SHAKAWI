"""Identity photo check results (additive)."""
from alembic import op
import sqlalchemy as sa

revision = "0016_identity_checks"
down_revision = "0015_authority_settings"
branch_labels = depends_on = None


def upgrade():
    if "identity_checks" in sa.inspect(op.get_bind()).get_table_names():
        return
    op.create_table(
        "identity_checks",
        sa.Column("citizen_id", sa.Integer(), sa.ForeignKey("citizens.id"), primary_key=True),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("first_name_match", sa.Boolean(), nullable=True),
        sa.Column("last_name_match", sa.Boolean(), nullable=True),
        sa.Column("national_id_match", sa.Boolean(), nullable=True),
        sa.Column("reasons", sa.Text(), nullable=False, server_default=""),
        sa.Column("checked_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )


def downgrade():
    raise RuntimeError("Downgrade is disabled; restore a verified database backup.")
