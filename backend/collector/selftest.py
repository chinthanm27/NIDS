"""Create real, harmless, unusual traffic from this PC to check that live detection works.

    python -m collector.selftest ports     # connection attempts to 80 different ports
    python -m collector.selftest ssh       # 60 SSH connection attempts

Every attempt goes to 192.0.2.1, an address reserved for documentation (RFC 5737) that belongs to
nobody, so no real host is contacted. The resulting alert is genuine: it is measured from real packets.
"""
import socket
import sys
import time

TARGET = "192.0.2.1"


def main() -> None:
    kind = sys.argv[1] if len(sys.argv) > 1 else "ports"
    if kind not in ("ports", "ssh"):
        sys.exit(__doc__)
    socks = []
    for port in range(1000, 1080) if kind == "ports" else [22] * 60:
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.setblocking(False)
        s.connect_ex((TARGET, port))
        socks.append(s)
        time.sleep(0.05)
    time.sleep(1)
    for s in socks:
        s.close()
    print(f"Sent {len(socks)} connection attempts to {TARGET} (reserved, nobody's address). Watch the dashboard.")


if __name__ == "__main__":
    main()
