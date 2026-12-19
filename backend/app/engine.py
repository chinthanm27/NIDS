"""Network state engine: topology, flow processing, detection and metrics.

In demo mode it also *generates* synthetic traffic. Every generated record has
``simulated: True``. External endpoints only use RFC 5737 documentation address
ranges, and their geography comes from a fixed, clearly-labelled simulated
GeoIP table - these are not real hosts or real locations of real events.
"""
from __future__ import annotations

import ipaddress
import math
import random
import secrets
import time
from collections import defaultdict, deque
from dataclasses import dataclass, field
from typing import Any

import numpy as np

from .detector import CONTEXT_FEATURES, FEATURES, LABELS, MIN_DEVICE_SAMPLES, Detector, from_model_space, to_model_space

WINDOW = 8
COOLDOWN_TICKS = 30
REFIT_TICKS = (60, 120, 180)  # live: after the quick first baseline, refine it at these points...
REFIT_EVERY = 300  # ...and then regularly
COLLECTOR_QUIET_S = 5  # no contact for this long: nothing is being observed, so nothing is learned
PEAK_TICKS = 3  # keep watching a new anomaly this long so its severity reflects the peak, not the first crossing
SIM_REGIONS = [
    ("US", "United States", 39.8, -98.6),
    ("DE", "Germany", 51.2, 10.4),
    ("GB", "United Kingdom", 54.0, -2.0),
    ("IN", "India", 21.0, 78.0),
    ("JP", "Japan", 36.2, 138.3),
    ("BR", "Brazil", -10.3, -53.2),
    ("SG", "Singapore", 1.35, 103.8),
    ("AU", "Australia", -25.3, 133.8),
    ("NL", "Netherlands", 52.1, 5.3),
    ("ZA", "South Africa", -29.0, 24.0),
    ("CA", "Canada", 56.1, -106.3),
    ("FR", "France", 46.2, 2.2),
]
PROTOCOLS_BY_TYPE = {
    "computer": [("HTTPS", 443, 0.62), ("DNS", 53, 0.18), ("HTTP", 80, 0.08), ("SMB", 445, 0.07), ("SSH", 22, 0.05)],
    "server": [("HTTPS", 443, 0.5), ("SQL", 5432, 0.25), ("DNS", 53, 0.1), ("SSH", 22, 0.05), ("NTP", 123, 0.1)],
    "iot": [("MQTT", 8883, 0.7), ("DNS", 53, 0.15), ("NTP", 123, 0.15)],
    "cloud": [("HTTPS", 443, 0.9), ("DNS", 53, 0.1)],
    "router": [("ICMP", 0, 0.4), ("DNS", 53, 0.3), ("NTP", 123, 0.3)],
    "gateway": [("ICMP", 0, 0.5), ("HTTPS", 443, 0.5)],
}
RATE = {"computer": 0.9, "server": 1.6, "iot": 0.5, "cloud": 1.1, "router": 0.3, "gateway": 0.25}
KIND_BY_FEATURE = {
    "distinct_ports": "Port scanning pattern",
    "bytes_out": "Unusual outbound data volume",
    "bytes_in": "Unusual inbound data volume",
    "ssh_attempts": "Repeated SSH/Telnet attempts",
    "distinct_destinations": "Connection fan-out",
    "external_ratio": "Unusual external communication",
    "connections": "Connection burst",
    "avg_packet_size": "Abnormal packet size profile",
}
STEPS_BY_FEATURE = {
    "distinct_ports": [
        "Review the destination port list in the related events for sequential or sweeping patterns.",
        "Confirm whether an authorised vulnerability scanner or inventory tool runs on this host.",
        "Check endpoint telemetry for newly started processes around the first flagged event.",
    ],
    "bytes_out": [
        "Identify the destination of the largest outbound flows and verify it is a sanctioned service.",
        "Compare transfer volume with this device's normal backup or sync schedule.",
        "Review which user session or process was active during the transfer window.",
    ],
    "bytes_in": [
        "Identify the source of inbound volume and confirm it matches expected downloads or updates.",
        "Check for large file writes on the host during the flagged window.",
    ],
    "ssh_attempts": [
        "Review authentication logs on the destination host for failed logins in this window.",
        "Confirm whether this device is expected to initiate SSH/Telnet sessions at all.",
        "Verify that credentials used by this device have not been changed or shared.",
    ],
    "distinct_destinations": [
        "List the distinct destinations contacted and look for unfamiliar internal hosts.",
        "Check whether a discovery or monitoring agent is installed on this device.",
    ],
    "external_ratio": [
        "Review the external destinations and their reputation in your threat intelligence sources.",
        "Confirm the device's role requires direct internet access.",
    ],
    "connections": [
        "Correlate the connection spike with scheduled jobs or user activity on the device.",
        "Inspect the protocol mix of the burst in the related events table.",
    ],
    "avg_packet_size": [
        "Inspect payload sizes in the related events for padding or tunnelling patterns.",
        "Compare against the application protocol's typical packet profile.",
    ],
}
OFFLINE_AFTER_S = 900  # live: passive monitoring can only say "not seen for 15 minutes"
INGEST_QUEUE_MAX = 50_000


