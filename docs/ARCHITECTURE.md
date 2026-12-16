# AlpineIQ architecture

## Phase 1 data flow

```text
Browser (static HTML/CSS/JS)
    │ GET /api/resorts and /api/resorts/{slug}/forecast
    ▼
FastAPI application
    ├── resort registry (sourced metadata and supported coverage)
    ├── Open-Meteo adapter (one explicit model per request)
    ├── forecast normalizer (SI values, local valid times, missing values)
    ├── process-local TTL cache (provider responses, age exposed to clients)
    └── SQLite archive (append-only raw responses and provenance)
```

The API also serves the static frontend from the same local process. This keeps local setup small while preserving boundaries between the browser, provider integration, normalization, and persistence.

## Components

- `backend/app/registry.py` owns resort identifiers, sourced coordinates/elevations, official operations links, and forecast-enabled state. Unsupported locations are not fetched.
- `backend/app/providers/open_meteo.py` builds explicit named-model requests and turns HTTP, network, and JSON failures into provider errors.
- `backend/app/forecast.py` normalizes provider data and handles issue-relative lead-time calculations. Upstream model initialization is absent unless reported by the source.
- `backend/app/cache.py` caches provider responses in process with a configurable TTL. Cache age is part of the response so a user can see the age of reused data.
- `backend/app/archive.py` inserts raw location/model responses into SQLite, with SHA-256 deduplication. It has no overwrite/update path.
- `backend/app/main.py` exposes resort, forecast, archive, and health endpoints and mounts the browser UI.
- `frontend/` renders only values returned by the API, including explicit unavailable states.

## Forecast data semantics

- Internal temperatures are Celsius, wind is metres per second, precipitation is millimetres of liquid water, snowfall is millimetres of snow depth, and elevation/freezing level are metres.
- Open-Meteo's reported snowfall depth is converted from centimetres to millimetres by the normalizer. The UI converts it to inches or centimetres for display.
- Forecast valid timestamps retain the provider's timezone offset. The API also identifies the IANA timezone used for resort-facing dates.
- `retrieved_at` is when AlpineIQ received data. It is not an upstream model run initialization time.
- Hourly `lead_hours_from_retrieval` is elapsed time from the data's AlpineIQ retrieval timestamp. It is intentionally not named an NWP lead because the live source omits exact initialization times.
- Open-Meteo model selection is explicit per request. Each model failure is preserved independently; a successful model cannot conceal another model's failure.
- Provider terrain/elevation downscaling is not treated as AlpineIQ-trained or trail-validated forecast skill.
- The general published Palisades peak (9,050 ft) is stored separately from the Granite Chief forecast point (9,006 ft). The point coordinates are externally sourced, while the base coordinate is approximate geocoding; the UI displays notes and source links.

## Persistence and future modules

The first release uses local SQLite and a process-local cache. The archive is prospective: it starts collecting when the application begins making live requests. It does not establish retrospective forecast verification. Future ingestion jobs should write raw provider responses first, then build versioned normalized datasets/features without replacing historical forecasts. PostgreSQL, object storage, Dask, and distributed workers should wait for demonstrated storage or throughput needs.

Observation ingestion, benchmark construction, training, probabilistic calibration, resort expansion, and terrain analysis remain separate future components. The verification package should enforce chronological and storm-level splits and report sample counts before it publishes metrics.
