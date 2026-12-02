"""Tiny thread-safe TTL cache. Batch KPIs change once a night, so a few minutes of caching costs no freshness and
keeps the Snowflake warehouse asleep (Snowflake's own result cache also answers repeats without compute)."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable, Hashable
from typing import Any


class TTLCache:
    def __init__(self, clock: Callable[[], float] = time.monotonic, max_items: int = 512):
        self._clock = clock
        self._max = max_items
        self._data: dict[Hashable, tuple[float, float, Any]] = {}  # key -> (expires, stored_at, value)
        self._lock = threading.Lock()

    def get_or_set(
        self, key: Hashable, ttl_s: float, compute: Callable[[], Any], max_age_s: float | None = None
    ) -> Any:
        """`max_age_s`: also recompute a live entry older than this (a viewer pressed Refresh)."""
        now = self._clock()
        with self._lock:
            hit = self._data.get(key)
            if hit and hit[0] > now and (max_age_s is None or now - hit[1] <= max_age_s):
                return hit[2]
        value = compute()  # outside the lock: a slow query must not block other keys
        with self._lock:
            if len(self._data) >= self._max:
                for k in [k for k, (exp, _, _) in self._data.items() if exp <= now] or list(self._data)[
                    : self._max // 4
                ]:
                    self._data.pop(k, None)
            self._data[key] = (now + ttl_s, now, value)
        return value

    def forget(self, key: Hashable) -> None:
        with self._lock:
            self._data.pop(key, None)

    def clear(self) -> None:
        with self._lock:
            self._data.clear()
