"""new open port alerts

Adds the "New open ports" alert switch to notification_settings.

Revision ID: e2b8c4d6f703
Revises: d1a7b3c5e692
Create Date: 2026-12-28 18:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "e2b8c4d6f703"
down_revision: Union[str, Sequence[str], None] = "d1a7b3c5e692"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "notification_settings",
        sa.Column("cat_network", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("notification_settings", "cat_network")