"""Open-Meteo Forecast API adapter.

The adapter requests each named model explicitly. It does not use Open-Meteo's
``best_match`` composition, so a missing model response is surfaced as an
unavailable model instead of being silently replaced.
"""

from __future__ import annotations

import json
from typing import Any, Sequence
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

API_URL = "https://api.open-meteo.com/v1/forecast"
SOURCE_URL = "https://open-meteo.com/en/docs"
SOURCE_LICENSE = "CC BY 4.0; attribution required; free API use is non-commercial"
TIMEZONE = "America/Los_Angeles"
FORECAST_DAYS = 15

MODEL_LABELS = {
    "gfs_global": "NOAA GFS Global",
    "ecmwf_ifs025": "ECMWF IFS 0.25°",
    "ncep_nbm_conus": "NOAA NBM 2.5 km",
    "ncep_rrfs_conus": "NOAA RRFS 3 km",
}
MODEL_FORECAST_DAYS = {
    "gfs_global": 15,
    "ecmwf_ifs025": 15,
    "ncep_nbm_conus": 11,
    "ncep_rrfs_conus": 3,
}

HOURLY_VARIABLES = [
    "temperature_2m",
    "apparent_temperature",
    "precipitation",
    "snowfall",
    "wind_speed_10m",
    "wind_direction_10m",
    "wind_gusts_10m",
    "relative_humidity_2m",
    "cloud_cover",
    "freezing_level_height",
    "precipitation_probability",
]

DAILY_VARIABLES = [
    "snowfall_sum",
    "precipitation_sum",
    "temperature_2m_min",
    "temperature_2m_max",
    "wind_speed_10m_max",
    "precipitation_probability_max",
]


class ProviderError(RuntimeError):
    """An upstream API failure with a safe, concise description."""


def build_request_url(
    locations: Sequence[dict[str, Any]], model_id: str, *, timezone: str = TIMEZONE
) -> str:
    if model_id not in MODEL_LABELS:
        raise ValueError(f"Unsupported Open-Meteo model: {model_id}")
    forecast_days = MODEL_FORECAST_DAYS.get(model_id, FORECAST_DAYS)
    params = {
        "latitude": ",".join(str(point["latitude"]) for point in locations),
        "longitude": ",".join(str(point["longitude"]) for point in locations),
        "elevation": ",".join(str(point["elevation_m"]) for point in locations),
        "hourly": ",".join(HOURLY_VARIABLES),
        "daily": ",".join(DAILY_VARIABLES),
        "models": model_id,
        "forecast_days": str(forecast_days),
        "timezone": timezone,
        "temperature_unit": "celsius",
        "wind_speed_unit": "ms",
        "precipitation_unit": "mm",
        "timeformat": "iso8601",
    }
    return f"{API_URL}?{urlencode(params)}"


def fetch_model(
    locations: Sequence[dict[str, Any]], model_id: str, timeout: float = 25.0,
    *, timezone: str = TIMEZONE,
) -> Any:
    """Fetch one explicitly selected model for the provided ordered points."""

    url = build_request_url(locations, model_id, timezone=timezone)
    request = Request(
        url,
        headers={"User-Agent": "AlpineIQ/0.1 (open-source mountain forecast research)"},
    )
    try:
        with urlopen(request, timeout=timeout) as response:
            raw = response.read()
    except HTTPError as exc:
        detail = ""
        try:
            parsed = json.loads(exc.read().decode("utf-8"))
            detail = str(parsed.get("reason") or parsed.get("error") or "")
        except (UnicodeDecodeError, json.JSONDecodeError):
            detail = ""
        suffix = f": {detail}" if detail else ""
        raise ProviderError(f"Open-Meteo returned HTTP {exc.code}{suffix}") from exc
    except (TimeoutError, URLError, OSError) as exc:
        raise ProviderError(f"Open-Meteo request failed: {exc}") from exc

    try:
        payload = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ProviderError("Open-Meteo returned invalid JSON") from exc
    if isinstance(payload, dict) and payload.get("error"):
        detail = payload.get("reason") or payload.get("message") or "unspecified provider error"
        raise ProviderError(f"Open-Meteo error: {detail}")
    return payload
