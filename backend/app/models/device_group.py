from datetime import datetime, timezone

from sqlalchemy import DateTime, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class DeviceGroup(Base):
    """Which named group (for example "Sales") a PC belongs to. A PC is in at most one group."""

    __tablename__ = "device_groups"

    device_id: Mapped[str] = mapped_column(String(128), primary_key=True)

    organization_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)

    group_name: Mapped[str] = mapped_column(String(60), nullable=False)

    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )