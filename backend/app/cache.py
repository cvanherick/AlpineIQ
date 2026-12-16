"""Small process-local TTL cache for provider responses."""

from __future__ import annotations

import copy
import os
import threading
import time
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class CacheEntry:
    payload: Any
    retrieved_at: str
    stored_monotonic: float
    ttl_seconds: int

    @property
    def age_seconds(self) -> int:
        return max(0, int(time.monotonic() - self.stored_monotonic))

    @property
    def fresh(self) -> bool:
        return self.age_seconds < self.ttl_seconds


class TTLCache:
    def __init__(self, ttl_seconds: int = 900):
        self.ttl_seconds = max(1, ttl_seconds)
        self._values: dict[str, CacheEntry] = {}
        self._lock = threading.Lock()

    def get(self, key: str) -> CacheEntry | None:
        with self._lock:
            entry = self._values.get(key)
            if entry is None:
                return None
            return CacheEntry(
                payload=copy.deepcopy(entry.payload),
                retrieved_at=entry.retrieved_at,
                stored_monotonic=entry.stored_monotonic,
                ttl_seconds=entry.ttl_seconds,
            )

    def put(self, key: str, payload: Any, retrieved_at: str) -> None:
        entry = CacheEntry(
            payload=copy.deepcopy(payload),
            retrieved_at=retrieved_at,
            stored_monotonic=time.monotonic(),
            ttl_seconds=self.ttl_seconds,
        )
        with self._lock:
            self._values[key] = entry


def configured_cache() -> TTLCache:
    try:
        ttl = int(os.environ.get("ALPINEIQ_CACHE_TTL_SECONDS", "900"))
    except ValueError:
        ttl = 900
    return TTLCache(ttl)
