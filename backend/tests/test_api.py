import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.engine import Scenario
from app.main import create_app


@pytest.fixture()
def client(tmp_path):
    settings = Settings(database_url=f"sqlite+aiosqlite:///{tmp_path / 'test.db'}", run_loop=False,
                        warmup_ticks=140, seed=5)
    app = create_app(settings)
    with TestClient(app) as c:
        yield c


def run_ticks(client, n, scenario_device=None):
    svc = client.app.state.service
    if scenario_device:
        svc.engine.scenarios[scenario_device] = Scenario("port_scan", n, svc.engine.externals[0]["ip"])
    for _ in range(n):
        client.portal.call(svc.step)


def test_health_and_topology(client):
    h = client.get("/api/health").json()
    assert h["status"] == "ok" and h["simulated"] is True and h["db"] == "ok"
    topo = client.get("/api/topology").json()
    assert len(topo["devices"]) > 50 and topo["links"]


def test_events_are_persisted_and_filterable(client):
    run_ticks(client, 3)
    events = client.get("/api/events", params={"limit": 50}).json()
    assert events and all(e["simulated"] for e in events)
    proto = events[0]["protocol"]
    assert all(e["protocol"] == proto for e in client.get("/api/events", params={"protocol": proto}).json())


def test_anomaly_lifecycle(client):
    run_ticks(client, 10, scenario_device="ws-002")
    anomalies = client.get("/api/anomalies").json()
    assert anomalies
    aid = anomalies[0]["id"]
    assert client.patch(f"/api/anomalies/{aid}", json={"status": "acknowledged"}).json()["status"] == "acknowledged"
    assert client.patch(f"/api/anomalies/{aid}", json={"status": "bogus"}).status_code == 422
    note = client.post(f"/api/anomalies/{aid}/notes", json={"text": "Checked with owner"}).json()
    assert note["text"] == "Checked with owner"
    assert client.get(f"/api/anomalies/{aid}").json()["notes"][0]["id"] == note["id"]
    assert client.get("/api/anomalies/nope").status_code == 404


def test_login(client):
    assert client.post("/api/auth/login", json={"email": "x", "password": "y"}).status_code == 401
    ok = client.post("/api/auth/login", json={"email": "analyst@netsentinel.local", "password": "sentinel-demo"})
    assert ok.status_code == 200 and ok.json()["token"]


def test_ingest_disabled_in_demo(client):
    r = client.post("/api/ingest/flows", json=[{"src_ip": "1.1.1.1", "dst_ip": "2.2.2.2", "bytes": 1}])
    assert r.status_code == 409


def test_websocket_stream(client):
    with client.websocket_connect("/ws/stream") as ws:
        assert ws.receive_json()["type"] == "hello"
        run_ticks(client, 1)
        msg = ws.receive_json()
        assert msg["type"] == "tick" and "metrics" in msg and msg["devices"]


def test_replay_and_ml(client):
    run_ticks(client, 4)
    assert len(client.get("/api/replay", params={"minutes": 5}).json()) == 4
    ml = client.get("/api/ml/metrics").json()
    assert ml["ready"] is True and "available" in ml
