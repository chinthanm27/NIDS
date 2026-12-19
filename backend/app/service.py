"""Background runner: ticks the engine, persists to the database, fans out over WebSockets."""
from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

from fastapi import WebSocket
from sqlalchemy import delete, select

from .config import Settings
from .db import AnomalyRow, BaselineRow, DeviceRow, EventRow, SnapshotRow
from .detector import FEATURES
from .engine import Engine, TickResult

log = logging.getLogger("netsentinel")
WS_EVENT_CAP = 80
BASELINE_MAX_AGE_S = 14 * 86400  # habits change: after two weeks away, learn again


class Hub:
    def __init__(self) -> None:
        self.clients: set[WebSocket] = set()

    async def broadcast(self, message: dict[str, Any]) -> None:
        dead = []
        for ws in list(self.clients):
            try:
                await ws.send_json(message)
            except Exception:  # client went away mid-send
                dead.append(ws)
        for ws in dead:
            self.clients.discard(ws)


class Service:
    def __init__(self, settings: Settings, sessionmaker) -> None:
        self.settings = settings
        self.sessionmaker = sessionmaker
        self.engine = Engine(seed=settings.seed, simulate=settings.data_mode == "demo",
                             tick_seconds=settings.tick_seconds,
                             learn_ticks=max(10, int(settings.learn_seconds / settings.tick_seconds)))
        self.hub = Hub()
        self.task: asyncio.Task | None = None
        self.db_ok = True
        self.db_error: str | None = None
        self.started_at = time.time()

    async def start(self) -> None:
        if self.engine.simulate and self.settings.warmup_ticks:
            await asyncio.to_thread(self.engine.warmup, self.settings.warmup_ticks)
        if not self.engine.simulate:
            await self.load_baseline()
        await self.persist_devices()
        if self.settings.run_loop:
            self.task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        if self.task:
            self.task.cancel()
            try:
                await self.task
            except asyncio.CancelledError:
                pass

    async def _loop(self) -> None:
        while True:
            started = time.perf_counter()
            try:
                await self.step()
            except Exception:  # keep the stream alive; failures are logged and surfaced via /health
                log.exception("tick failed")
            await asyncio.sleep(max(0.05, self.settings.tick_seconds - (time.perf_counter() - started)))

    async def step(self) -> TickResult:
        result = self.engine.tick()
        await self.persist(result)
        if self.engine.baseline_dirty and not self.engine.simulate:
            self.engine.baseline_dirty = False
            await self.save_baseline()
        message = {
            "type": "tick", "metrics": result.metrics, "events": result.events[-WS_EVENT_CAP:],
            "anomalies": result.anomalies, "devices": result.devices,
        }
        if self.engine.topology_dirty:  # live mode discovers devices while running
            self.engine.topology_dirty = False
            message["topology"] = self.engine.topology()
            await self.persist_devices()
        await self.hub.broadcast(message)
        return result

    async def load_baseline(self) -> None:
        try:
            async with self.sessionmaker() as s:
                rows = (await s.execute(select(BaselineRow).where(
                    BaselineRow.updated > time.time() - BASELINE_MAX_AGE_S))).scalars()
                saved = {r.id: r.samples for r in rows if r.features == FEATURES}
            await asyncio.to_thread(self.engine.restore_baseline, saved)
        except Exception as exc:
            self._db_failed(exc)

    async def save_baseline(self) -> None:
        try:
            async with self.sessionmaker() as s:
                for device_id, samples in self.engine.export_baseline().items():
                    await s.merge(BaselineRow(id=device_id, updated=time.time(), features=FEATURES, samples=samples))
                await s.commit()
        except Exception as exc:
            self._db_failed(exc)

    async def persist_devices(self) -> None:
        try:
            async with self.sessionmaker() as s:
                for d in self.engine.devices.values():
                    await s.merge(DeviceRow(id=d["id"], updated=time.time(), payload=d))
                await s.commit()
        except Exception as exc:
            self._db_failed(exc)

    async def persist(self, r: TickResult) -> None:
        try:
            async with self.sessionmaker() as s:
                s.add_all([EventRow(id=e["id"], ts=e["ts"], device_id=e["deviceId"], protocol=e["protocol"], payload=e)
                           for e in r.events])
                s.add_all([AnomalyRow(id=a["id"], ts=a["ts"], device_id=a["deviceId"], severity=a["severity"],
                                      status=a["status"], risk=a["riskScore"], payload=a, notes=[])
                           for a in r.anomalies])
                s.add(SnapshotRow(ts=r.metrics["ts"], metrics=r.metrics,
                                  devices=[{"id": d["id"], "status": d["status"], "risk": d["risk"]} for d in r.devices]))
                if self.engine.tick_no % 300 == 0:
                    cutoff = time.time() - self.settings.retention_hours * 3600
                    await s.execute(delete(EventRow).where(EventRow.ts < cutoff))
                    await s.execute(delete(SnapshotRow).where(SnapshotRow.ts < cutoff))
                await s.commit()
            self.db_ok, self.db_error = True, None
        except Exception as exc:
            self._db_failed(exc)

    def _db_failed(self, exc: Exception) -> None:
        if self.db_ok:
            log.error("database write failed: %s", exc)
        self.db_ok, self.db_error = False, str(exc).splitlines()[0][:200]

    async def anomaly_rows(self, **filters) -> list[AnomalyRow]:
        async with self.sessionmaker() as s:
            # demo and live rows may share a database; never mix them
            q = (select(AnomalyRow).where(AnomalyRow.payload["simulated"].as_boolean() == self.engine.simulate)
                 .order_by(AnomalyRow.ts.desc()).limit(filters.get("limit", 200)))
            if filters.get("status"):
                q = q.where(AnomalyRow.status == filters["status"])
            if filters.get("severity"):
                q = q.where(AnomalyRow.severity == filters["severity"])
            if filters.get("device_id"):
                q = q.where(AnomalyRow.device_id == filters["device_id"])
            return list((await s.execute(q)).scalars())
