import sys
import time

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.monitor import Monitor

WAIT_FOR_EOF = "import sys; print('up', flush=True); sys.stdin.read()"
USER = {"name": "Asha", "email": "asha@example.com", "password": "correct horse"}


def until(check, seconds=10):
    end = time.time() + seconds
    while time.time() < end:
        if check():
            return True
        time.sleep(0.05)
    return False


@pytest.fixture()
def make(tmp_path):
    made = []

    def _make(code, contact=lambda: None):
        m = Monitor(True, "", contact, [sys.executable, "-c", code], tmp_path / "c.log")
        made.append(m)
        return m
    yield _make
    for m in made:
        m.stop()


def test_run_and_stop(make):
    contact = [None]
    m = make(WAIT_FOR_EOF, lambda: contact[0])
    assert m.status()["state"] == "stopped"
    m.start()
    proc = m.proc
    m.start()
    assert m.proc is proc  # pressing Run twice does not start a second collector
    assert m.status()["state"] == "starting"
    contact[0] = time.time()
    assert m.status() == {"available": True, "state": "running", "managed": True, "error": None}
    m.stop()
    assert proc.returncode == 0  # left by itself when stdin closed
    assert m.status()["state"] == "stopped"


def test_failure_reports_the_reason(make):
    m = make("import sys; sys.exit('Could not open Wi-Fi')")
    m.start()
    assert until(lambda: m.status()["state"] == "failed")
    assert m.status()["error"] == "Could not open Wi-Fi"


def test_collector_started_by_hand_is_not_duplicated(make):
    m = make(WAIT_FOR_EOF, time.time)
    m.start()
    assert m.proc is None and m.status()["state"] == "running" and not m.status()["managed"]


def client(tmp_path, **kw):
    s = Settings(database_url=f"sqlite+aiosqlite:///{tmp_path / 'a.db'}", run_loop=False,
                 **{"data_mode": "live", "require_auth": True, "local_monitor": True, **kw})
    return TestClient(create_app(s))


def test_endpoints_need_a_signed_in_user(tmp_path):
    with client(tmp_path) as c:
        for method, path in (("GET", ""), ("POST", "/start"), ("POST", "/stop")):
            assert c.request(method, "/api/monitor" + path).status_code == 401
        token = c.post("/api/auth/register", json=USER).json()["token"]
        head = {"Authorization": f"Bearer {token}"}
        m = c.app.state.monitor
        m.command, m.log = [sys.executable, "-c", WAIT_FOR_EOF], tmp_path / "c.log"
        assert c.get("/api/monitor", headers=head).json()["available"] is True
        assert c.post("/api/monitor/start", headers=head).json()["state"] == "starting"
        proc = m.proc
        assert c.post("/api/monitor/stop", headers=head).json()["state"] == "stopped"
        assert proc.poll() is not None
        c.post("/api/monitor/start", headers=head)
        proc = m.proc
    assert proc.poll() is not None  # shutting the API down stops monitoring


@pytest.mark.parametrize("kw", [{"local_monitor": False}, {"require_auth": False}, {"data_mode": "demo"}])
def test_unavailable_unless_local_live_and_signed_in(tmp_path, kw):
    with client(tmp_path, **kw) as c:
        token = c.post("/api/auth/register", json=USER).json()["token"]
        head = {"Authorization": f"Bearer {token}"}
        assert c.get("/api/monitor", headers=head).json()["available"] is False
        assert c.post("/api/monitor/start", headers=head).status_code == 409
