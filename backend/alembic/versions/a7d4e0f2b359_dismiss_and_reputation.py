"""dismiss findings and file reputation

- file_findings: dismissed_at / dismissed_by_user_id (the Dismiss button)
- notification_settings: reputation_enabled (opt-in malware-list check)
- file_reputation: cached answers of the public MalwareBazaar list

Revision ID: a7d4e0f2b359
Revises: f6c3d9e1a248
Create Date: 2026-12-02 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "a7d4e0f2b359"
down_revision: Union[str, Sequence[str], None] = "f6c3d9e1a248"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("file_findings", sa.Column("dismissed_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("file_findings", sa.Column("dismissed_by_user_id", sa.Integer(), nullable=True))
    op.create_foreign_key(
        "fk_file_findings_dismissed_by_user",
        "file_findings",
        "users",
        ["dismissed_by_user_id"],
        ["id"],
        ondelete="SET NULL",
    )

    op.add_column(
        "notification_settings",
        sa.Column("reputation_enabled", sa.Boolean(), server_default=sa.false(), nullable=False),
    )

    op.create_table(
        "file_reputation",
        sa.Column("sha256", sa.String(length=64), nullable=False),
        sa.Column("verdict", sa.String(length=16), nullable=False),
        sa.Column("signature", sa.String(length=120), nullable=True),
        sa.Column("file_type", sa.String(length=40), nullable=True),
        sa.Column("tags", sa.String(length=300), nullable=True),
        sa.Column("first_checked_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_checked_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("next_check_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("checks", sa.Integer(), server_default=sa.text("1"), nullable=False),
        sa.PrimaryKeyConstraint("sha256"),
    )
    op.create_index("ix_file_reputation_next_check", "file_reputation", ["next_check_at"])


def downgrade() -> None:
    op.drop_index("ix_file_reputation_next_check", table_name="file_reputation")
    op.drop_table("file_reputation")
    op.drop_column("notification_settings", "reputation_enabled")
    op.drop_constraint("fk_file_findings_dismissed_by_user", "file_findings", type_="foreignkey")
    op.drop_column("file_findings", "dismissed_by_user_id")
    op.drop_column("file_findings", "dismissed_at")
