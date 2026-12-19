"""Starts and stops the passive collector on this computer, so monitoring can be run from the web app."""
from __future__ import annotations

import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Callable

BACKEND = Path(__file__).resolve().parent.parent
CONTACT_S = 10  # the collector reports every second, even when the network is quiet


class Monitor:
    def __init__(self, available: bool, api_url: str, last_contact: Callable[[], float | None],
                 command: list[str] | None = None, log: Path | None = None):
        self.available = available
        self.last_contact = last_contact
        self.command = command or [sys.executable, "-m", "collector", "--api", api_url, "--exit-with-parent"]
        self.log = log or BACKEND / "logs" / "collector.log"
        self.proc: subprocess.Popen | None = None
        self.stopped_at = 0.0

    def _alive(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    def status(self) -> dict[str, Any]:
        contact = self.last_contact() or 0.0
        reporting = contact > self.stopped_at and time.time() - contact < CONTACT_S
        state = ("running" if reporting else "starting" if self._alive()
                 else "failed" if self.proc is not None else "stopped")
        return {"available": self.available, "state": state,
                "managed": self._alive(),  # False while running: someone started the collector by hand
                "error": self._last_output() if state == "failed" else None}

    def start(self) -> None:
        if self._alive() or self.status()["state"] == "running":
            return
        self.log.parent.mkdir(parents=True, exist_ok=True)
        with self.log.open("wb") as out:
            # fixed command, nothing from the request. The collector exits when its stdin closes,
            # so it can't outlive this process even if the API is killed.
            self.proc = subprocess.Popen(self.command, cwd=BACKEND, stdin=subprocess.PIPE, stdout=out,
                                         stderr=subprocess.STDOUT,
                                         creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))

    def stop(self) -> None:
        """Blocks for up to a few seconds."""
        proc, self.proc = self.proc, None
        if proc is None:
            return
        proc.stdin.close()
        try:
            proc.wait(5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        self.stopped_at = time.time()

    def _last_output(self) -> str:
        try:
            lines = self.log.read_text("utf-8", "replace").strip().splitlines()
        except OSError:
            lines = []
        return " ".join(lines[-2:])[-300:] or "The collector stopped without a message."
