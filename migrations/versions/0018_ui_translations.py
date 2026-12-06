"""Add database-backed translations for every static UI phrase."""
from alembic import op
import sqlalchemy as sa

revision = "0018_ui_translations"
down_revision = "0017_authority_settings_tabs"
branch_labels = depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    if "ui_translations" in inspector.get_table_names():
        return
    op.create_table(
        "ui_translations",
        sa.Column("language_code", sa.String(length=35),
                  sa.ForeignKey("languages.code", ondelete="CASCADE"), nullable=False),
        sa.Column("source_text", sa.String(length=500), nullable=False),
        sa.Column("translated_text", sa.Text(), nullable=False),
        sa.PrimaryKeyConstraint("language_code", "source_text"),
    )


def downgrade():
    raise RuntimeError("Downgrade is disabled; restore a verified database backup.")
