import ipaddress
import struct

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.engine import Engine
from app.main import create_app
from collector.flows import FlowTable

ME, GW, WEB = "192.168.1.7", "192.168.1.1", "8.8.8.8"
MY_MAC, GW_MAC = "aa:aa:aa:aa:aa:aa", "bb:bb:bb:bb:bb:bb"


def frame(src, dst, sport, dport, size=100, flags=0x10, mac=MY_MAC):
    eth = b"\xff" * 6 + bytes.fromhex(mac.replace(":", "")) + b"\x08\x00"
    ip = struct.pack("!BBHHHBBH4s4s", 0x45, 0, size, 0, 0, 64, 6, 0,
                     ipaddress.IPv4Address(src).packed, ipaddress.IPv4Address(dst).packed)
    return eth + ip + struct.pack("!HHIIBBHHH", sport, dport, 0, 0, 0x50, flags, 0, 0, 0)


def test_flow_bytes_are_measured_per_direction():
    t = FlowTable(ME, MY_MAC)
    t.add(frame(ME, WEB, 50000, 443, 60, flags=0x02), now=1)
    t.add(frame(WEB, ME, 443, 50000, 1500, flags=0x12, mac=GW_MAC), now=1)
    t.add(frame(WEB, ME, 443, 50000, 1500, mac=GW_MAC), now=1)
    (f,) = t.flush(now=2)
    assert (f["src_ip"], f["dst_ip"], f["protocol"], f["bytes"], f["bytes_in"], f["packets"]) == (
        ME, WEB, "HTTPS", 60, 3000, 3)
    assert t.flush(now=3) == []  # idle connections are not re-reported


def test_connection_seen_mid_stream_and_inbound():
    t = FlowTable(ME, MY_MAC)
    t.add(frame(WEB, ME, 443, 50000, 900, mac=GW_MAC), now=1)  # first packet is the server's reply
    t.add(frame("1.1.1.1", ME, 40000, 22, 60, flags=0x02, mac=GW_MAC), now=1)  # opened from outside
    by_port = {f["dst_port"]: f for f in t.flush(now=2)}
    assert by_port[443]["src_ip"] == ME and by_port[443]["bytes_in"] == 900
    assert by_port[22]["src_ip"] == ME and by_port[22]["direction"] == "inbound" and by_port[22]["bytes_in"] == 60


def test_segments_merged_by_the_nic_count_as_wire_packets():
    t = FlowTable(ME, MY_MAC)
    t.add(frame(WEB, ME, 443, 50000, 15000, mac=GW_MAC), now=1)
    (f,) = t.flush(now=2)
    assert f["packets"] == 10 and f["bytes_in"] == 15000


def test_malformed_frames_are_ignored():
    t = FlowTable(ME, MY_MAC)
    for junk in (b"", b"\x00" * 13, b"\x00" * 12 + b"\x08\x00\x45", frame(ME, WEB, 1, 2)[:36]):
        t.add(junk)
    assert t.flush() == []


def test_live_engine_reports_only_measured_values():
    e = Engine(simulate=False, learn_ticks=20)
    e.register_hosts([{"ip": GW, "name": "Network gateway", "type": "gateway"}, {"ip": ME, "name": "pc", "via": GW}])
    assert e.links == [{"source": e.ip_index[GW], "target": e.ip_index[ME]}]
    e.ingest([{"src_ip": ME, "dst_ip": WEB, "bytes": 100, "bytes_in": 7000, "conn_id": "c1"},
              {"src_ip": ME, "dst_ip": "224.0.0.251", "bytes": 50}])
    r = e.tick()
    assert (r.metrics["bytesOutPs"], r.metrics["bytesInPs"]) == (150, 7000)  # unknown inbound stays 0
    web, mcast = r.events
    assert web["external"] and not mcast["external"]
    assert all(not ev["simulated"] and ev["geo"] is None for ev in r.events)


def test_live_detects_port_burst_after_learning():
    e = Engine(simulate=False, learn_ticks=40)
    for i in range(50):
        e.ingest([{"src_ip": ME, "dst_ip": WEB, "dst_port": 443, "bytes": 900 + i, "bytes_in": 4000, "conn_id": "c1"}])
        assert not e.tick().anomalies
    e.ingest([{"src_ip": ME, "dst_ip": "192.0.2.1", "dst_port": p, "bytes": 52, "conn_id": f"p{p}"}
              for p in range(1000, 1080)])
    (a,) = e.tick().anomalies
    assert a["features"][0]["name"] in ("distinct_ports", "connections") and a["simulated"] is False


def test_ordinary_download_after_a_quiet_baseline_is_not_an_alert():
    e = Engine(simulate=False, learn_ticks=60)
    for i in range(70):
        e.ingest([{"src_ip": ME, "dst_ip": WEB, "dst_port": 443, "bytes": 300 + i % 7 * 90, "bytes_in": 500 + i % 5 * 200,
                   "packets": 6, "conn_id": "c1"}])
        e.tick()
    alerts = []
    for _ in range(3):
        e.ingest([{"src_ip": ME, "dst_ip": "1.1.1.1", "dst_port": 443, "bytes": 90_000, "bytes_in": 7_000_000,
                   "packets": 5200, "conn_id": "dl"}])
        alerts += e.tick().anomalies
    for _ in range(6):
        alerts += e.tick().anomalies
    assert alerts == []


