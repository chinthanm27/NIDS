from app.engine import Engine, Scenario


def make_engine() -> Engine:
    e = Engine(seed=3)
    e.warmup(140)
    return e


def test_topology_shape():
    e = Engine(seed=1)
    types = {d["type"] for d in e.devices.values()}
    assert types == {"gateway", "router", "server", "computer", "iot", "cloud"}
    ids = set(e.devices)
    assert all(l["source"] in ids and l["target"] in ids for l in e.links)


def test_all_generated_records_are_labelled_simulated():
    e = make_engine()
    r = e.tick()
    assert r.events and all(ev["simulated"] for ev in r.events)
    for ev in r.events:
        if ev["external"] and ev["geo"]:
            assert ev["geo"]["simulated"] is True
            assert ev["dstIp"].startswith(("203.0.113.", "198.51.100."))  # RFC 5737 only


def test_detector_trained_and_flags_injected_port_scan():
    e = make_engine()
    assert e.detector.ready
    e.scenarios.clear()
    e.scenarios["ws-004"] = Scenario("port_scan", 10, e.externals[0]["ip"])
    found = []
    for _ in range(10):
        found += [a for a in e.tick().anomalies if a["deviceId"] == "ws-004"]
    assert found, "port scan should be detected"
    a = found[0]
    assert a["kind"] == "Port scanning pattern"
    assert 0 <= a["riskScore"] <= 100
    assert a["features"][0]["name"] == "distinct_ports"
    assert a["relatedEvents"] and a["steps"]


def test_evaluation_is_computed_not_fabricated():
    e = make_engine()
    assert e.evaluation()["available"] is False  # nothing evaluated yet
    e.scenarios["ws-010"] = Scenario("brute_force", 40, e.externals[0]["ip"])
    for _ in range(40):
        e.tick()
    ev = e.evaluation()
    assert ev["available"] is True
    c = ev["confusion"]
    assert c["tp"] + c["fp"] + c["fn"] + c["tn"] == ev["evaluatedWindows"]
    assert 0 <= ev["auc"] <= 1


def test_live_mode_learns_then_detects_without_simulation():
    e = Engine(seed=2, simulate=False)
    e.learn_ticks_required = 30
    assert not e.devices
    for i in range(40):
        e.ingest([{"src_ip": "192.168.1.5", "dst_ip": "192.168.1.1", "protocol": "dns", "dst_port": 53,
                   "bytes": 400 + i, "packets": 2}])
        r = e.tick()
        assert all(not ev["simulated"] and ev["geo"] is None for ev in r.events)
    assert e.detector.ready
    assert e.evaluation()["available"] is False


def test_quiet_devices_are_not_flagged_and_eval_is_useful():
    """Regression: devices going quiet used to dominate alerts and push the threshold above real attacks."""
    e = make_engine()
    kinds = ["port_scan", "exfiltration", "brute_force", "unusual_protocol", "fan_out"]
    flagged = []
    for i in range(300):
        if i % 40 == 0:
            dev = ["ws-003", "srv-files", "ws-011", "iot-03", "ws-020"][(i // 40) % 5]
            e.scenarios[dev] = Scenario(kinds[(i // 40) % 5], 12, e.externals[1]["ip"])
        flagged += e.tick().anomalies
    assert all(a["features"][0]["z"] > 0 for a in flagged)
    ev = e.evaluation()
    assert ev["available"] and ev["recall"] > 0.3 and ev["precision"] > 0.3, ev
