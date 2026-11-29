"""Snowflake access with the env's read-only BI user (key-pair auth, same pattern as functions/ops/check_bronze_load.py).
One connection is reused and re-opened if it drops; queries are always parameterised."""

from __future__ import annotations

import threading
from collections.abc import Sequence
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Protocol

from .settings import Settings


class QueryRunner(Protocol):
    def query(self, sql: str, params: dict[str, Any] | None = None) -> list[dict[str, Any]]: ...


def _jsonable(v: Any) -> Any:
    if isinstance(v, Decimal):
        return float(v)
    if isinstance(v, datetime):
        return v.isoformat()
    if isinstance(v, date):
        return v.isoformat()
    return v


def rows_to_dicts(columns: Sequence[str], rows: Sequence[Sequence[Any]]) -> list[dict[str, Any]]:
    cols = [c.lower() for c in columns]
    return [{c: _jsonable(v) for c, v in zip(cols, r, strict=True)} for r in rows]


# 390111/390114: session / token expired; plus network-level OperationalErrors. SQL errors are never retried.
_RECONNECT_ERRNOS = {390111, 390114}


def _is_reconnectable(exc: Exception) -> bool:
    import snowflake.connector.errors as sf_err

    return isinstance(exc, sf_err.OperationalError) or getattr(exc, "errno", None) in _RECONNECT_ERRNOS


class Snowflake:
    def __init__(self, s: Settings):
        self._s = s
        self._conn = None
        self._lock = threading.Lock()

    def _connect(self):
        import snowflake.connector
        from cryptography.hazmat.primitives import serialization

        key = serialization.load_pem_private_key(self._s.snowflake_private_key.encode(), None)
        return snowflake.connector.connect(
            account=self._s.snowflake_account,
            user=self._s.snowflake_user,
            private_key=key,
            role=self._s.snowflake_role or None,
            warehouse=self._s.snowflake_warehouse,
            database=self._s.snowflake_database,
            schema=self._s.snowflake_schema,
            client_session_keep_alive=False,
            application="ridenest-dashboard",
            session_parameters={"QUERY_TAG": f"ridenest-dashboard-{self._s.env}", "TIMEZONE": "UTC"},
            login_timeout=30,
            network_timeout=60,
        )

    def query(self, sql: str, params: dict[str, Any] | None = None) -> list[dict[str, Any]]:
        with self._lock:
            for attempt in (1, 2):
                if self._conn is None or self._conn.is_closed():
                    self._conn = self._connect()
                try:
                    cur = self._conn.cursor()
                    try:
                        cur.execute(sql, params or {})
                        return rows_to_dicts([d[0] for d in cur.description], cur.fetchall())
                    finally:
                        cur.close()
                except Exception as exc:
                    if attempt == 2 or not _is_reconnectable(exc):
                        raise
                    self._conn = None
        raise RuntimeError("unreachable")
