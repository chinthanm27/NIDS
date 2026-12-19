"""Packet headers -> per-connection flow records. Pure logic, no capture code, so it is testable.

Only addresses, ports, sizes and (optionally) DNS answers are read. Payloads are never kept.
"""
from __future__ import annotations

import ipaddress
import struct
import threading
import time
import zlib
from dataclasses import dataclass
from functools import lru_cache

SERVICES = {
    20: "FTP", 21: "FTP", 22: "SSH", 23: "TELNET", 2323: "TELNET", 25: "SMTP", 53: "DNS", 67: "DHCP", 68: "DHCP",
    80: "HTTP", 8080: "HTTP", 110: "POP3", 123: "NTP", 137: "NETBIOS", 138: "NETBIOS", 139: "SMB", 143: "IMAP",
    443: "HTTPS", 445: "SMB", 465: "SMTP", 546: "DHCP", 547: "DHCP", 587: "SMTP", 853: "DNS", 993: "IMAP",
    1433: "SQL", 1883: "MQTT", 1900: "SSDP", 3306: "SQL", 3389: "RDP", 5353: "MDNS", 5355: "LLMNR", 5432: "SQL",
    8883: "MQTT",
}
IDLE_S = 300
MTU = 1500
ZERO = {"0.0.0.0", "::"}


def service_name(transport: str, port: int) -> str:
    if transport in ("ICMP", "ARP"):
        return transport
    if transport == "UDP" and port == 443:
        return "QUIC"
    return SERVICES.get(port, transport)


@lru_cache(maxsize=8192)
def is_lan(ip: str) -> bool:
    a = ipaddress.ip_address(ip)
    return (a.is_private or a.is_link_local) and not (
        a.is_multicast or a.is_unspecified or a.is_loopback or ip == "255.255.255.255")


@lru_cache(maxsize=8192)
def ip_text(raw: bytes) -> str:
    return str(ipaddress.ip_address(raw))


@dataclass
class Packet:
    transport: str
    src: str
    dst: str
    sport: int
    dport: int
    size: int
    src_mac: str
    flags: int = 0
    payload: bytes = b""  # populated for DNS answers only, then discarded


def parse(frame: bytes) -> Packet | None:
    """Decode an Ethernet frame's headers. Returns None for anything that isn't ARP/IPv4/IPv6."""
    try:
        etype, off = struct.unpack_from("!H", frame, 12)[0], 14
        if etype == 0x8100:
            etype, off = struct.unpack_from("!H", frame, 16)[0], 18
        mac = frame[6:12].hex(":")
        if etype == 0x0806:
            src, dst = (ip_text(frame[off + o:off + o + 4]) for o in (14, 24))
            return Packet("ARP", src, dst, 0, 0, len(frame), mac)
        if etype == 0x0800:
            ihl = (frame[off] & 0x0F) * 4
            total, proto = struct.unpack_from("!H", frame, off + 2)[0], frame[off + 9]
            fragment = struct.unpack_from("!H", frame, off + 6)[0] & 0x1FFF
            src, dst = (ip_text(frame[off + o:off + o + 4]) for o in (12, 16))
            l4, size = off + ihl, total or len(frame) - off  # 0 when the NIC segments for us
        elif etype == 0x86DD:
            proto, fragment = frame[off + 6], 0
            src, dst = (ip_text(frame[off + o:off + o + 16]) for o in (8, 24))
            l4, size = off + 40, struct.unpack_from("!H", frame, off + 4)[0] + 40
        else:
            return None
        if proto in (1, 58):
            return Packet("ICMP", src, dst, 0, 0, size, mac)
        if proto not in (6, 17) or fragment:
            return None
        sport, dport = struct.unpack_from("!HH", frame, l4)
        if proto == 6:
            return Packet("TCP", src, dst, sport, dport, size, mac, flags=frame[l4 + 13])
        return Packet("UDP", src, dst, sport, dport, size, mac, payload=frame[l4 + 8:] if sport == 53 else b"")
    except (struct.error, IndexError, ValueError):
        return None


