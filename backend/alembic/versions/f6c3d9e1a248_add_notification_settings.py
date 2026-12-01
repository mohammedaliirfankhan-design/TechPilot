"""add notification settings

Per-account email alert preferences (what to send, to whom, and working hours).

Revision ID: f6c3d9e1a248
Revises: e5b2c8d91f37
Create Date: 2026-12-01 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "f6c3d9e1a248"
down_revision: Union[str, Sequence[str], None] = "e5b2c8d91f37"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "notification_settings",
        sa.Column("organization_id", sa.Integer(), nullable=False),
        sa.Column("email_enabled", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("notify_email", sa.String(length=255), nullable=True),
        sa.Column("cat_files", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("cat_firewall", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("cat_websites", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("cat_offline", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("timezone", sa.String(length=64), server_default="Asia/Kolkata", nullable=False),
        sa.Column("work_days", sa.String(length=20), server_default="1,2,3,4,5", nullable=False),
        sa.Column("work_start", sa.String(length=5), server_default="09:00", nullable=False),
        sa.Column("work_end", sa.String(length=5), server_default="19:00", nullable=False),
        sa.Column("offline_minutes", sa.Integer(), server_default=sa.text("120"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_by_user_id", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["updated_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("organization_id"),
    )


def downgrade() -> None:
    op.drop_table("notification_settings")
