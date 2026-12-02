from datetime import datetime, timezone

from sqlalchemy import DateTime, Index, Integer, String, text
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


def _now() -> datetime:
    return datetime.now(timezone.utc)


class FileReputation(Base):
    """
    What the public MalwareBazaar list (abuse.ch) said about one file fingerprint.

    The key is a SHA-256 fingerprint only: it is not tied to an account, a
    device or a file name, so one answer serves everybody and nothing private
    is stored here.
    """

    __tablename__ = "file_reputation"

    __table_args__ = (Index("ix_file_reputation_next_check", "next_check_at"),)

    sha256: Mapped[str] = mapped_column(String(64), primary_key=True)

    # "malicious" = the list knows this file as malware.
    # "not_listed" = the list does not know it (which is not a guarantee).
    verdict: Mapped[str] = mapped_column(String(16), nullable=False)

    signature: Mapped[str | None] = mapped_column(String(120), nullable=True)
    file_type: Mapped[str | None] = mapped_column(String(40), nullable=True)
    tags: Mapped[str | None] = mapped_column(String(300), nullable=True)

    first_checked_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_now
    )
    last_checked_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_now
    )

    # When to ask again. New malware is added to the list every day, so a
    # file that is unknown today is asked about again a few times. None = done.
    next_check_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    checks: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default=text("1")
    )
