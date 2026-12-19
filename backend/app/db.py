from sqlalchemy import JSON, Float, Integer, String
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class DeviceRow(Base):
    __tablename__ = "devices"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    updated: Mapped[float] = mapped_column(Float)
    payload: Mapped[dict] = mapped_column(JSON)


class EventRow(Base):
    __tablename__ = "flow_events"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    ts: Mapped[float] = mapped_column(Float, index=True)
    device_id: Mapped[str] = mapped_column(String(64), index=True)
    protocol: Mapped[str] = mapped_column(String(16), index=True)
    payload: Mapped[dict] = mapped_column(JSON)


class AnomalyRow(Base):
    __tablename__ = "anomalies"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)
    ts: Mapped[float] = mapped_column(Float, index=True)
    device_id: Mapped[str] = mapped_column(String(64), index=True)
    severity: Mapped[str] = mapped_column(String(16), index=True)
    status: Mapped[str] = mapped_column(String(24), index=True)
    risk: Mapped[float] = mapped_column(Float)
    payload: Mapped[dict] = mapped_column(JSON)
    notes: Mapped[list] = mapped_column(JSON, default=list)


class BaselineRow(Base):
    """Recent normal behaviour of one live device, so learning survives a restart."""
    __tablename__ = "baselines"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    updated: Mapped[float] = mapped_column(Float)
    features: Mapped[list] = mapped_column(JSON)
    samples: Mapped[list] = mapped_column(JSON)


class UserRow(Base):
    __tablename__ = "users"
    email: Mapped[str] = mapped_column(String(200), primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    password: Mapped[str] = mapped_column(String(200))  # salted scrypt hash
    created: Mapped[float] = mapped_column(Float)


class SnapshotRow(Base):
    __tablename__ = "snapshots"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ts: Mapped[float] = mapped_column(Float, index=True)
    metrics: Mapped[dict] = mapped_column(JSON)
    devices: Mapped[list] = mapped_column(JSON)


def make_engine(url: str) -> AsyncEngine:
    return create_async_engine(url, pool_pre_ping=True)


def make_sessionmaker(engine: AsyncEngine):
    return async_sessionmaker(engine, expire_on_commit=False)


async def init_db(engine: AsyncEngine) -> None:
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
