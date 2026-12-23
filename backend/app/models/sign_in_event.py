from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, false
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class SignInEvent(Base):
    """
    One sign-in attempt on the console, for an existing account.

    Used for the "Recent sign-ins" list and to notice a browser or place that
    has not been used before. Kept for 90 days.
    """

    __tablename__ = "sign_in_events"

    __table_args__ = (
        Index("ix_sign_in_events_user_time", "user_id", "occurred_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )

    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )

    # SUCCESS, BAD_PASSWORD or BAD_CODE
    outcome: Mapped[str] = mapped_column(String(16), nullable=False)

    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)

    # "Chrome on Windows": no version numbers, so a browser update is not a new device.
    browser: Mapped[str | None] = mapped_column(String(80), nullable=True)

    user_agent: Mapped[str | None] = mapped_column(String(300), nullable=True)

    new_device: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )