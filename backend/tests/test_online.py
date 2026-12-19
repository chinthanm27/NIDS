"""Online accounts against a small stand-in for Supabase Auth."""
import json
import sqlite3
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

USER = {"name": "asha", "email": "Asha@Example.com", "password": "correct horse"}
LOGIN = {"email": "asha@example.com", "password": "correct horse"}


class Fake(BaseHTTPRequestHandler):
    users: dict = {}
    confirm = False

    def log_message(self, *a):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        user = self.users.get(body["email"])
        if self.headers["apikey"] != "pub":
            out = 401, {}
        elif self.path == "/auth/v1/signup":
            if user:
                out = 422, {"code": "user_already_exists"}
            else:
                self.users[body["email"]] = body
                out = 200, {} if self.confirm else {"access_token": "t"}
        elif self.path == "/auth/v1/token?grant_type=password" and user and user["password"] == body["password"]:
            out = 200, {"access_token": "t", "user": {"user_metadata": user["data"]}}
        else:
            out = 400, {"code": "invalid_credentials"}
        data = json.dumps(out[1]).encode()
        self.send_response(out[0])
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


@pytest.fixture()
def service():
    Fake.users, Fake.confirm = {}, False
    srv = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_port}"
    srv.shutdown()
    srv.server_close()


def computer(tmp_path, name, url):
    return TestClient(create_app(Settings(
        database_url=f"sqlite+aiosqlite:///{tmp_path / name}", run_loop=False, data_mode="live", require_auth=True,
        accounts_url=url, accounts_key="pub")))


def test_one_account_works_on_two_computers(tmp_path, service):
    with computer(tmp_path, "a.db", service) as a:
        assert a.get("/api/health").json()["onlineAccounts"] is True
        assert a.post("/api/auth/register", json=USER).json()["user"]["name"] == "asha"
        assert a.post("/api/auth/register", json=USER).status_code == 409
        assert a.get("/api/health").json()["hasUsers"] is True
    with computer(tmp_path, "b.db", service) as b:
        assert b.post("/api/auth/login", json={**LOGIN, "password": "wrong"}).status_code == 401
        r = b.post("/api/auth/login", json=LOGIN).json()
        assert r["user"]["name"] == "asha"
        assert b.get("/api/topology", headers={"Authorization": f"Bearer {r['token']}"}).status_code == 200
    # neither the password nor a hash of it is kept on the computer
    assert sqlite3.connect(tmp_path / "a.db").execute("select email, password from users").fetchall() == [
        ("asha@example.com", "")]


def test_confirmation_required_and_service_unreachable(tmp_path, service):
    Fake.confirm = True
    with computer(tmp_path, "a.db", service) as c:
        r = c.post("/api/auth/register", json=USER)
        assert r.status_code == 403 and "email" in r.json()["detail"]
    with computer(tmp_path, "b.db", "http://127.0.0.1:9") as c:
        r = c.post("/api/auth/login", json=LOGIN)
        assert r.status_code == 503 and "internet" in r.json()["detail"]


def test_local_accounts_still_work_without_the_service(tmp_path):
    with computer(tmp_path, "a.db", "") as c:
        assert c.get("/api/health").json()["onlineAccounts"] is False
        assert c.post("/api/auth/register", json=USER).status_code == 201
        assert c.post("/api/auth/login", json=LOGIN).status_code == 200