def is_external(ip: str) -> bool:
    """True only for public unicast addresses (not LAN, multicast, broadcast or link-local)."""
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return False
    return not (a.is_private or a.is_multicast or a.is_link_local or a.is_loopback or a.is_unspecified or a.is_reserved)


def out_bytes_of(f: dict[str, Any]) -> int:
    return f["bytesOut"] if "bytesOut" in f else f["bytes"]


def in_bytes_of(f: dict[str, Any]) -> int:
    """Measured for live flows. Only the synthetic generator uses a fixed response ratio."""
    return f["bytesIn"] if "bytesIn" in f else int(f["bytes"] * 0.35)


def conn_key(f: dict[str, Any]) -> str:
    """Live collectors report one record per second per connection; count each connection once."""
    return f.get("connId") or f["id"]


SCENARIOS = ["port_scan", "exfiltration", "brute_force", "unusual_protocol", "fan_out"]


@dataclass
class TickResult:
    events: list[dict[str, Any]]
    anomalies: list[dict[str, Any]]
    metrics: dict[str, Any]
    devices: list[dict[str, Any]]


@dataclass
class Scenario:
    kind: str
    remaining: int
    target: str


@dataclass
class EvalRecord:
    raw: float
    label: bool
    flagged: bool
    kind: str | None


