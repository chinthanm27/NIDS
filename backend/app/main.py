from __future__ import annotations

import asyncio
import secrets
import time
from contextlib import asynccontextmanager
from typing import Any, Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError

from .accounts import DUMMY_HASH, Throttle, Tokens, check_password, hash_password
from .config import DEFAULT_SECRET, Settings, get_settings
from .db import AnomalyRow, EventRow, SnapshotRow, UserRow, init_db, make_engine, make_sessionmaker
from .monitor import Monitor
from .online import AccountError, OnlineAccounts
from .service import Service

AnomalyStatus = Literal["open", "investigating", "acknowledged", "false_positive", "resolved"]


class Login(BaseModel):
    email: str = Field(max_length=200)
    password: str = Field(max_length=200)


class Register(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    email: str = Field(max_length=200, pattern=r"^[^\s@|]+@[^\s@|]+\.[^\s@|]+$")
    password: str = Field(min_length=8, max_length=200)


class AnomalyPatch(BaseModel):
    status: AnomalyStatus


class NoteIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    author: str = "SOC Analyst"


class FlowIn(BaseModel):
    src_ip: str
    dst_ip: str
    protocol: str = "TCP"
    dst_port: int = 0
    bytes: int = Field(ge=0)  # sent by src
    bytes_in: int | None = Field(default=None, ge=0)  # received by src, if measured
    packets: int = Field(default=1, ge=1)
    conn_id: str | None = Field(default=None, max_length=64)
    direction: Literal["outbound", "inbound", "internal"] | None = None
    dst_name: str | None = Field(default=None, max_length=255)
    ts: float | None = None
    src_name: str | None = None
    device_type: Literal["gateway", "router", "server", "computer", "iot", "cloud"] = "computer"


class HostIn(BaseModel):
    ip: str
    name: str | None = Field(default=None, max_length=120)
    type: Literal["gateway", "router", "server", "computer", "iot", "cloud"] | None = None
    group: str | None = Field(default=None, max_length=60)
    os: str | None = Field(default=None, max_length=60)
    via: str | None = None  # IP of the gateway this host hangs off


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        db_engine = make_engine(settings.database_url)
        service = Service(settings, make_sessionmaker(db_engine))
        try:
            await init_db(db_engine)
        except Exception as exc:  # keep serving the stream; /health reports the problem
            service._db_failed(exc)
        await service.start()
        app.state.service = service
        # starting a process needs a real user, so it is never offered without sign-in
        app.state.monitor = Monitor(settings.local_monitor and settings.require_auth and settings.data_mode == "live",
                                    settings.api_url, lambda: service.engine.last_ingest)
        yield
        await asyncio.to_thread(app.state.monitor.stop)
        await service.stop()
        await db_engine.dispose()

    app = FastAPI(title="NIDS API", version="1.0.0", lifespan=lifespan)
    app.add_middleware(CORSMiddleware, allow_origins=[o.strip() for o in settings.cors_origins.split(",")],
                       allow_methods=["*"], allow_headers=["*"])

    def svc() -> Service:
        return app.state.service

    # ----------------------------------------------------------------- auth
    # the published default would let anyone forge tokens, so fall back to a random per-process secret
    tokens = Tokens(secrets.token_hex(32) if settings.auth_secret == DEFAULT_SECRET else settings.auth_secret)
    throttle = Throttle()
    online = OnlineAccounts(settings.accounts_url, settings.accounts_key) if settings.accounts_url else None

    def auth(authorization: str | None = Header(default=None)) -> None:
        if settings.require_auth and not (authorization and authorization.startswith("Bearer ")
                                          and tokens.verify(authorization[7:])):
            raise HTTPException(401, "Sign in required")

    def ingest_auth(authorization: str | None = Header(default=None),
                    x_ingest_key: str | None = Header(default=None)) -> None:
        if settings.ingest_key and x_ingest_key and secrets.compare_digest(
                x_ingest_key.encode(), settings.ingest_key.encode()):
            return
        auth(authorization)

    def session(email: str, name: str) -> dict[str, Any]:
        return {"token": tokens.issue(email), "user": {"email": email, "name": name, "role": "analyst"}}

    async def has_users() -> bool:
        try:
            async with svc().sessionmaker() as s:
                return (await s.execute(select(UserRow.email).limit(1))).first() is not None
        except Exception:  # database down: /api/health must still answer and report it
            return False

    async def remember(email: str, name: str) -> None:
        """Note that this online account has been used here; its password is not stored."""
        async with svc().sessionmaker() as s:
            if not await s.get(UserRow, email):
                s.add(UserRow(email=email, name=name, password="", created=time.time()))
                await s.commit()

    @app.post("/api/auth/register", status_code=201)
    async def register(body: Register):
        if not settings.allow_signup:
            raise HTTPException(403, "Sign-up is disabled on this installation")
        email, name = body.email.strip().lower(), body.name.strip()
        if not name:
            raise HTTPException(422, "Name is required")
        if online:
            try:
                await asyncio.to_thread(online.register, name, email, body.password)
            except AccountError as exc:
                raise HTTPException(exc.status, exc.message) from None
            await remember(email, name)
            return session(email, name)
        hashed = await asyncio.to_thread(hash_password, body.password)
        async with svc().sessionmaker() as s:
            s.add(UserRow(email=email, name=name, password=hashed, created=time.time()))
            try:
                await s.commit()
            except IntegrityError:
                raise HTTPException(409, "An account with this email already exists") from None
        return session(email, name)

    @app.post("/api/auth/login")
    async def login(body: Login):
        email = body.email.strip().lower()
        if throttle.blocked(email):
            raise HTTPException(429, "Too many failed attempts. Try again in a few minutes.")
        if online:
            try:
                name = await asyncio.to_thread(online.login, email, body.password)
            except AccountError as exc:
                if exc.status == 401:
                    throttle.fail(email)
                raise HTTPException(exc.status, exc.message) from None
            throttle.clear(email)
            await remember(email, name)
            return session(email, name)
        async with svc().sessionmaker() as s:
            row = await s.get(UserRow, email)
        ok = await asyncio.to_thread(check_password, body.password, row.password if row else DUMMY_HASH)
        if row and ok:
            throttle.clear(email)
            return session(email, row.name)
        # the documented demo login only ever opens simulated data
        if (settings.data_mode == "demo" and email == settings.demo_user
                and secrets.compare_digest(body.password.encode(), settings.demo_password.encode())):
            return session(email, "SOC Analyst")
        throttle.fail(email)
        raise HTTPException(401, "Incorrect email or password")

    # ------------------------------------------------------------- read API
    @app.get("/api/health")
    async def health():
        s = svc()
        return {"status": "ok", "authRequired": settings.require_auth, "signupOpen": settings.allow_signup,
                "onlineAccounts": online is not None,
                "hasUsers": await has_users(), "mode": settings.data_mode, "simulated": s.engine.simulate,
                "detectorReady": s.engine.detector.ready, "lastIngest": s.engine.last_ingest,
                "db": "ok" if s.db_ok else "error",
                "dbError": s.db_error, "uptime": round(time.time() - s.started_at, 1), "tick": s.engine.tick_no}

    @app.get("/api/topology", dependencies=[Depends(auth)])
    async def topology():
        return svc().engine.topology()

    @app.get("/api/devices/{device_id}", dependencies=[Depends(auth)])
    async def device(device_id: str):
        d = svc().engine.devices.get(device_id)
        if not d:
            raise HTTPException(404, "Device not found")
        return d

    @app.get("/api/metrics/timeseries", dependencies=[Depends(auth)])
    async def timeseries(minutes: float = Query(15, gt=0, le=60)):
        cutoff = time.time() - minutes * 60
        return [m for m in svc().engine.metrics if m["ts"] >= cutoff]

    @app.get("/api/events", dependencies=[Depends(auth)])
    async def events(limit: int = Query(500, le=5000), device_id: str | None = None,
                     protocol: str | None = None, since: float | None = None):
        async with svc().sessionmaker() as s:
            q = (select(EventRow).where(EventRow.payload["simulated"].as_boolean() == svc().engine.simulate)
                 .order_by(EventRow.ts.desc()).limit(limit))
            if device_id:
                q = q.where(EventRow.device_id == device_id)
            if protocol:
                q = q.where(EventRow.protocol == protocol.upper())
            if since:
                q = q.where(EventRow.ts >= since)
            return [r.payload for r in (await s.execute(q)).scalars()]

    def anomaly_out(r: AnomalyRow) -> dict[str, Any]:
        return {**r.payload, "status": r.status, "notes": r.notes or []}

    @app.get("/api/anomalies", dependencies=[Depends(auth)])
    async def anomalies(status: str | None = None, severity: str | None = None,
                        device_id: str | None = None, limit: int = Query(300, le=2000)):
        rows = await svc().anomaly_rows(status=status, severity=severity, device_id=device_id, limit=limit)
        return [anomaly_out(r) for r in rows]

    async def get_anomaly_row(s, anomaly_id: str) -> AnomalyRow:
        row = await s.get(AnomalyRow, anomaly_id)
        if not row:
            raise HTTPException(404, "Anomaly not found")
        return row

    @app.get("/api/anomalies/{anomaly_id}", dependencies=[Depends(auth)])
    async def anomaly(anomaly_id: str):
        async with svc().sessionmaker() as s:
            return anomaly_out(await get_anomaly_row(s, anomaly_id))


    @app.patch("/api/anomalies/{anomaly_id}", dependencies=[Depends(auth)])
    async def patch_anomaly(anomaly_id: str, body: AnomalyPatch):
        async with svc().sessionmaker() as s:
            row = await get_anomaly_row(s, anomaly_id)
            row.status = body.status
            await s.commit()
            svc().engine.set_anomaly_status(anomaly_id, body.status)
            out = anomaly_out(row)
        await svc().hub.broadcast({"type": "anomaly_update", "anomaly": {"id": anomaly_id, "status": body.status}})
        return out


    @app.post("/api/anomalies/{anomaly_id}/notes", dependencies=[Depends(auth)])
    async def add_note(anomaly_id: str, body: NoteIn):
        async with svc().sessionmaker() as s:
            row = await get_anomaly_row(s, anomaly_id)
            note = {"id": secrets.token_hex(4), "ts": time.time(), "author": body.author, "text": body.text}
            row.notes = [*(row.notes or []), note]
            await s.commit()
        return note

    @app.get("/api/replay", dependencies=[Depends(auth)])
    async def replay(minutes: float = Query(15, gt=0, le=60), max_points: int = Query(900, le=3600)):
        async with svc().sessionmaker() as s:
            q = select(SnapshotRow).where(SnapshotRow.ts >= time.time() - minutes * 60,
                                           SnapshotRow.metrics["simulated"].as_boolean() == svc().engine.simulate).order_by(SnapshotRow.ts)
            rows = list((await s.execute(q)).scalars())
        step = max(1, len(rows) // max_points)
        return [{"ts": r.ts, "metrics": r.metrics, "devices": r.devices} for r in rows[::step]]

    @app.get("/api/ml/metrics", dependencies=[Depends(auth)])
    async def ml_metrics():
        return svc().engine.evaluation()

    # ------------------------------------------------- monitoring this computer
    def monitor() -> Monitor:
        if not app.state.monitor.available:
            raise HTTPException(409, "Monitoring can't be started from the app on this installation")
        return app.state.monitor

    @app.get("/api/monitor", dependencies=[Depends(auth)])
    async def monitor_status():
        return app.state.monitor.status()

    @app.post("/api/monitor/start", dependencies=[Depends(auth)])
    async def monitor_start():
        monitor().start()
        return monitor().status()

    @app.post("/api/monitor/stop", dependencies=[Depends(auth)])
    async def monitor_stop():
        await asyncio.to_thread(monitor().stop)
        return monitor().status()

    # ------------------------------------------------------------- ingest

    @app.post("/api/ingest/flows", dependencies=[Depends(ingest_auth)])
    async def ingest(flows: list[FlowIn]):
        """Accept passively collected flow records (e.g. exported NetFlow/IPFIX/Zeek conn logs)."""
        if settings.data_mode != "live":
            raise HTTPException(409, "Ingest is only enabled when NS_DATA_MODE=live")
        return {"accepted": svc().engine.ingest([f.model_dump() for f in flows])}

    @app.post("/api/ingest/hosts", dependencies=[Depends(ingest_auth)])
    async def ingest_hosts(hosts: list[HostIn]):
        """Devices a passive collector has observed on the local network."""
        if settings.data_mode != "live":
            raise HTTPException(409, "Ingest is only enabled when NS_DATA_MODE=live")
        return {"accepted": svc().engine.register_hosts([h.model_dump() for h in hosts])}

    # --------------------------------------------------------------- stream
    @app.websocket("/ws/stream")
    async def stream(ws: WebSocket):
        if settings.require_auth and not tokens.verify(ws.query_params.get("token", "")):
            await ws.accept()  # browsers only see the close code after a completed handshake
            await ws.close(code=4401)
            return
        await ws.accept()
        s = svc()
        s.hub.clients.add(ws)
        await ws.send_json({"type": "hello", "mode": settings.data_mode, "simulated": s.engine.simulate})
        try:
            while True:
                await ws.receive_text()  # keepalive pings from the client
        except WebSocketDisconnect:
            pass
        finally:
            s.hub.clients.discard(ws)

    @app.get("/api/db/ping")
    async def db_ping():
        async with svc().sessionmaker() as s:
            await s.execute(text("SELECT 1"))
        return {"db": "ok"}

    return app


app = create_app()
