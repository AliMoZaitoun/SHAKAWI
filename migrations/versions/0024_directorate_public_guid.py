"""Give every authority an opaque public GUID used by public pages and QR codes."""
from uuid import uuid4

from alembic import op
import sqlalchemy as sa


revision = "0024_directorate_public_guid"
down_revision = "0023_citizen_additional_phones"
branch_labels = depends_on = None


def upgrade():
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "directorates" not in inspector.get_table_names():
        return
    columns = {col["name"] for col in inspector.get_columns("directorates")}
    if "public_id" not in columns:
        # SQLite cannot ADD COLUMN with a non-constant default (e.g.
        # randomblob) on a populated table, so add it plain-nullable and
        # backfill from Python. New rows get their GUID from the ORM
        # default / before_insert listener in app.models.access.
        op.add_column("directorates", sa.Column("public_id", sa.String(length=32), nullable=True))

    # Backfill every existing row that still has no public id.
    for (row_id,) in bind.execute(sa.text("SELECT id FROM directorates WHERE public_id IS NULL")).fetchall():
        bind.execute(
            sa.text("UPDATE directorates SET public_id = :guid WHERE id = :id"),
            {"guid": uuid4().hex, "id": row_id},
        )

    inspector2 = sa.inspect(bind)
    existing_indexes = {ix["name"] for ix in inspector2.get_indexes("directorates")}
    if "ix_directorates_public_id" not in existing_indexes:
        op.create_index("ix_directorates_public_id", "directorates", ["public_id"], unique=True)


def downgrade():
    raise RuntimeError("Downgrade is disabled; restore a verified database backup.")