@dataclass
class Conn:
    client: tuple[str, int]
    server: tuple[str, int]
    transport: str
    id: str
    last: float
    sent: int = 0
    received: int = 0
    packets: int = 0


class FlowTable:
    """Aggregates packets into one record per active connection per flush."""

    def __init__(self, own_ip: str, own_mac: str, dns_parser=None):
        self.own_ip, self.own_mac = own_ip, own_mac.lower()
        self.dns_parser = dns_parser
        self.own_addresses = {own_ip}  # this PC also uses several IPv6 addresses; report it as one device
        self.conns: dict[tuple, Conn] = {}
        self.names: dict[str, str] = {}
        self.hosts: dict[str, float] = {}  # LAN IPv4 address -> last seen
        self.lock = threading.Lock()
        self.packets = 0

    def _ip(self, ip: str) -> str:
        return self.own_ip if ip in self.own_addresses else ip

    def add(self, frame: bytes, now: float | None = None) -> None:
        p = parse(frame)
        if p is None or p.src in ZERO:
            return
        now = now or time.time()
        with self.lock:
            self.packets += 1
            if p.src_mac == self.own_mac:
                self.own_addresses.add(p.src)
            if p.payload and self.dns_parser:
                self._learn_names(p.payload)
            p.src, p.dst = self._ip(p.src), self._ip(p.dst)
            if p.src == p.dst:
                return
            if ":" not in p.src and is_lan(p.src):
                self.hosts[p.src] = now
            self._account(p, now)

    def _learn_names(self, payload: bytes) -> None:
        try:
            for ip, name in self.dns_parser(payload):
                if len(self.names) > 20_000:
                    self.names.clear()
                self.names[ip] = name
        except Exception:
            pass  # malformed DNS is not our problem

    def _account(self, p: Packet, now: float) -> None:
        a, b = (p.src, p.sport), (p.dst, p.dport)
        key = (p.transport, *sorted((a, b)))
        conn = self.conns.get(key)
        syn, ack = p.flags & 0x02, p.flags & 0x10
        if conn is None or (syn and not ack and now - conn.last > 5):
            # who started it: the SYN sender; otherwise the lower port is the service side
            src_is_client = not ack if syn else not (p.sport and p.sport < p.dport)
            client, server = (a, b) if src_is_client else (b, a)
            ident = f"{p.transport}|{client}|{server}|{now}".encode()
            conn = self.conns[key] = Conn(client, server, p.transport,
                                          f"{zlib.crc32(ident):08x}{zlib.crc32(ident[::-1]):08x}", now)
        conn.last = now
        # NICs merge TCP segments before capture; count the packets that were really on the wire
        conn.packets += max(1, -(-p.size // MTU))
        if a == conn.client:
            conn.sent += p.size
        else:
            conn.received += p.size

    def flush(self, now: float | None = None) -> list[dict]:
        """Records for connections active since the last flush, from the local device's point of view."""
        now = now or time.time()
        out = []
        with self.lock:
            for key, c in list(self.conns.items()):
                if not c.packets:
                    if now - c.last > IDLE_S:
                        del self.conns[key]
                    continue
                local, remote, sent, received, direction = c.client[0], c.server[0], c.sent, c.received, None
                if not is_lan(local) and is_lan(remote):  # connection opened from the internet to a LAN host
                    local, remote, sent, received, direction = remote, local, received, sent, "inbound"
                packets = c.packets
                c.sent = c.received = c.packets = 0
                if ":" in local or not is_lan(local):  # IPv6 LAN neighbours can't be tied to a device
                    continue
                out.append({
                    "src_ip": local, "dst_ip": remote, "protocol": service_name(c.transport, c.server[1]),
                    "dst_port": c.server[1], "bytes": sent, "bytes_in": received, "packets": packets,
                    "ts": now, "conn_id": c.id, "direction": direction, "dst_name": self.names.get(remote),
                })
        return out
