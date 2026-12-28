"""resource alerts

Adds the "Resources" alert switch and its limits to notification_settings, and an
index so the alert check can read recent telemetry of one PC quickly.

Revision ID: d1a7b3c5e692
Revises: c9f6a2b4d581
Create Date: 2026-12-28 16:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "d1a7b3c5e692"
down_revision: Union[str, Sequence[str], None] = "c9f6a2b4d581"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "notification_settings",
        sa.Column("cat_resources", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "notification_settings",
        sa.Column("resource_disk_percent", sa.Integer(), nullable=False, server_default=sa.text("90")),
    )
    op.add_column(
        "notification_settings",
        sa.Column("resource_cpu_percent", sa.Integer(), nullable=False, server_default=sa.text("90")),
    )
    op.add_column(
        "notification_settings",
        sa.Column("resource_memory_percent", sa.Integer(), nullable=False, server_default=sa.text("90")),
    )
    op.add_column(
        "notification_settings",
        sa.Column("resource_minutes", sa.Integer(), nullable=False, server_default=sa.text("10")),
    )
    op.create_index(
        "ix_telemetry_device_collected",
        "telemetry",
        ["device_id", "collected_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_telemetry_device_collected", table_name="telemetry")
    op.drop_column("notification_settings", "resource_minutes")
    op.drop_column("notification_settings", "resource_memory_percent")
    op.drop_column("notification_settings", "resource_cpu_percent")
    op.drop_column("notification_settings", "resource_disk_percent")
    op.drop_column("notification_settings", "cat_resources")