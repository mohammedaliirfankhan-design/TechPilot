"""device groups

A small table that puts a PC into a named group (for example "Sales"). It is a separate
table, so the agents table is not touched.

Revision ID: f3c9d5e7a814
Revises: e2b8c4d6f703
Create Date: 2026-12-28 20:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "f3c9d5e7a814"
down_revision: Union[str, Sequence[str], None] = "e2b8c4d6f703"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "device_groups",
        sa.Column("device_id", sa.String(length=128), primary_key=True),
        sa.Column("organization_id", sa.Integer(), nullable=False),
        sa.Column("group_name", sa.String(length=60), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_device_groups_organization_id", "device_groups", ["organization_id"])


def downgrade() -> None:
    op.drop_index("ix_device_groups_organization_id", table_name="device_groups")
    op.drop_table("device_groups")