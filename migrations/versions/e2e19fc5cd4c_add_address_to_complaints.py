"""add address to complaints"""
from alembic import op
import sqlalchemy as sa
revision = 'e2e19fc5cd4c'
down_revision = '0025_complaint_identity'
branch_labels = None
depends_on = None

def upgrade() -> None:
    op.add_column("complaints", sa.Column("address", sa.String(length=300), nullable=True))


def downgrade() -> None:
    op.drop_column("complaints", "address")