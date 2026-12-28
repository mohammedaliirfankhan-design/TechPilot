"""team invites

Revision ID: a5e1f7c9d036
Revises: f3c9d5e7a814
Create Date: 2026-12-28 21:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "a5e1f7c9d036"
down_revision: Union[str, Sequence[str], None] = "f3c9d5e7a814"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "team_invites",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("organization_id", sa.Integer(), sa.ForeignKey("organizations.id"), nullable=False),
        sa.Column("email", sa.String(length=255), nullable=False),
        sa.Column("role", sa.String(length=30), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_team_invites_organization_id", "team_invites", ["organization_id"])
    op.create_index("ix_team_invites_token_hash", "team_invites", ["token_hash"], unique=True)


def downgrade() -> None:
    op.drop_index("ix_team_invites_token_hash", table_name="team_invites")
    op.drop_index("ix_team_invites_organization_id", table_name="team_invites")
    op.drop_table("team_invites")