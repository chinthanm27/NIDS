"""python -m app.first_run: create backend/.env with keys that are unique to this installation. Never overwrites."""
import secrets
from pathlib import Path

ENV = Path(__file__).resolve().parent.parent / ".env"


def create(path: Path = ENV) -> bool:
    if path.exists():
        return False
    path.write_text("\n".join([
        "# Created on this computer during setup. Keep this file private: it holds the keys for this installation.",
        "NS_DATA_MODE=live",
        "NS_DATABASE_URL=sqlite+aiosqlite:///./netsentinel-live.db",
        "NS_REQUIRE_AUTH=true",
        "NS_ALLOW_SIGNUP=true",
        f"NS_AUTH_SECRET={secrets.token_hex(32)}",
        f"NS_INGEST_KEY={secrets.token_hex(32)}",
        "NS_LEARN_SECONDS=30", ""]), encoding="utf-8")
    return True


if __name__ == "__main__":
    print("Created private keys for this installation." if create() else "Kept the existing settings.")
