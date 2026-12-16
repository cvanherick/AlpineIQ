# Initial API contract

## GET /api/resorts

Returns `{ "resorts": [...], "registry_reviewed_at": "YYYY-MM-DD" }`. Each record includes `slug`, `name`, `forecast_available`, dated season-level `status`, `status_source_url`, `daily_conditions_url`, `coordinates`, and forecast `elevation_points`. `published_elevations` reports resort-published base and upper elevations separately from forecast points. The wrapper date is a review date; each status is checked against its official source, while coordinate provenance and completeness vary by resort.

All 12 Tahoe registry entries have a dated 2026/27 season-status check. Status does not mean every lift is open. Forecasts are currently enabled only for Palisades Tahoe. The other resorts have explicit unavailable reasons until representative coordinates and elevations are verified.

For Palisades Tahoe, `published_resort_peak_m` is the 9,050 ft overall peak figure published by the resort. The separate Granite Chief forecast point is 9,006 ft and appears in `elevation_points`; the two values describe different figures/points. Detailed values and source links are in [RESORT_REGISTRY.md](RESORT_REGISTRY.md).

## GET /api/resorts/{slug}/forecast?models=gfs_global,ecmwf_ifs025

Returns the resort, a provider source object (`name`, `url`, `license`, `license_url`, `attribution`, `modifications`), `retrieved_at`, `requested_at`, `timezone`, per-model `cache` metadata, archive status, and `locations`. Supported explicit model identifiers are `gfs_global` (15 days), `ecmwf_ifs025` (15 days), `ncep_nbm_conus` (10 days), and `ncep_rrfs_conus` (3 days).

Each location has `id`, `name`, `elevation_m`, `latitude`, `longitude`, `metadata_note`, coordinate/elevation source URLs, and `models`.

Each model has `id`, `label`, `available`, `error`, `hourly`, and `daily`. Model failure is local to the model entry where possible; it must not trigger a silent substitute.

Hourly records use SI-normalized values: `time`, `lead_hours_from_retrieval`, `temperature_c`, `apparent_temperature_c`, `precipitation_mm`, `snowfall_mm`, `wind_speed_m_s`, `wind_direction_deg`, `wind_gusts_m_s`, `humidity_pct`, `cloud_cover_pct`, `freezing_level_m`, and `precipitation_probability_pct`. Missing source variables remain null. Retrieval-relative hours are not the upstream model's forecast lead.

Daily records use `date`, `snowfall_mm`, `precipitation_mm`, `temp_min_c`, `temp_max_c`, `wind_max_m_s`, and `precipitation_probability_pct`.

## GET /api/archive/{slug}

Returns archived snapshot metadata and retrieval times. Raw snapshots remain immutable and are distinct from later runs. Exact duplicate payloads are deduplicated. No model initialization timestamp is implied unless the source explicitly returns one.

The forecast response includes `model_initialized_at: null` and a note because this live API does not expose exact upstream initialization times. Hourly `lead_hours_from_retrieval` is relative to AlpineIQ retrieval, not the source model run. `archive_status` distinguishes complete, incomplete, and no-data capture states.

## Health

GET /health returns basic service state. It must not imply that any forecast provider is available.

## GitHub Pages static mode

The GitHub Pages build exports the backend resort registry to `frontend/data/resorts.json`. On `*.github.io`, the browser fetches that file and calls Open-Meteo directly with explicit model identifiers. It applies the same SI normalization and attribution, with a 15-minute in-memory cache and stale fallback. Static mode cannot write the SQLite archive; the page labels that limitation. The local FastAPI mode remains the server-side archive path.
