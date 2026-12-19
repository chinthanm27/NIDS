"""Tests must not depend on (or touch) this installation's own settings."""
import os

from app.config import Settings

for key in [k for k in os.environ if k.startswith("NS_")]:
    del os.environ[key]
Settings.model_config["env_file"] = None
