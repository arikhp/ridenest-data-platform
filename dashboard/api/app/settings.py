"""Runtime settings, all from environment variables (set by infra/modules/dashboard)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


@dataclass(frozen=True)
class Settings:
    env: str = field(default_factory=lambda: os.environ.get("RIDENEST_ENV", "local"))
    snowflake_account: str = field(default_factory=lambda: os.environ.get("SNOWFLAKE_ACCOUNT", ""))
    snowflake_user: str = field(default_factory=lambda: os.environ.get("SNOWFLAKE_USER", ""))
    snowflake_role: str = field(default_factory=lambda: os.environ.get("SNOWFLAKE_ROLE", ""))
    snowflake_warehouse: str = field(default_factory=lambda: os.environ.get("SNOWFLAKE_WAREHOUSE", ""))
    snowflake_database: str = field(default_factory=lambda: os.environ.get("SNOWFLAKE_DATABASE", ""))
    snowflake_schema: str = field(default_factory=lambda: os.environ.get("SNOWFLAKE_SCHEMA", "GOLD"))
    # PEM (PKCS#8) of the env's BI user, injected from Key Vault as a Container Apps secret.
    snowflake_private_key: str = field(default_factory=lambda: os.environ.get("SNOWFLAKE_PRIVATE_KEY", ""), repr=False)
    # Batch data changes once a night, live data every 10 minutes: cache accordingly.
    cache_ttl_s: int = field(default_factory=lambda: int(os.environ.get("CACHE_TTL_S", "300")))
    live_cache_ttl_s: int = field(default_factory=lambda: int(os.environ.get("LIVE_CACHE_TTL_S", "300")))
    # Public repo whose `daily` workflow runs are shown as the nightly run history (no token needed).
    github_repo: str = field(default_factory=lambda: os.environ.get("GITHUB_REPO", "arikhp/ridenest-data-platform"))
    static_dir: Path = field(
        default_factory=lambda: Path(os.environ.get("STATIC_DIR", Path(__file__).resolve().parents[2] / "web" / "dist"))
    )


settings = Settings()
