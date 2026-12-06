"""Add authority access expiry timestamp."""
from alembic import op
import sqlalchemy as sa

revision = "0019_authority_expiry"
down_revision = "0018_ui_translations"
branch_labels = depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    if "access_expires_at" not in {column["name"] for column in inspector.get_columns("directorates")}:
        op.add_column("directorates", sa.Column("access_expires_at", sa.DateTime(timezone=True), nullable=True))


def downgrade():
    raise RuntimeError("Downgrade is disabled; restore a verified database backup.")