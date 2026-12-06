"""Authority-level complaint types and creation policies."""
from alembic import op
from sqlalchemy import Boolean, Column, ForeignKey, Integer, inspect, text

revision = "0014_authority_types_policies"
down_revision = "0013_complaint_archive"
branch_labels = depends_on = None


def upgrade():
    inspector = inspect(op.get_bind())
    type_cols = {c["name"] for c in inspector.get_columns("complaint_types")}
    if "directorate_id" not in type_cols:
        with op.batch_alter_table("complaint_types") as batch:
            batch.add_column(Column("directorate_id", Integer(), nullable=True))
            batch.create_foreign_key("fk_complaint_types_directorate_id", "directorates", ["directorate_id"], ["id"])
            batch.create_index("ix_complaint_types_directorate_id", ["directorate_id"])
    dir_cols = {c["name"] for c in inspector.get_columns("directorates")}
    for name in ("allow_type_creation", "allow_employee_creation"):
        if name not in dir_cols:
            op.add_column("directorates", Column(name, Boolean(), nullable=False, server_default=text("1")))


def downgrade():
    raise RuntimeError("Downgrade is disabled; restore a verified database backup.")