class Engine:
    def __init__(self, seed: int = 7, simulate: bool = True, tick_seconds: float = 1.0, learn_ticks: int = 120):
        self.rng = random.Random(seed)
        self.simulate = simulate
        self.tick_seconds = tick_seconds
        self.run_id = secrets.token_hex(2)
        self.detector = Detector(seed=seed)
        self.devices: dict[str, dict[str, Any]] = {}
        self.links: list[dict[str, str]] = []
        self.neighbors: dict[str, list[str]] = defaultdict(list)
        self.externals: list[dict[str, Any]] = []
        self.ip_index: dict[str, str] = {}
        self.window: dict[str, deque] = defaultdict(lambda: deque(maxlen=WINDOW))
        self.scenarios: dict[str, Scenario] = {}
        self.scenario_seen: dict[str, tuple[int, str]] = {}  # device -> (last tick with scenario traffic, kind)
        self.cooldown: dict[str, int] = {}
        self.pending: dict[str, tuple[int, dict[str, float], Any]] = {}  # device -> (first tick, peak features, peak score)
        self.recent_risk: dict[str, tuple[float, str, int]] = {}
        self.metrics: deque = deque(maxlen=3600)
        self.eval_log: deque[EvalRecord] = deque(maxlen=30000)
        self.anomaly_count = 0
        self.open_anomalies: dict[str, tuple[str, int]] = {}  # id -> (severity, tick) for metrics
        self.ingest_queue: list[dict[str, Any]] = []
        self.tick_no = 0
        self.seq = 0
        self.warming = False
        self.learn_ticks_required = learn_ticks
        self.learned_ticks = 0
        self.baseline_dirty = False  # a new baseline is ready to be saved
        self.last_ingest: float | None = None  # wall time of the last collector contact
        self.topology_dirty = False
        if simulate:
            self._build_topology()

    # ------------------------------------------------------------------ topology
    def _add(self, id_: str, name: str, type_: str, group: str, ip: str, os_: str) -> None:
        self.devices[id_] = {
            "id": id_, "name": name, "type": type_, "group": group, "ip": ip, "os": os_,
            "status": "normal", "risk": 0.0, "lastSeen": None, "bytesIn": 0, "bytesOut": 0,
            "connections": 0, "online": True, "simulated": self.simulate,
        }
        self.ip_index[ip] = id_

    def _link(self, a: str, b: str) -> None:
        self.links.append({"source": a, "target": b})
        self.neighbors[a].append(b)
        self.neighbors[b].append(a)

    def _build_topology(self) -> None:
        r = self.rng
        self._add("gw-01", "Edge Gateway 01", "gateway", "Core", "10.0.0.1", "EdgeOS 7.2")
        self._add("gw-02", "Edge Gateway 02", "gateway", "Core", "10.0.0.2", "EdgeOS 7.2")
        routers = [("rt-core", "Core Router", "10.0.1.1"), ("rt-dc", "Data Center Router", "10.10.0.1"),
                   ("rt-corp", "Corporate LAN Router", "10.20.0.1"), ("rt-iot", "IoT VLAN Router", "10.30.0.1")]
        for rid, name, ip in routers:
            self._add(rid, name, "router", "Core", ip, "RouteOS 6.4")
        self._link("gw-01", "rt-core"); self._link("gw-02", "rt-core")
        for rid in ("rt-dc", "rt-corp", "rt-iot"):
            self._link("rt-core", rid)
        self._link("rt-dc", "rt-corp")
        server_roles = ["auth", "db-primary", "db-replica", "web-01", "web-02", "files", "mail", "backup", "ci", "metrics"]
        for i, role in enumerate(server_roles):
            sid = f"srv-{role}"
            self._add(sid, f"{role.upper()} Server", "server", "Data Center", f"10.10.1.{10 + i}",
                      r.choice(["Ubuntu 22.04", "Debian 12", "RHEL 9"]))
            self._link("rt-dc", sid)
        for i in range(26):
            cid = f"ws-{i + 1:03d}"
            self._add(cid, f"Workstation {i + 1:03d}", "computer", "Corporate LAN", f"10.20.2.{20 + i}",
                      r.choice(["Windows 11", "macOS 14", "Ubuntu 24.04"]))
            self._link("rt-corp", cid)
        iot_kinds = ["Camera", "Thermostat", "Badge Reader", "Printer", "Sensor Hub", "Smart Display"]
        for i in range(16):
            iid = f"iot-{i + 1:02d}"
            self._add(iid, f"{iot_kinds[i % len(iot_kinds)]} {i + 1:02d}", "iot", "IoT VLAN", f"10.30.3.{30 + i}",
                      "Embedded Linux")
            self._link("rt-iot", iid)
        for i, svc in enumerate(["Object Storage", "Identity Provider", "CDN Edge", "Analytics Warehouse", "SaaS Email"]):
            cid = f"cloud-{i + 1:02d}"
            self._add(cid, svc, "cloud", "Cloud", f"172.16.{i}.10", "Managed service")
            self._link(self.rng.choice(["gw-01", "gw-02"]), cid)
        for i in range(24):
            prefix = "203.0.113" if i % 2 == 0 else "198.51.100"
            code, cname, lat, lon = SIM_REGIONS[i % len(SIM_REGIONS)]
            self.externals.append({
                "ip": f"{prefix}.{10 + i * 7}", "name": f"external {prefix}.{10 + i * 7}",
                "geo": {"country": code, "countryName": cname,
                        "lat": lat + self.rng.uniform(-3, 3), "lon": lon + self.rng.uniform(-3, 3),
                        "simulated": True},
            })
        self.devices["iot-07"]["online"] = False

    def topology(self) -> dict[str, Any]:
        return {"devices": list(self.devices.values()), "links": self.links}

    # ------------------------------------------------------------------- warmup
    def warmup(self, ticks: int) -> None:
        """Fast-forward baseline traffic so the detector can learn before going live."""
        self.warming = True
        start = time.time() - ticks * self.tick_seconds
        for i in range(ticks):
            self.tick(now=start + i * self.tick_seconds)
        if not self.detector.ready and self.detector.collected:
            self.detector.fit()
        self.warming = False
        self.metrics.clear()
        self.eval_log.clear()
        for d in self.devices.values():
            d["bytesIn"] = d["bytesOut"] = d["connections"] = 0

    # ---------------------------------------------------------------- generation
    def _next_id(self, prefix: str) -> str:
        self.seq += 1
        return f"{prefix}-{self.run_id}{self.seq:07d}"

    def _flow(self, now: float, src: str, dst_ip: str, protocol: str, port: int,
              bytes_: int, packets: int, direction: str | None = None) -> dict[str, Any]:
        dev = self.devices[src]
        dst_id = self.ip_index.get(dst_ip)
        ext = next((e for e in self.externals if e["ip"] == dst_ip), None) if dst_id is None else None
        external = dst_id is None
        return {
            "id": self._next_id("EV"), "ts": now, "deviceId": src, "srcIp": dev["ip"], "dstIp": dst_ip,
            "dstId": dst_id, "dstName": self.devices[dst_id]["name"] if dst_id else (ext["name"] if ext else dst_ip),
            "protocol": protocol, "port": port, "bytes": int(bytes_), "packets": max(1, int(packets)),
            "direction": direction or ("outbound" if external else "internal"), "external": external,
            "geo": ext["geo"] if ext else None, "simulated": self.simulate,
        }

    def _pick_proto(self, type_: str) -> tuple[str, int]:
        roll, acc = self.rng.random(), 0.0
        for proto, port, w in PROTOCOLS_BY_TYPE[type_]:
            acc += w
            if roll <= acc:
                return proto, port
        p = PROTOCOLS_BY_TYPE[type_][0]
        return p[0], p[1]

    def _diurnal(self, now: float) -> float:
        hour = (now / 3600.0) % 24
        return 0.65 + 0.35 * math.sin((hour - 6) / 24 * 2 * math.pi)

    def _baseline_flows(self, now: float) -> list[dict[str, Any]]:
        flows = []
        factor = self._diurnal(now)
        servers = [d for d in self.devices if d.startswith("srv-")]
        clouds = [d for d in self.devices if d.startswith("cloud-")]
        for dev in self.devices.values():
            if not dev["online"]:
                continue
            lam = RATE[dev["type"]] * factor
            n = int(lam) + (1 if self.rng.random() < lam - int(lam) else 0)
            for _ in range(n):
                proto, port = self._pick_proto(dev["type"])
                roll = self.rng.random()
                if dev["type"] in ("computer", "iot") and roll < 0.45:
                    dst = self.devices[self.rng.choice(servers)]["ip"]
                elif roll < 0.75 and dev["type"] != "cloud":
                    dst = self.devices[self.rng.choice(clouds)]["ip"]
                else:
                    dst = self.rng.choice(self.externals[:8])["ip"]
                size = int(self.rng.lognormvariate(9.2 if dev["type"] != "iot" else 7.0, 0.8))
                flows.append(self._flow(now, dev["id"], dst, proto, port, size, size / self.rng.uniform(500, 1200)))
        return flows

    def _maybe_start_scenario(self) -> None:
        if self.warming or len(self.scenarios) >= 2 or self.rng.random() > 0.035:
            return
        kind = self.rng.choice(SCENARIOS)
        pool = [d for d, v in self.devices.items() if v["online"] and d not in self.scenarios and
                v["type"] in (("iot",) if kind == "unusual_protocol" else ("computer", "server", "iot"))]
        if pool:
            self.scenarios[self.rng.choice(pool)] = Scenario(kind, self.rng.randint(8, 18), self.rng.choice(self.externals)["ip"])

    def _scenario_flows(self, now: float) -> list[dict[str, Any]]:
        flows = []
        servers = [d for d in self.devices if d.startswith("srv-")]
        for dev_id, sc in list(self.scenarios.items()):
            r = self.rng
            self.scenario_seen[dev_id] = (self.tick_no, sc.kind)
            if sc.kind == "port_scan":
                target = self.devices[r.choice(servers)]["ip"]
                for _ in range(r.randint(20, 45)):
                    flows.append(self._flow(now, dev_id, target, "TCP", r.randint(1, 1024), r.randint(60, 180), 1))
            elif sc.kind == "exfiltration":
                for _ in range(r.randint(2, 4)):
                    b = r.randint(2_000_000, 9_000_000)
                    flows.append(self._flow(now, dev_id, sc.target, "HTTPS", 443, b, b / 1400))
            elif sc.kind == "brute_force":
                target = self.devices["srv-auth"]["ip"]
                for _ in range(r.randint(12, 30)):
                    flows.append(self._flow(now, dev_id, target, "SSH", 22, r.randint(300, 900), r.randint(4, 9)))
            elif sc.kind == "unusual_protocol":
                for _ in range(r.randint(4, 9)):
                    flows.append(self._flow(now, dev_id, sc.target, r.choice(["SSH", "TELNET"]),
                                            r.choice([22, 23, 2323]), r.randint(200, 2000), r.randint(3, 12)))
            elif sc.kind == "fan_out":
                for d in r.sample(list(self.devices.values()), 18):
                    flows.append(self._flow(now, dev_id, d["ip"], "ICMP", 0, 84, 1))
            sc.remaining -= 1
            if sc.remaining <= 0:
                del self.scenarios[dev_id]
        return flows

    def _maybe_toggle_offline(self) -> None:
        if self.warming or self.rng.random() > 0.01:
            return
        dev = self.rng.choice([d for d in self.devices.values() if d["type"] in ("iot", "computer")])
        dev["online"] = not dev["online"]

    # ------------------------------------------------------------------- ingest
    def ingest(self, records: list[dict[str, Any]]) -> int:
        """Queue externally supplied (passive, authorised) flow records. An empty batch is a heartbeat."""
        self.last_ingest = time.time()
        room = max(0, INGEST_QUEUE_MAX - len(self.ingest_queue))
        self.ingest_queue.extend(records[:room])
        return min(room, len(records))

    def register_hosts(self, hosts: list[dict[str, Any]]) -> int:
        """Add or update devices a collector has actually observed on the local network."""
        self.last_ingest = time.time()
        for h in hosts:
            dev_id = self.ip_index.get(h["ip"])
            if dev_id is None:
                dev_id = self._add_live(h["ip"], h.get("name"), h.get("type") or "computer",
                                        h.get("group") or "Local network", h.get("os") or "Unknown")
            else:
                dev = self.devices[dev_id]
                for key in ("name", "type", "group", "os"):
                    if h.get(key) and dev[key] != h[key]:
                        dev[key] = h[key]
                        self.topology_dirty = True
            self.devices[dev_id]["lastSeen"] = time.time()
            via = self.ip_index.get(h.get("via") or "")
            if via and via != dev_id and via not in self.neighbors[dev_id]:
                self._link(via, dev_id)
                self.topology_dirty = True
        return len(hosts)

    def _add_live(self, ip: str, name: str | None, type_: str, group: str, os_: str) -> str:
        dev_id = f"dev-{ip.replace('.', '-').replace(':', '-')}"
        self._add(dev_id, name or ip, type_, group, ip, os_)
        self.devices[dev_id]["simulated"] = False
        self.topology_dirty = True
        return dev_id

    def _drain_ingest(self, now: float) -> list[dict[str, Any]]:
        flows, queue, self.ingest_queue = [], self.ingest_queue, []
        for rec in queue:
            src_ip = rec["src_ip"]
            dev_id = self.ip_index.get(src_ip)
            if dev_id is None:
                dev_id = self._add_live(src_ip, rec.get("src_name"), rec.get("device_type", "computer"),
                                        "Discovered", "Unknown")
            sent, received = int(rec.get("bytes", 0)), int(rec.get("bytes_in") or 0)
            flow = self._flow(rec.get("ts") or now, dev_id, rec["dst_ip"], rec.get("protocol", "TCP").upper(),
                              int(rec.get("dst_port", 0)), sent + received, int(rec.get("packets", 1)))
            flow["bytesOut"], flow["bytesIn"] = sent, received  # as measured by the collector
            flow["external"] = is_external(rec["dst_ip"])
            flow["direction"] = rec.get("direction") or ("outbound" if flow["external"] else "internal")
            if rec.get("conn_id"):
                flow["connId"] = rec["conn_id"]
            if rec.get("dst_name") and flow["dstId"] is None:
                flow["dstName"] = rec["dst_name"]
            flow["simulated"] = False
            flow["geo"] = None  # no GeoIP database is bundled: never guess real locations
            flows.append(flow)
        return flows

    # --------------------------------------------------------------- processing
    @staticmethod
    def _features(window: deque) -> dict[str, float]:
        flows = [f for tick in window for f in tick]
        if not flows:
            return {f: 0.0 for f in FEATURES}
        out_bytes = sum(out_bytes_of(f) for f in flows)
        in_bytes = sum(in_bytes_of(f) for f in flows)
        packets = sum(f["packets"] for f in flows)
        return {
            "connections": float(len({conn_key(f) for f in flows})),
            "bytes_out": float(out_bytes),
            "bytes_in": float(in_bytes),
            "distinct_ports": float(len({f["port"] for f in flows})),
            "distinct_destinations": float(len({f["dstIp"] for f in flows})),
            "external_ratio": sum(1 for f in flows if f["external"]) / len(flows),
            "ssh_attempts": float(len({conn_key(f) for f in flows if f["protocol"] in ("SSH", "TELNET")})),
            "avg_packet_size": (out_bytes + in_bytes) / max(packets, 1),
        }

    def tick(self, now: float | None = None) -> TickResult:
        now = now or time.time()
        self.tick_no += 1
        flows: list[dict[str, Any]] = []
        if self.simulate:
            self._maybe_toggle_offline()
            self._maybe_start_scenario()
            flows += self._baseline_flows(now)
            flows += self._scenario_flows(now)
        flows += self._drain_ingest(now)

        per_dev: dict[str, list] = defaultdict(list)
        for f in flows:
            per_dev[f["deviceId"]].append(f)
        for dev_id, dev in self.devices.items():
            fs = per_dev.get(dev_id, [])
            self.window[dev_id].append(fs)
            if fs:
                dev["lastSeen"] = now
                dev["bytesOut"] += sum(out_bytes_of(f) for f in fs)
                dev["bytesIn"] += sum(in_bytes_of(f) for f in fs)
                dev["connections"] += len(fs)
            if not self.simulate:
                dev["online"] = dev["lastSeen"] is not None and now - dev["lastSeen"] < OFFLINE_AFTER_S

        t0 = time.perf_counter()
        anomalies = self._detect(now)
        latency_ms = (time.perf_counter() - t0) * 1000.0
        self._update_statuses()
        metrics = self._metrics(now, flows, latency_ms)
        devices = [{k: d[k] for k in ("id", "status", "risk", "lastSeen", "bytesIn", "bytesOut", "connections")}
                   for d in self.devices.values()]
        return TickResult(flows, anomalies, metrics, devices)

    # ------------------------------------------------------------------ learning
    def _learn(self) -> None:
        """Advance learning by one observed tick. A quiet network is also something to learn from."""
        if not self.simulate and time.time() - (self.last_ingest or 0) > COLLECTOR_QUIET_S:
            return
        self.learned_ticks += 1
        n = self.learned_ticks
        if not self.detector.ready:
            due = not self.warming and n >= self.learn_ticks_required and self.detector.collected >= MIN_DEVICE_SAMPLES
        else:
            due = not self.simulate and (n in REFIT_TICKS or n % REFIT_EVERY == 0)
        if due:
            self.detector.fit()
            self.baseline_dirty = True

    def export_baseline(self) -> dict[str, list[list[float]]]:
        return {d: [[round(float(x), 4) for x in v] for v in rows] for d, rows in self.detector.samples.items()}

    def restore_baseline(self, samples: dict[str, list[list[float]]]) -> bool:
        """Continue from a saved baseline, so detection is ready as soon as monitoring starts."""
        longest = max((len(r) for r in samples.values()), default=0)
        if longest < MIN_DEVICE_SAMPLES:
            return False
        for d, rows in samples.items():
            for r in rows:
                self.detector.observe(d, np.array(r, dtype=float))
        self.detector.fit()
        self.learned_ticks = longest
        return True

    def _detect(self, now: float) -> list[dict[str, Any]]:
        was_ready = self.detector.ready
        self._learn()
        ids = [d for d, v in self.devices.items() if v["online"] and len(self.window[d]) >= WINDOW // 2]
        if not ids:
            return []
        raws = {d: self._features(self.window[d]) for d in ids}
        ids = [d for d in ids if raws[d]["connections"] > 0]  # an empty window carries no evidence
        if not ids:
            return []
        vecs = [to_model_space(raws[d]) for d in ids]
        if not was_ready:
            for d, v in zip(ids, vecs):
                self.detector.observe(d, v)
            return []
        scores = self.detector.score(ids, vecs)
        out = []
        for d, v, s in zip(ids, vecs, scores):
            # keep refining, but never from windows that look suspicious or follow an alert
            if not self.simulate and not s.flagged and self.cooldown.get(d, -10_000) + COOLDOWN_TICKS < self.tick_no:
                self.detector.observe(d, v)
            # ground truth: the scored window contains traffic generated by a simulated scenario
            seen = self.scenario_seen.get(d)
            label = seen is not None and self.tick_no - seen[0] < WINDOW
            if self.simulate:
                self.eval_log.append(EvalRecord(s.risk, label, s.flagged, seen[1] if label else None))
            if s.flagged and self.cooldown.get(d, -10_000) + COOLDOWN_TICKS < self.tick_no:
                first, _, peak = self.pending.get(d, (self.tick_no, None, None))
                if peak is None or s.risk > peak.risk:
                    self.pending[d] = (first, raws[d], s)
        for d, (first, raw, peak) in list(self.pending.items()):
            if peak.risk >= 90 or self.tick_no - first >= PEAK_TICKS:
                del self.pending[d]
                self.cooldown[d] = self.tick_no
                out.append(self._make_anomaly(now, d, raw, peak))
        return out

    def _make_anomaly(self, now: float, dev_id: str, raw: dict[str, float], s) -> dict[str, Any]:
        dev = self.devices[dev_id]
        base = self.detector.baseline(dev_id)
        absz = np.abs(s.z)
        contrib_total = float(sum(v for v in absz if v >= 1.0)) or 1.0
        feats = []
        for i, name in enumerate(FEATURES):
            feats.append({
                "name": name, "label": LABELS[name], "value": round(raw[name], 3),
                "baseline": round(from_model_space(name, float(base[i])), 3), "z": round(float(s.z[i]), 2),
                "contribution": round(float(absz[i]) / contrib_total if absz[i] >= 1.0 else 0.0, 3),
            })
        feats.sort(key=lambda f: -abs(f["z"]))
        feats.sort(key=lambda f: f["name"] in CONTEXT_FEATURES)  # lead with what can trigger an alert
        top = feats[0]
        risk = s.risk
        severity = "critical" if risk >= 90 else "high" if risk >= 75 else "medium" if risk >= 60 else "low"
        related = [f for tick in self.window[dev_id] for f in tick][-14:]
        geo = next((f["geo"] for f in reversed(related) if f.get("geo")), None)
        second = feats[1] if len(feats) > 1 and abs(feats[1]["z"]) >= 2 else None
        explanation = (
            f"{dev['name']} ({dev['ip']}) was scored {risk:.0f}/100 because its last {WINDOW}-second "
            f"activity window deviated from its own learned baseline. The strongest signal was "
            f"{top['label'].lower()}: {fmt(top['value'])} observed against a typical {fmt(top['baseline'])} "
            f"({top['z']:+.1f}σ)."
        )
        if second:
            explanation += (f" {second['label']} was also unusual at {fmt(second['value'])} "
                            f"(typical {fmt(second['baseline'])}).")
        explanation += (" This is a statistical deviation from normal behaviour, not a confirmed attack; "
                        "use the related events to verify.")
        self.anomaly_count += 1
        anomaly = {
            "id": self._next_id("AN"), "ts": now, "deviceId": dev_id, "deviceName": dev["name"],
            "severity": severity, "riskScore": risk, "kind": KIND_BY_FEATURE[top["name"]], "status": "open",
            "expected": f"{top['label']} ≈ {fmt(top['baseline'])} per {WINDOW}s window",
            "observed": f"{top['label']} = {fmt(top['value'])} ({top['z']:+.1f}σ)",
            "explanation": explanation, "features": feats, "relatedEventIds": [f["id"] for f in related],
            "relatedEvents": related, "steps": STEPS_BY_FEATURE[top["name"]] + [
                "Document findings and decide whether containment is required under your response policy."],
            "notes": [], "geo": geo, "detector": self.detector.name, "simulated": self.simulate,
        }
        self.open_anomalies[anomaly["id"]] = (severity, self.tick_no)
        self.recent_risk[dev_id] = (risk, severity, self.tick_no)
        return anomaly

    def _update_statuses(self) -> None:
        for dev_id, dev in self.devices.items():
            rr = self.recent_risk.get(dev_id)
            age = self.tick_no - rr[2] if rr else 10_000
            dev["risk"] = round(rr[0] * math.exp(-age / 120.0), 1) if rr else 0.0
            if not dev["online"]:
                dev["status"] = "offline"
            elif rr and age < 90 and rr[1] in ("critical", "high"):
                dev["status"] = "critical"
            elif rr and age < 90:
                dev["status"] = "suspicious"
            elif self.window[dev_id] and self.window[dev_id][-1]:
                dev["status"] = "active"
            else:
                dev["status"] = "normal"

    def set_anomaly_status(self, anomaly_id: str, status: str) -> None:
        if status in ("open", "investigating"):
            return
        self.open_anomalies.pop(anomaly_id, None)

    def _metrics(self, now: float, flows: list[dict[str, Any]], latency_ms: float) -> dict[str, Any]:
        protocols: dict[str, int] = defaultdict(int)
        for f in flows:
            protocols[f["protocol"]] += 1
        out_b = sum(out_bytes_of(f) for f in flows)
        in_b = sum(in_bytes_of(f) for f in flows)
        online = sum(1 for d in self.devices.values() if d["online"])
        sessions = len({conn_key(f) for d in self.devices for t in list(self.window[d])[-5:] for f in t})
        crit = sum(1 for sev, _ in self.open_anomalies.values() if sev in ("critical", "high"))
        # recent open alerts weigh more (half-life ~5 min) so health reflects current posture
        load = sum((0.12 if sev in ("critical", "high") else 0.03) * 0.5 ** ((self.tick_no - t) * self.tick_seconds / 300)
                   for sev, t in self.open_anomalies.values())
        health = max(0.0, 100.0 * math.exp(-load) - (len(self.devices) - online) / max(len(self.devices), 1) * 20)
        m = {
            "ts": now, "bytesInPs": int(in_b / self.tick_seconds), "bytesOutPs": int(out_b / self.tick_seconds),
            "eps": round(len(flows) / self.tick_seconds, 1), "activeSessions": sessions, "devicesOnline": online,
            "devicesTotal": len(self.devices), "openAnomalies": len(self.open_anomalies), "criticalOpen": crit,
            "health": round(health, 1), "latencyMs": round(latency_ms, 2), "protocols": dict(protocols),
            "detectorReady": self.detector.ready, "simulated": self.simulate,
            "learning": 1.0 if self.detector.ready else round(min(0.99, self.learned_ticks / self.learn_ticks_required), 2),
            "lastIngest": self.last_ingest,
        }
        self.metrics.append(m)
        return m

    # ------------------------------------------------------------- evaluation
    def evaluation(self) -> dict[str, Any]:
        """Evaluate the detector against simulated ground truth. Computed, never hard-coded."""
        recs = list(self.eval_log)
        base = {
            "available": False, "detector": self.detector.name, "ready": self.detector.ready,
            "trainedSamples": self.detector.trained_samples, "features": [LABELS[f] for f in FEATURES],
            "evaluatedWindows": len(recs), "groundTruth": "simulated scenario labels" if self.simulate else None,
        }
        if not self.simulate:
            base["reason"] = "No labelled ground truth exists for live traffic, so accuracy metrics are not computed."
            return base
        positives = sum(r.label for r in recs)
        if len(recs) < 200 or positives < 5:
            base["reason"] = "Collecting evaluation windows (need >= 200 windows and >= 5 labelled anomalous windows)."
            base["positives"] = positives
            return base
        tp = sum(1 for r in recs if r.flagged and r.label)
        fp = sum(1 for r in recs if r.flagged and not r.label)
        fn = sum(1 for r in recs if not r.flagged and r.label)
        tn = len(recs) - tp - fp - fn
        precision = tp / (tp + fp) if tp + fp else 0.0
        recall = tp / (tp + fn) if tp + fn else 0.0
        f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
        raws = np.array([r.raw for r in recs])
        labels = np.array([r.label for r in recs])
        order = np.argsort(-raws)
        sorted_labels = labels[order]
        tps = np.cumsum(sorted_labels)
        fps = np.cumsum(~sorted_labels)
        tpr = tps / max(positives, 1)
        fpr = fps / max(len(recs) - positives, 1)
        xs, ys = np.concatenate([[0.0], fpr]), np.concatenate([[0.0], tpr])
        auc = float(np.sum(np.diff(xs) * (ys[1:] + ys[:-1]) / 2.0))
        idx = np.linspace(0, len(tpr) - 1, num=min(60, len(tpr))).astype(int)
        lo, hi = float(raws.min()), float(raws.max())
        bins = np.linspace(lo, hi, 25)
        per_kind: dict[str, dict[str, int]] = defaultdict(lambda: {"windows": 0, "detected": 0})
        for r in recs:
            if r.kind:
                per_kind[r.kind]["windows"] += 1
                per_kind[r.kind]["detected"] += int(r.flagged)
        return {
            **base, "available": True, "positives": positives,
            "confusion": {"tp": tp, "fp": fp, "fn": fn, "tn": tn},
            "precision": round(precision, 4), "recall": round(recall, 4), "f1": round(f1, 4),
            "accuracy": round((tp + tn) / len(recs), 4), "auc": round(auc, 4),
            "threshold": "risk score; flag = forest outlier or >= 8 sigma",
            "roc": [{"fpr": round(float(fpr[i]), 4), "tpr": round(float(tpr[i]), 4)} for i in idx],
            "histogram": {
                "bins": [round(float(b), 3) for b in bins[:-1]],
                "normal": np.histogram(raws[~labels], bins=bins)[0].tolist(),
                "anomalous": np.histogram(raws[labels], bins=bins)[0].tolist(),
            },
            "perScenario": [{"scenario": k, **v, "recall": round(v["detected"] / v["windows"], 4)}
                            for k, v in sorted(per_kind.items())],
        }


def fmt(v: float) -> str:
    if abs(v) >= 1_000_000:
        return f"{v / 1_000_000:.1f}M"
    if abs(v) >= 1_000:
        return f"{v / 1_000:.1f}k"
    if abs(v) < 1 and v != 0:
        return f"{v:.2f}"
    return f"{v:.0f}" if float(v).is_integer() else f"{v:.1f}"
