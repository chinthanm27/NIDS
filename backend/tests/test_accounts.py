import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.accounts import MAX_FAILURES, Tokens
from app.config import DEFAULT_SECRET, Settings
from app.main import create_app

USER = {"name": "Asha", "email": "Asha@Example.com", "password": "correct horse"}
FLOW = [{"src_ip": "192.168.1.7", "dst_ip": "8.8.8.8", "bytes": 5}]


@pytest.fixture()
def make(tmp_path):
    clients = []

    def _make(**kw):
        s = Settings(database_url=f"sqlite+aiosqlite:///{tmp_path / 'a.db'}", run_loop=False, data_mode="live",
                     **{"require_auth": True, "ingest_key": "k1", **kw})
        c = TestClient(create_app(s)).__enter__()
        clients.append(c)
        return c
    yield _make
    for c in clients:
        c.__exit__(None, None, None)


def test_register_then_sign_in_and_read_data(make):
    c = make()
    assert c.get("/api/health").json()["hasUsers"] is False
    assert c.get("/api/topology").status_code == 401
    assert c.post("/api/auth/register", json=USER).status_code == 201
    assert c.post("/api/auth/register", json=USER).status_code == 409
    r = c.post("/api/auth/login", json={"email": "asha@example.com", "password": USER["password"]})
    assert r.json()["user"]["name"] == "Asha" and c.get("/api/health").json()["hasUsers"] is True
    head = {"Authorization": f"Bearer {r.json()['token']}"}
    assert c.get("/api/topology", headers=head).status_code == 200
    with c.websocket_connect(f"/ws/stream?token={r.json()['token']}") as ws:
        assert ws.receive_json()["type"] == "hello"


def test_bad_input_is_rejected(make):
    c = make()
    for bad in ({"password": "short"}, {"email": "nope"}, {"email": "a|b@x.io"}, {"name": "  "}):
        assert c.post("/api/auth/register", json={**USER, **bad}).status_code == 422


def test_unauthenticated_access_is_refused(make):
    c = make()
    with pytest.raises(WebSocketDisconnect) as e, c.websocket_connect("/ws/stream?token=x") as ws:
        ws.receive_json()
    assert e.value.code == 4401
    forged = Tokens(DEFAULT_SECRET).issue("asha@example.com")
    assert c.get("/api/events", headers={"Authorization": f"Bearer {forged}"}).status_code == 401
    # the public demo credentials never open live data
    demo = {"email": "analyst@netsentinel.local", "password": "sentinel-demo"}
    assert c.post("/api/auth/login", json=demo).status_code == 401


def test_collector_key(make):
    c = make()
    assert c.post("/api/ingest/flows", json=FLOW).status_code == 401
    assert c.post("/api/ingest/flows", json=FLOW, headers={"X-Ingest-Key": "wrong"}).status_code == 401
    assert c.post("/api/ingest/flows", json=FLOW, headers={"X-Ingest-Key": "k1"}).status_code == 200
    assert c.get("/api/events", headers={"X-Ingest-Key": "k1"}).status_code == 401  # write-only


def test_signup_can_be_disabled_and_guessing_is_throttled(make):
    c = make(allow_signup=False)
    assert c.post("/api/auth/register", json=USER).status_code == 403
    codes = [c.post("/api/auth/login", json={"email": "a@b.co", "password": "x"}).status_code
             for _ in range(MAX_FAILURES + 1)]
    assert codes == [401] * MAX_FAILURES + [429]


def test_first_run_creates_unique_private_settings(tmp_path):
    from app.first_run import create
    a, b = tmp_path / "a.env", tmp_path / "b.env"
    assert create(a) and create(b) and a.read_text() != b.read_text()
    s = Settings(_env_file=a)
    assert s.require_auth and s.data_mode == "live" and s.auth_secret != DEFAULT_SECRET and s.ingest_key
    kept = a.read_text()
    assert not create(a) and a.read_text() == kept