def test_large_upload_is_an_alert():
    e = Engine(simulate=False, learn_ticks=60)
    for i in range(70):
        e.ingest([{"src_ip": ME, "dst_ip": WEB, "dst_port": 443, "bytes": 300 + i % 7 * 90, "bytes_in": 900,
                   "packets": 6, "conn_id": "c1"}])
        e.tick()
    alerts = []
    for _ in range(10):  # a sustained upload
        e.ingest([{"src_ip": ME, "dst_ip": "1.1.1.1", "dst_port": 443, "bytes": 8_000_000, "bytes_in": 90_000,
                   "packets": 5900, "conn_id": "up"}])
        alerts += e.tick().anomalies
    (a,) = alerts
    assert a["features"][0]["name"] == "bytes_out"


def test_growing_scan_is_one_alert_rated_at_its_peak():
    e = Engine(simulate=False, learn_ticks=40)
    web = {"src_ip": ME, "dst_ip": WEB, "dst_port": 443, "bytes": 900, "bytes_in": 4000, "conn_id": "c1"}
    for _ in range(50):
        e.ingest([web])
        e.tick()
    alerts = []
    for i in range(8):  # 12 new ports every second
        e.ingest([web] + [{"src_ip": ME, "dst_ip": "192.0.2.1", "dst_port": 1000 + i * 12 + k, "bytes": 52} for k in range(12)])
        alerts += e.tick().anomalies
    (a,) = alerts
    assert a["severity"] in ("high", "critical")


def browse(e, n, conns=1):
    for i in range(n):
        e.ingest([{"src_ip": ME, "dst_ip": f"93.184.216.{k % 20}", "dst_port": 443, "bytes": 600, "bytes_in": 4000,
                   "conn_id": f"{e.tick_no}-{k}"} for k in range(conns)])
        yield from e.tick().anomalies


def test_opening_a_busy_web_page_right_after_quick_learning_is_not_an_alert():
    e = Engine(simulate=False, learn_ticks=30)
    assert not list(browse(e, 35)) and e.detector.ready
    assert not list(browse(e, 1, conns=70)) and not list(browse(e, 12))


def test_learning_continues_but_not_from_an_attack():
    e = Engine(simulate=False, learn_ticks=30)
    list(browse(e, 65))
    assert e.detector.trained_samples > 50  # refined after the first quick baseline
    pc = e.ip_index[ME]
    before = len(e.detector.samples[pc])
    alerts = []
    for i in range(10):
        e.ingest([{"src_ip": ME, "dst_ip": "192.0.2.1", "dst_port": 1000 + i * 20 + k, "bytes": 52} for k in range(20)])
        alerts += e.tick().anomalies
    assert alerts and len(e.detector.samples[pc]) - before <= 1


def test_learning_waits_for_the_collector():
    e = Engine(simulate=False, learn_ticks=30)
    for _ in range(40):
        e.tick()
    assert e.learned_ticks == 0


def test_baseline_survives_a_restart(tmp_path):
    s = Settings(database_url=f"sqlite+aiosqlite:///{tmp_path / 'b.db'}", run_loop=False, data_mode="live")
    flow = [{"src_ip": ME, "dst_ip": WEB, "dst_port": 443, "bytes": 900, "bytes_in": 4000, "conn_id": "c1"}]
    with TestClient(create_app(s)) as c:
        assert s.learn_seconds == 30 and c.get("/api/health").json()["detectorReady"] is False
        for _ in range(35):
            c.post("/api/ingest/flows", json=flow)
            c.portal.call(c.app.state.service.step)
        assert c.get("/api/health").json()["detectorReady"] is True
    with TestClient(create_app(s)) as c:
        assert c.get("/api/health").json()["detectorReady"] is True


@pytest.fixture()
def live(tmp_path):
    s = Settings(database_url=f"sqlite+aiosqlite:///{tmp_path / 't.db'}", run_loop=False, data_mode="live")
    with TestClient(create_app(s)) as c:
        yield c


def test_live_api_streams_discovered_devices(live):
    assert live.get("/api/topology").json()["devices"] == []
    with live.websocket_connect("/ws/stream") as ws:
        assert ws.receive_json()["mode"] == "live"
        live.post("/api/ingest/hosts", json=[{"ip": ME, "name": "pc"}])
        r = live.post("/api/ingest/flows", json=[{"src_ip": ME, "dst_ip": WEB, "bytes": 5, "bytes_in": 9}])
        assert r.json() == {"accepted": 1}
        live.portal.call(live.app.state.service.step)
        msg = ws.receive_json()
    assert msg["topology"]["devices"][0]["name"] == "pc" and msg["metrics"]["lastIngest"]
    (ev,) = live.get("/api/events").json()
    assert ev["bytesIn"] == 9 and ev["simulated"] is False
