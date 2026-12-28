from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, false, text
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class NotificationSettings(Base):
    """
    Email alert preferences of one account (organization).

    Everything starts switched OFF: the owner chooses what they want.
    Only the account owner can change these (enforced by the API).
    """

    __tablename__ = "notification_settings"

    organization_id: Mapped[int] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"),
        primary_key=True,
    )

    # Master switch for email alerts of every kind.
    email_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )

    # Where alerts go. Empty means "the owner's login email".
    notify_email: Mapped[str | None] = mapped_column(String(255), nullable=True)

    # Which kinds of alert the owner wants.
    cat_files: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    cat_firewall: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    cat_websites: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    cat_offline: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )

    # Opt-in: check the fingerprint (SHA-256) of downloaded files against the
    # public MalwareBazaar list of known malware. Only the fingerprint is sent.
    reputation_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )

    # Opt-in: email when someone signs in to the console from a browser or
    # place that has not been used in the last 30 days.
    signin_alerts_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )

    # Opt-in: alerts for a PC whose disk is nearly full, or whose CPU or memory
    # stays high. The limits are the owner's.
    cat_resources: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    # Opt-in: alert when a PC starts listening on a port it has not had open lately.
    cat_network: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    resource_disk_percent: Mapped[int] = mapped_column(
        Integer, nullable=False, default=90, server_default=text("90")
    )
    resource_cpu_percent: Mapped[int] = mapped_column(
        Integer, nullable=False, default=90, server_default=text("90")
    )
    resource_memory_percent: Mapped[int] = mapped_column(
        Integer, nullable=False, default=90, server_default=text("90")
    )
    resource_minutes: Mapped[int] = mapped_column(
        Integer, nullable=False, default=10, server_default=text("10")
    )

    # Working hours, used by the "PC went quiet" alert.
    timezone: Mapped[str] = mapped_column(
        String(64), nullable=False, default="Asia/Kolkata", server_default="Asia/Kolkata"
    )
    work_days: Mapped[str] = mapped_column(
        String(20), nullable=False, default="1,2,3,4,5", server_default="1,2,3,4,5"
    )  # ISO weekdays, Monday = 1
    work_start: Mapped[str] = mapped_column(
        String(5), nullable=False, default="09:00", server_default="09:00"
    )
    work_end: Mapped[str] = mapped_column(
        String(5), nullable=False, default="19:00", server_default="19:00"
    )
    offline_minutes: Mapped[int] = mapped_column(
        Integer, nullable=False, default=120, server_default=text("120")
    )

    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )

    updated_by_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
