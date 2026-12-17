"""FastAPI application for the AlpineIQ first forecast vertical slice."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.staticfiles import StaticFiles

from .archive import ForecastArchive
from .cache import configured_cache
from .forecast import normalize_model_payload, raw_payload_for_location
from .providers.open_meteo import (
    MODEL_LABELS,
    SOURCE_LICENSE,
    SOURCE_URL,
    TIMEZONE,
    ProviderError,
    fetch_model,
)
from .registry import REGISTRY_REVIEWED_AT, get_forecast_locations, get_resort, list_resorts

app = FastAPI(
    title="AlpineIQ API",
    description="Mountain forecast data with explicit model provenance.",
    version="0.1.0",
)
forecast_cache = configured_cache()


def _archive() -> ForecastArchive:
    return ForecastArchive()


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/resorts")
def resorts() -> dict[str, Any]:
    return {"resorts": list_resorts(), "registry_reviewed_at": REGISTRY_REVIEWED_AT}


@app.get("/api/resorts/{slug}/forecast")
def resort_forecast(
    slug: str,
    models: str = Query(default="gfs_global,ecmwf_ifs025"),
) -> dict[str, Any]:
    resort = get_resort(slug)
    if resort is None:
        raise HTTPException(status_code=404, detail="Resort not found")
    if not resort["forecast_available"]:
        raise HTTPException(
            status_code=409,
            detail=resort.get("unavailable_reason", "Forecast coverage is not available"),
        )
    requested_models = [model.strip() for model in models.split(",") if model.strip()]
    if not requested_models:
        raise HTTPException(status_code=422, detail="At least one model is required")
    unknown = [model for model in requested_models if model not in MODEL_LABELS]
    if unknown:
        raise HTTPException(
            status_code=422,
            detail={"message": "Unsupported model identifier", "models": unknown},
        )
    requested_models = list(dict.fromkeys(requested_models))
    locations = get_forecast_locations(slug)
    resort_timezone = resort.get("timezone", TIMEZONE)
    by_model: dict[str, list[dict[str, Any]]] = {}
    raw_by_model: dict[str, Any] = {}
    failures: dict[str, str] = {}
    cache_info: dict[str, dict[str, Any]] = {}
    cache_keys = {
        model_id: f"{slug}:{resort_timezone}:{model_id}:" + ";".join(
            f"{point['latitude']},{point['longitude']},{point['elevation_m']}" for point in locations
        )
        for model_id in requested_models
    }
    cache_entries = {model_id: forecast_cache.get(key) for model_id, key in cache_keys.items()}
    network_models = []
    retrieved_at_by_model: dict[str, str] = {}
    for model_id in requested_models:
        entry = cache_entries[model_id]
        if entry and entry.fresh:
            try:
                by_model[model_id] = normalize_model_payload(
                    entry.payload, locations, model_id, issued_at=entry.retrieved_at
                )
                raw_by_model[model_id] = entry.payload
                retrieved_at_by_model[model_id] = entry.retrieved_at
                cache_info[model_id] = {
                    "status": "hit",
                    "data_retrieved_at": entry.retrieved_at,
                    "age_seconds": entry.age_seconds,
                }
                continue
            except (ValueError, TypeError):
                # Ignore corrupted cache entries and ask the provider again.
                pass
        network_models.append(model_id)

    # Each selected model remains an independent request and failure boundary.
    with ThreadPoolExecutor(max_workers=min(max(len(network_models), 1), 4)) as executor:
        futures = {
            executor.submit(fetch_model, locations, model_id, timezone=resort_timezone): model_id
            for model_id in network_models
        }
        for future in as_completed(futures):
            model_id = futures[future]
            try:
                raw = future.result()
                retrieved_at = datetime.now(timezone.utc).isoformat()
                by_model[model_id] = normalize_model_payload(
                    raw, locations, model_id, issued_at=retrieved_at
                )
                raw_by_model[model_id] = raw
                retrieved_at_by_model[model_id] = retrieved_at
                forecast_cache.put(cache_keys[model_id], raw, retrieved_at)
                cache_info[model_id] = {
                    "status": "refreshed",
                    "data_retrieved_at": retrieved_at,
                    "age_seconds": 0,
                }
            except (ProviderError, ValueError, TypeError) as exc:
                failures[model_id] = str(exc)
                stale = cache_entries[model_id]
                if stale:
                    try:
                        by_model[model_id] = normalize_model_payload(
                            stale.payload, locations, model_id, issued_at=stale.retrieved_at
                        )
                        raw_by_model[model_id] = stale.payload
                        retrieved_at_by_model[model_id] = stale.retrieved_at
                        for model in by_model[model_id]:
                            model["error"] = f"Refresh failed; serving cached data. {exc}"
                        cache_info[model_id] = {
                            "status": "stale_fallback",
                            "data_retrieved_at": stale.retrieved_at,
                            "age_seconds": stale.age_seconds,
                            "refresh_error": str(exc),
                        }
                        failures.pop(model_id, None)
                    except (ValueError, TypeError):
                        cache_info[model_id] = {
                            "status": "unavailable",
                            "data_retrieved_at": None,
                            "age_seconds": None,
                        }
                else:
                    cache_info[model_id] = {
                        "status": "unavailable",
                        "data_retrieved_at": None,
                        "age_seconds": None,
                    }

    retrieved_at = datetime.now(timezone.utc).isoformat()
    archive = _archive()
    archive_errors: list[str] = []
    location_results = []
    for index, location in enumerate(locations):
        model_results = []
        for model_id in requested_models:
            if model_id in failures:
                model_results.append(
                    {
                        "id": model_id,
                        "label": MODEL_LABELS[model_id],
                        "available": False,
                        "error": failures[model_id],
                        "hourly": [],
                        "daily": [],
                    }
                )
                continue
            model_results.append(by_model[model_id][index])
            if cache_info[model_id]["status"] == "hit":
                continue
            if cache_info[model_id]["status"] == "stale_fallback":
                continue
            raw_point = raw_payload_for_location(raw_by_model[model_id], index, len(locations))
            try:
                archive.append(
                    resort_slug=slug,
                    location=location,
                    model_id=model_id,
                    payload=raw_point,
                    source_url=SOURCE_URL,
                    retrieved_at=retrieved_at_by_model[model_id],
                )
            except Exception as exc:
                # Preserve the live forecast, but make the archival failure visible.
                archive_errors.append(f"{location['id']}/{model_id}: {exc}")
        location_results.append(
            {
                "id": location["id"],
                "name": location["name"],
                "elevation_m": location["elevation_m"],
                "latitude": location["latitude"],
                "longitude": location["longitude"],
                "metadata_note": location.get("metadata_note"),
                "coordinate_source_url": location.get("coordinate_source_url"),
                "elevation_source_url": location.get("elevation_source_url"),
                "models": model_results,
            }
        )

    return {
        "resort": {
            key: value
            for key, value in resort.items()
            if key not in {"locations", "sources"}
        },
        "source": {
            "name": "Open-Meteo",
            "url": SOURCE_URL,
            "license": SOURCE_LICENSE,
            "license_url": "https://creativecommons.org/licenses/by/4.0/",
            "attribution": "Weather data by Open-Meteo, licensed under CC BY 4.0.",
            "modifications": (
                "AlpineIQ normalizes provider snowfall depth from centimetres to millimetres and "
                "selects the requested locations and elevations; forecast values remain provider output."
            ),
        },
        "retrieved_at": max(retrieved_at_by_model.values()) if retrieved_at_by_model else None,
        "requested_at": retrieved_at,
        "cache": cache_info,
        "archive_status": (
            "incomplete" if archive_errors else ("complete" if raw_by_model else "no_data")
        ),
        "archive_error": "; ".join(archive_errors) if archive_errors else None,
        "model_initialized_at": None,
        "model_initialization_note": "The Forecast API does not expose exact upstream model initialization timestamps.",
        "lead_time_note": "lead_hours_from_retrieval is elapsed time from AlpineIQ data retrieval, not upstream model lead time.",
        "timezone": resort_timezone,
        "forecast_days": 15,
        "method_note": (
            "Named model output with provider statistical elevation downscaling. "
            "Elevation and location estimates have not been validated at trail scale."
        ),
        "locations": location_results,
    }


@app.get("/api/archive/{slug}")
def resort_archive(
    slug: str,
    limit: int = Query(default=100, ge=1, le=500),
) -> dict[str, Any]:
    resort = get_resort(slug)
    if resort is None:
        raise HTTPException(status_code=404, detail="Resort not found")
    rows = _archive().list_recent(slug, limit=limit)
    return {
        "resort_slug": slug,
        "count": len(rows),
        "snapshots": rows,
        "note": "Operational snapshots captured by AlpineIQ; model initialization time is not provided by this source.",
    }


# Keep this mount last so API routes always win. Starlette's StaticFiles applies
# path-safe lookup rules; check_dir=False also lets the UI packet land before
# the first request is served.
FRONTEND_DIR = Path(__file__).resolve().parents[2] / "frontend"
app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True, check_dir=False), name="frontend")
