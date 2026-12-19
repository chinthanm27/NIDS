"""Passive live collector: reads this computer's own network traffic and feeds NIDS.

    python -m collector                 # auto-select the interface with the default route
    python -m collector --list          # show interfaces
    python -m collector --no-dns        # do not record the domain names this PC looks up

It never sends packets to other devices and never puts the adapter in promiscuous mode, so it sees
this PC's traffic plus broadcast/multicast from other LAN devices. Payloads are not stored or sent.
Needs Npcap on Windows; on Linux/macOS run it with capture privileges.
"""
from __future__ import annotations

import argparse
import ctypes
import json
import logging
import os
import platform
import socket
import sys
import threading
import time
import urllib.error
import urllib.request

logging.getLogger("scapy").setLevel(logging.ERROR)
from scapy.all import DNS, conf, get_if_hwaddr  # noqa: E402

from .flows import FlowTable  # noqa: E402

BATCH = 2000
KERNEL_BUFFER = 32 * 1024 * 1024  # Npcap's default 1 MB overflows during fast downloads


def ingest_key() -> str:
    """Same setting the API uses: environment first, then backend/.env."""
    from app.config import get_settings
    return get_settings().ingest_key


INGEST_KEY = ingest_key()


def dns_answers(payload: bytes):
    msg = DNS(payload)
    if not msg.qr or not msg.qd:
        return
    name = msg.qd[0].qname.decode("ascii", "replace").rstrip(".")
    for rr in msg.an or []:
        if rr.type in (1, 28):
            yield str(rr.rdata), name


def post(api: str, path: str, body: list) -> None:
    headers = {"Content-Type": "application/json"}
    if INGEST_KEY:
        headers["X-Ingest-Key"] = INGEST_KEY
    req = urllib.request.Request(api + path, json.dumps(body).encode(), headers)
    with urllib.request.urlopen(req, timeout=5) as res:
        res.read()


def enlarge_buffer(sock) -> None:
    try:
        from scapy.libs.winpcapy import pcap_setbuff
        pcap_setbuff(sock.pcap_fd.pcap, KERNEL_BUFFER)
    except (ImportError, AttributeError):
        pass  # not Windows: libpcap manages its own buffer


def dropped_packets(sock) -> int | None:
    """Packets the capture driver had to discard, or None if it can't say."""
    try:
        from scapy.libs.winpcapy import pcap_stat, pcap_stats
        stats = (ctypes.c_uint * 8)()  # received, dropped, dropped by interface, ...
        if pcap_stats(sock.pcap_fd.pcap, ctypes.cast(stats, ctypes.POINTER(pcap_stat))) == 0:
            return stats[1]
    except (ImportError, AttributeError):
        pass
    return None


def pick_interface(wanted: str | None):
    if wanted:
        for i in conf.ifaces.values():
            if wanted.lower() in (str(i.name).lower(), str(i.description).lower(), str(i.network_name).lower(), i.ip):
                return i
        sys.exit(f"Interface {wanted!r} not found. Use --list to see the choices.")
    return conf.ifaces.dev_from_networkname(conf.route.route("0.0.0.0")[0])


def find_gateway(iface) -> str | None:
    for r in conf.route.routes:  # (net, mask, gateway, iface, address, metric)
        if r[0] == 0 and r[1] == 0 and r[3] == iface.network_name and r[2] != "0.0.0.0":
            return r[2]
    return None


def main() -> None:
    ap = argparse.ArgumentParser(prog="python -m collector", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--api", default="http://127.0.0.1:8000")
    ap.add_argument("--iface", help="name, description or IP of the interface")
    ap.add_argument("--list", action="store_true", help="list interfaces and exit")
    ap.add_argument("--no-dns", action="store_true", help="do not resolve names from observed DNS answers")
    ap.add_argument("--exit-with-parent", action="store_true", help=argparse.SUPPRESS)  # used by the web app
    args = ap.parse_args()
    if args.exit_with_parent:
        def watch() -> None:
            sys.stdin.buffer.read()  # returns when the API closes the pipe or dies
            os._exit(0)
        threading.Thread(target=watch, daemon=True).start()

    if args.list:
        for i in conf.ifaces.values():
            print(f"{i.name:32} {i.ip or '-':16} {i.description}")
        return

    if platform.system() == "Windows" and not conf.use_pcap:
        sys.exit("Npcap is not installed. Get it from https://npcap.com/#download, then press Run again.")
    iface = pick_interface(args.iface)
    if not iface.ip:
        sys.exit(f"{iface.name} has no IPv4 address. Choose another with --iface.")
    gateway = find_gateway(iface)
    table = FlowTable(iface.ip, get_if_hwaddr(iface), None if args.no_dns else dns_answers)
    try:
        sock = conf.L2listen(iface=iface, promisc=False)
        enlarge_buffer(sock)
    except Exception as exc:
        sys.exit(f"Could not open {iface.name} for capture: {exc}\nOn Windows, install Npcap (https://npcap.com).")

    failure: list[str] = []

    def capture() -> None:
        while True:
            try:
                _, data, _ = sock.recv_raw(65535)
                if data:
                    table.add(data)
            except Exception as exc:
                failure.append(str(exc))
                return

    threading.Thread(target=capture, daemon=True).start()
    print(f"Listening on {iface.name} ({iface.ip}), gateway {gateway or 'none'}. Ctrl+C to stop.", flush=True)

    def hosts() -> list[dict]:
        own = {"ip": iface.ip, "name": f"{socket.gethostname()} (this PC)", "type": "computer",
               "group": "This PC", "os": f"{platform.system()} {platform.release()}", "via": gateway}
        gw = [{"ip": gateway, "name": "Network gateway", "type": "gateway", "group": "Network"}] if gateway else []
        cutoff = time.time() - 30
        with table.lock:
            seen = [ip for ip, ts in table.hosts.items() if ts > cutoff and ip not in (iface.ip, gateway)]
        return [*gw, own, *({"ip": ip, "group": "Local network", "via": gateway} for ip in seen)]

    connected, n, last_log, last_packets = None, 0, time.time(), 0
    while True:
        time.sleep(1.0)
        if failure:
            sys.exit(f"Capture stopped: {failure[0]}")
        flows = table.flush()
        try:
            if connected is not True or n % 10 == 0:  # re-announce so a restarted API recovers
                post(args.api, "/api/ingest/hosts", hosts())
            for i in range(0, max(1, len(flows)), BATCH):  # an empty batch is a heartbeat
                post(args.api, "/api/ingest/flows", flows[i:i + BATCH])
            if connected is not True:
                print(f"Connected to {args.api}", flush=True)
            connected = True
        except urllib.error.HTTPError as exc:
            if exc.code == 409:
                sys.exit("The API is in demo mode. Start it with NS_DATA_MODE=live.")
            if exc.code == 401:
                sys.exit("The API requires NS_INGEST_KEY, and it must match the API's. Run setup.cmd to create one.")
            print(f"API rejected data: {exc.code} {exc.read(200)!r}", flush=True)
        except OSError as exc:
            if connected is not False:
                print(f"API not reachable at {args.api} ({exc}); retrying. Flows seen meanwhile are dropped.", flush=True)
            connected = False
        n += 1
        if time.time() - last_log >= 10:
            print(f"{time.strftime('%H:%M:%S')}  {table.packets - last_packets} packets in 10s, "
                  f"{len(flows)} active flows, {len(table.hosts)} LAN devices seen, "
                  f"{'unknown' if (d := dropped_packets(sock)) is None else d} dropped in total", flush=True)
            last_log, last_packets = time.time(), table.packets


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
