"""complaint identity verification

Revision ID: 0025_complaint_identity
Revises: 0024_directorate_public_guid
"""
from alembic import op
import sqlalchemy as sa

revision = "0025_complaint_identity"
down_revision = "0024_directorate_public_guid"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("complaints") as batch:
        batch.add_column(sa.Column("identity_file_id", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("identity_verified_at", sa.DateTime(timezone=True), nullable=True))
        batch.add_column(sa.Column("identity_verified_by", sa.BigInteger(), nullable=True))
        batch.add_column(sa.Column("filed_by_telegram_id", sa.BigInteger(), nullable=True))
        batch.create_foreign_key("fk_complaints_identity_verified_by", "employees",
                                 ["identity_verified_by"], ["id"])

    inspector = sa.inspect(op.get_bind())
    indexes = inspector.get_indexes("citizens")
    unique_indexes = [i["name"] for i in indexes
                      if i["unique"] and i["column_names"] == ["phone"]
                      and not i.get("duplicates_constraint")]
    unique_constraints = [c["name"] or "uq_citizens_phone"
                          for c in inspector.get_unique_constraints("citizens")
                          if c["column_names"] == ["phone"]]
    with op.batch_alter_table(
        "citizens", naming_convention={"uq": "uq_%(table_name)s_%(column_0_name)s"},
    ) as batch:
        batch.add_column(sa.Column("telegram_trusted", sa.Boolean(), nullable=False,
                                   server_default=sa.false()))
        for name in unique_indexes:
            batch.drop_index(name)
        for name in unique_constraints:
            batch.drop_constraint(name, type_="unique")
        if not any(i["name"] == "ix_citizens_phone" and not i["unique"] for i in indexes):
            batch.create_index("ix_citizens_phone", ["phone"])

    # Accounts linked so far went through the stricter rules.
    citizens = sa.table("citizens", sa.column("telegram_id"), sa.column("telegram_trusted", sa.Boolean))
    op.execute(citizens.update().where(citizens.c.telegram_id.isnot(None))
               .values(telegram_trusted=True))


def downgrade():
    # The phone constraint is not restored: shared numbers may exist by now.
    with op.batch_alter_table("citizens") as batch:
        batch.drop_column("telegram_trusted")
    with op.batch_alter_table("complaints") as batch:
        batch.drop_constraint("fk_complaints_identity_verified_by", type_="foreignkey")
        for column in ("identity_file_id", "identity_verified_at",
                       "identity_verified_by", "filed_by_telegram_id"):
            batch.drop_column(column)