"""Forecast response normalization and time handling."""

from __future__ import annotations

from datetime import datetime, timezone
from math import isfinite
from typing import Any, Sequence

from .providers.open_meteo import MODEL_LABELS


def _number(values: dict[str, Any], key: str, index: int) -> float | None:
    series = values.get(key)
    if not isinstance(series, list) or index >= len(series):
        return None
    value = series[index]
    if value is None or isinstance(value, bool):
        return None
    try:
        numeric = float(value)
        return numeric if isfinite(numeric) else None
    except (TypeError, ValueError):
        return None


def _value_at(values: dict[str, Any], key: str, index: int) -> Any:
    series = values.get(key)
    if not isinstance(series, list) or index >= len(series):
        return None
    return series[index]


def _cm_snow_to_mm(value: float | None) -> float | None:
    """Open-Meteo snowfall is centimetres of snow depth; normalize to mm."""

    return round(value * 10.0, 3) if value is not None else None


def normalize_location_forecast(
    payload: dict[str, Any],
    location: dict[str, Any],
    model_id: str,
    issued_at: str | datetime | None = None,
) -> dict[str, Any]:
    hourly_data = payload.get("hourly") or {}
    hourly_times = hourly_data.get("time") if isinstance(hourly_data, dict) else None
    if not isinstance(hourly_times, list) or not hourly_times:
        raise ValueError("Provider response has no hourly forecast timestamps")

    hourly = []
    for i, valid_time in enumerate(hourly_times):
        hourly.append(
            {
                "time": valid_time,
                "lead_hours_from_retrieval": (
                    hours_after_issue(issued_at, valid_time) if issued_at is not None else None
                ),
                "temperature_c": _number(hourly_data, "temperature_2m", i),
                "apparent_temperature_c": _number(hourly_data, "apparent_temperature", i),
                "precipitation_mm": _number(hourly_data, "precipitation", i),
                "snowfall_mm": _cm_snow_to_mm(_number(hourly_data, "snowfall", i)),
                "wind_speed_m_s": _number(hourly_data, "wind_speed_10m", i),
                "wind_direction_deg": _number(hourly_data, "wind_direction_10m", i),
                "wind_gusts_m_s": _number(hourly_data, "wind_gusts_10m", i),
                "humidity_pct": _number(hourly_data, "relative_humidity_2m", i),
                "cloud_cover_pct": _number(hourly_data, "cloud_cover", i),
                "freezing_level_m": _number(hourly_data, "freezing_level_height", i),
                "precipitation_probability_pct": _number(
                    hourly_data, "precipitation_probability", i
                ),
            }
        )

    daily_data = payload.get("daily") or {}
    daily_dates = daily_data.get("time") if isinstance(daily_data, dict) else None
    if not isinstance(daily_dates, list):
        daily_dates = []
    daily = []
    for i, valid_date in enumerate(daily_dates):
        daily.append(
            {
                "date": valid_date,
                "snowfall_mm": _cm_snow_to_mm(_number(daily_data, "snowfall_sum", i)),
                "precipitation_mm": _number(daily_data, "precipitation_sum", i),
                "temp_min_c": _number(daily_data, "temperature_2m_min", i),
                "temp_max_c": _number(daily_data, "temperature_2m_max", i),
                "wind_max_m_s": _number(daily_data, "wind_speed_10m_max", i),
                "precipitation_probability_pct": _number(
                    daily_data, "precipitation_probability_max", i
                ),
            }
        )

    return {
        "id": model_id,
        "label": MODEL_LABELS[model_id],
        "available": True,
        "error": None,
        "hourly": hourly,
        "daily": daily,
    }


def normalize_model_payload(
    payload: Any,
    locations: Sequence[dict[str, Any]],
    model_id: str,
    issued_at: str | datetime | None = None,
) -> list[dict[str, Any]]:
    """Normalize Open-Meteo's multi-coordinate response in request order."""

    if isinstance(payload, dict):
        payloads = [payload]
    elif isinstance(payload, list):
        payloads = payload
    else:
        raise ValueError("Provider response must be a JSON object or list")

    if len(payloads) != len(locations):
        raise ValueError(
            f"Provider returned {len(payloads)} locations for {len(locations)} requested points"
        )
    return [
        normalize_location_forecast(row, location, model_id, issued_at)
        for row, location in zip(payloads, locations)
    ]


def parse_iso_datetime(value: str) -> datetime:
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def hours_after_issue(issued_at: str | datetime, valid_at: str | datetime) -> float:
    """Return elapsed hours since AlpineIQ issuance, not NWP model initialization.

    Open-Meteo's live Forecast API does not return the exact initialization time
    of each upstream model run. This helper deliberately calls the reference
    time the issue time; callers must not relabel it as a model lead time.
    """

    issued = parse_iso_datetime(issued_at) if isinstance(issued_at, str) else issued_at
    valid = parse_iso_datetime(valid_at) if isinstance(valid_at, str) else valid_at
    if issued.tzinfo is None:
        issued = issued.replace(tzinfo=timezone.utc)
    if valid.tzinfo is None:
        valid = valid.replace(tzinfo=timezone.utc)
    return round((valid - issued).total_seconds() / 3600.0, 6)


def raw_payload_for_location(payload: Any, location_index: int, location_count: int) -> dict[str, Any]:
    if isinstance(payload, list):
        if len(payload) != location_count or location_index >= len(payload):
            raise ValueError("Provider multi-location payload does not match registry points")
        row = payload[location_index]
    elif isinstance(payload, dict) and location_count == 1:
        row = payload
    else:
        raise ValueError("Provider returned an unexpected single-location response")
    if not isinstance(row, dict):
        raise ValueError("Provider location response must be an object")
    return row
