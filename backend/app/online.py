"""Accounts kept in one online database (Supabase Auth), so the same account works on every computer.

Only the username, email and password are sent, over HTTPS. Supabase stores a salted hash of the password; nothing
about the password is kept here. Network data never goes there.
"""
from __future__ import annotations

import json
import ssl
import urllib.error
import urllib.request
from typing import Any

import certifi

OFFLINE = "Can't reach the account service. Check your internet connection and try again."
MESSAGES = {  # Supabase error code -> (our status, message)
    "invalid_credentials": (401, "Incorrect email or password"),
    "email_not_confirmed": (403, "Confirm your email address first, using the link in the email you received."),
    "user_already_exists": (409, "An account with this email already exists"),
    "email_exists": (409, "An account with this email already exists"),
    "email_address_invalid": (422, "That email address was not accepted. Use a real one."),
    "weak_password": (422, "Choose a stronger password."),
    "signup_disabled": (403, "Sign-up is disabled"),
    "user_banned": (403, "This account has been blocked."),
    "over_request_rate_limit": (429, "Too many attempts. Try again in a few minutes."),
    "over_email_send_rate_limit": (429, "Too many sign-ups right now. Try again in an hour."),
}


class AccountError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status, self.message = status, message


class OnlineAccounts:
    """Blocking calls; run them in a thread."""

    def __init__(self, url: str, key: str):
        self.url, self.key = url.rstrip("/") + "/auth/v1", key
        # Windows only loads root certificates on demand, so bring a full set as well
        self.tls = ssl.create_default_context()
        self.tls.load_verify_locations(certifi.where())

    def _post(self, path: str, body: dict[str, Any]) -> dict[str, Any]:
        req = urllib.request.Request(self.url + path, json.dumps(body).encode(), {
            "apikey": self.key, "Content-Type": "application/json", "User-Agent": "NIDS",
            "X-Supabase-Api-Version": "2024-01-01"})  # this version reports errors by code
        try:
            with urllib.request.urlopen(req, timeout=7, context=self.tls if req.type == "https" else None) as res:
                return json.load(res)
        except urllib.error.HTTPError as exc:
            try:
                code = json.load(exc).get("code")
            except (ValueError, AttributeError):
                code = None
            raise AccountError(*MESSAGES.get(code, (429, MESSAGES["over_request_rate_limit"][1]) if exc.code == 429
                                             else (502, "The account service could not complete this. Try again later."))) from None
        except (OSError, ValueError):
            raise AccountError(503, OFFLINE) from None

    def register(self, name: str, email: str, password: str) -> str:
        """Creates the account and returns its username."""
        res = self._post("/signup", {"email": email, "password": password, "data": {"username": name}})
        if not res.get("access_token"):  # the project asks for email confirmation
            raise AccountError(403, "Account requested. Open the link in the email you receive, then sign in.")
        return name

    def login(self, email: str, password: str) -> str:
        user = self._post("/token?grant_type=password", {"email": email, "password": password}).get("user") or {}
        name = (user.get("user_metadata") or {}).get("username")
        return str(name or email.split("@")[0])[:80]
