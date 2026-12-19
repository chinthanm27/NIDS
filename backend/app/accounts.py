"""Local accounts: salted scrypt password hashes, signed expiring tokens, sign-in throttling."""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import time
from collections import defaultdict, deque

TOKEN_HOURS = 12
MAX_FAILURES, FAILURE_WINDOW_S = 8, 300


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"{salt.hex()}${digest.hex()}"


def check_password(password: str, stored: str) -> bool:
    if "$" not in stored:  # an online account: its password is not known here
        return False
    salt, digest = stored.split("$")
    got = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1)
    return hmac.compare_digest(got.hex(), digest)


DUMMY_HASH = hash_password("unknown-account")  # unknown emails take as long as wrong passwords


class Tokens:
    def __init__(self, secret: str):
        self.secret = secret.encode()

    def _mac(self, payload: str) -> str:
        return hmac.new(self.secret, payload.encode(), hashlib.sha256).hexdigest()

    def issue(self, email: str) -> str:
        payload = f"{email}|{time.time() + TOKEN_HOURS * 3600}"
        return base64.urlsafe_b64encode(f"{payload}|{self._mac(payload)}".encode()).decode()

    def verify(self, token: str) -> str | None:
        try:
            payload, mac = base64.urlsafe_b64decode(token.encode()).decode().rsplit("|", 1)
            email, exp = payload.rsplit("|", 1)
            return email if hmac.compare_digest(self._mac(payload), mac) and float(exp) > time.time() else None
        except (ValueError, UnicodeError, TypeError):
            return None


class Throttle:
    """Blocks further sign-in attempts for an account after repeated failures."""

    def __init__(self) -> None:
        self.failures: dict[str, deque[float]] = defaultdict(deque)

    def blocked(self, email: str) -> bool:
        q = self.failures.get(email)
        while q and q[0] < time.time() - FAILURE_WINDOW_S:
            q.popleft()
        if q is not None and not q:
            del self.failures[email]
        return bool(q) and len(q) >= MAX_FAILURES

    def fail(self, email: str) -> None:
        if len(self.failures) > 10_000:
            self.failures.clear()
        self.failures[email].append(time.time())

    def clear(self, email: str) -> None:
        self.failures.pop(email, None)
