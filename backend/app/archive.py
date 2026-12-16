"""Append-only local SQLite archive for operational forecast snapshots."""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DEFAULT_DB_PATH = Path("data/alpineiq.sqlite3")


class ForecastArchive:
    """Stores a raw point/model response once, without update paths."""

    def __init__(self, db_path: str | Path | None = None):
        self.db_path = Path(db_path or os.environ.get("ALPINEIQ_DB_PATH", DEFAULT_DB_PATH))
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._initialize()

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.db_path, timeout=15)
        connection.row_factory = sqlite3.Row
        return connection

    def _initialize(self) -> None:
        with self._connect() as connection:
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS forecast_snapshots (
                    snapshot_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    resort_slug TEXT NOT NULL,
                    location_id TEXT NOT NULL,
                    model_id TEXT NOT NULL,
                    retrieved_at TEXT NOT NULL,
                    model_initialized_at TEXT,
                    valid_start TEXT,
                    valid_end TEXT,
                    latitude REAL NOT NULL,
                    longitude REAL NOT NULL,
                    elevation_m REAL NOT NULL,
                    source_url TEXT NOT NULL,
                    raw_sha256 TEXT NOT NULL,
                    raw_json TEXT NOT NULL,
                    UNIQUE(resort_slug, location_id, model_id, raw_sha256)
                )
                """
            )
            connection.execute(
                """
                CREATE INDEX IF NOT EXISTS forecast_snapshots_lookup
                ON forecast_snapshots(resort_slug, retrieved_at DESC)
                """
            )

    def append(
        self,
        *,
        resort_slug: str,
        location: dict[str, Any],
        model_id: str,
        payload: dict[str, Any],
        source_url: str,
        retrieved_at: str | None = None,
    ) -> bool:
        """Insert an immutable snapshot; return false when this exact body exists."""

        serialized = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
        digest = hashlib.sha256(serialized.encode("utf-8")).hexdigest()
        stamp = retrieved_at or datetime.now(timezone.utc).isoformat()
        hourly = payload.get("hourly") or {}
        times = hourly.get("time") if isinstance(hourly, dict) else []
        valid_start = times[0] if isinstance(times, list) and times else None
        valid_end = times[-1] if isinstance(times, list) and times else None
        with self._connect() as connection:
            cursor = connection.execute(
                """
                INSERT OR IGNORE INTO forecast_snapshots (
                    resort_slug, location_id, model_id, retrieved_at,
                    model_initialized_at, valid_start, valid_end,
                    latitude, longitude, elevation_m, source_url, raw_sha256, raw_json
                ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    resort_slug,
                    location["id"],
                    model_id,
                    stamp,
                    valid_start,
                    valid_end,
                    location["latitude"],
                    location["longitude"],
                    location["elevation_m"],
                    source_url,
                    digest,
                    serialized,
                ),
            )
            return cursor.rowcount == 1

    def list_recent(self, resort_slug: str, limit: int = 100) -> list[dict[str, Any]]:
        safe_limit = max(1, min(int(limit), 500))
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT snapshot_id, resort_slug, location_id, model_id, retrieved_at,
                       model_initialized_at, valid_start, valid_end, latitude,
                       longitude, elevation_m, source_url, raw_sha256
                FROM forecast_snapshots
                WHERE resort_slug = ?
                ORDER BY retrieved_at DESC, snapshot_id DESC
                LIMIT ?
                """,
                (resort_slug, safe_limit),
            ).fetchall()
        return [dict(row) for row in rows]

    def count(self, resort_slug: str | None = None) -> int:
        with self._connect() as connection:
            if resort_slug:
                row = connection.execute(
                    "SELECT COUNT(*) AS count FROM forecast_snapshots WHERE resort_slug = ?",
                    (resort_slug,),
                ).fetchone()
            else:
                row = connection.execute("SELECT COUNT(*) AS count FROM forecast_snapshots").fetchone()
        return int(row["count"])
