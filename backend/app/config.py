from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


DEFAULT_SECRET = "change-me-in-production"


class Settings(BaseSettings):
    """Runtime configuration. Every field can be set with an NS_-prefixed env var."""

    model_config = SettingsConfigDict(env_prefix="NS_", env_file=("app/accounts.env", ".env"), extra="ignore")

    database_url: str = "postgresql+asyncpg://netsentinel:netsentinel@localhost:5432/netsentinel"
    # demo: synthetic traffic generator runs and every record is flagged simulated.
    # live: no generator; data only arrives through POST /api/ingest/flows from
    #       authorised, passive sources (NetFlow/IPFIX/Zeek exports you own).
    data_mode: str = "demo"
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    tick_seconds: float = 1.0
    seed: int = 7
    warmup_ticks: int = 180
    learn_seconds: int = 30  # live: quick first baseline before detection starts; it keeps improving afterwards
    retention_hours: float = 1.0
    require_auth: bool = False
    auth_secret: str = DEFAULT_SECRET
    allow_signup: bool = True  # anyone who can open the app may create an account
    ingest_key: str = ""  # lets the collector send data without a user session
    # one online account database for every installation (Supabase project URL and its publishable key, which is
    # public by design). Empty: accounts are stored in this installation's own database. Set in app/accounts.env.
    accounts_url: str = ""
    accounts_key: str = ""
    local_monitor: bool = False  # signed-in users may run the collector on this computer (set by start-live)
    api_url: str = "http://127.0.0.1:8000"  # where that collector sends its data
    demo_user: str = "analyst@netsentinel.local"
    demo_password: str = "sentinel-demo"
    run_loop: bool = True  # tests disable the background loop and tick manually


@lru_cache
def get_settings() -> Settings:
    return Settings()
