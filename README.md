# AlpineIQ

AlpineIQ is an open mountain-weather forecasting and ski-intelligence project. Its first vertical slice serves live, explicitly selected numerical forecast models at separate Palisades Tahoe locations and keeps an immutable local record of retrieved forecast responses.

## Snowfall map & terrain atlas

The home page opens directly on a total snowfall and weather overlay map for Palisades Tahoe (Olympic Valley and Alpine Meadows together), Sierra-at-Tahoe, and Mammoth Mountain in 2D and 3D. Compare explicit numerical forecast models (`ncep_rrfs_conus`, `ncep_nbm_conus`, `gfs_global`, `ecmwf_ifs025`) across accumulation horizons (`24h`, `48h`, `72h`, `5d`, `7d`, `10d`, `14d`) and low/mid/peak elevation bands. Layer snow depth (NOAA NOHRSC), 0°C freezing level vs terrain, liquid precipitation, air temperature, wind speed and direction, cloud cover, live NOAA MRMS radar, NASA VIIRS satellite imagery, and mapped cliffs/bare rock, with ski runs hidden by default. See [terrain and snow sources](docs/TERRAIN.md) for model resolution and limitations. The multi-location Model Lab and SQLite archive interface is available from the Model Lab link (`weather.html`).

## Current state

- Palisades Tahoe is the only forecast-enabled resort.
- The API requests NOAA GFS Global and ECMWF IFS 0.25° independently through Open-Meteo.
- Base, Palisades Tahoe SNOTEL, and Granite Chief forecast points carry separate coordinates and elevations; the SNOTEL point is a proxy and the point estimates are not validated at trail scale.
- The UI compares daily snowfall and weather variables, shows source/retrieval/cache state, and supports metric and imperial display.
- Forecast responses are archived prospectively in local SQLite. The archive starts accumulating when AlpineIQ is run; it is not a historical forecast dataset.
- No custom model has been trained, and no forecast accuracy or backtest claim is available.
- The 12-resort registry includes dated official season-status links and published elevation facts. Palisades is the only forecast-enabled resort; other forecast points remain unavailable until their coordinates and elevation provenance are verified.

## Run locally

Python 3.9 or newer and Node.js are used. Install the backend dependencies and start the local app from the repository root:

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/requirements.txt
uvicorn backend.app.main:app --reload
```

Open http://127.0.0.1:8000. Forecast calls require an internet connection but no user-provided API key. The first request may be slower while the provider response is fetched. A process-local 15-minute cache limits repeated calls; its age is shown in the interface. Raw forecast snapshots are written to `data/alpineiq.sqlite3`, which is ignored by Git. Set `ALPINEIQ_DB_PATH` to move the local database and `ALPINEIQ_CACHE_TTL_SECONDS` to change the cache TTL.

## GitHub Pages

The static frontend is available at [https://cvanherick.github.io/AlpineIQ/](https://cvanherick.github.io/AlpineIQ/) after a push to `main`. The GitHub Actions workflow regenerates the resort registry. Branch-based Pages serves the static frontend through the root redirect and uses the checked-in registry. After updating the Python registry, run `python3 scripts/export_static_registry.py` and commit the refreshed JSON. The Weather page requests named models directly from Open-Meteo. Static hosting has no server-side archive; run the FastAPI app locally for SQLite forecast history.

## API

- `GET /health` — service process status.
- `GET /api/resorts` — supported and planned resort registry, season status, and published elevation facts.
- `GET /api/resorts/palisades-tahoe/forecast?models=gfs_global,ecmwf_ifs025` — live model forecasts by elevation/location.
- `GET /api/archive/palisades-tahoe` — local operational forecast snapshot metadata.

The forecast API keeps all stored values in SI units and preserves source-valid timestamps. It reports AlpineIQ retrieval-relative hours, not upstream model lead time, because the live source does not expose exact initialization timestamps. Model failures, missing variables, and unavailable resorts remain explicit.

## Data, attribution, and licensing

Live forecasts come from [Open-Meteo](https://open-meteo.com/en/docs). Its free API is limited to non-commercial use, has request quotas, and has no uptime guarantee. AlpineIQ attributes Open-Meteo under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and discloses its snowfall-unit normalization. A commercial deployment requires a suitable provider plan. Review the current [Open-Meteo terms](https://open-meteo.com/en/terms) and [pricing](https://open-meteo.com/en/pricing) before publication or commercial operation.

Potential observation sources include the [NRCS AWDB API](https://wcc.sc.egov.usda.gov/awdbRestApi/swagger-ui.html), the [Palisades Tahoe SNOTEL station](https://wcc.sc.egov.usda.gov/nwcc/site?sitenum=784), [NWS API](https://www.weather.gov/documentation/services-web-api), and [NOAA NCEI Global Hourly](https://www.ncei.noaa.gov/products/land-based-station/integrated-surface-database). They are not yet wired into an AlpineIQ verification pipeline.

AlpineIQ source code is licensed under the [MIT License](LICENSE). The license applies to this project's code; third-party weather data and sources retain their own terms. Do not add credentials or raw weather archives to Git.

## Architecture and methodology

See [the architecture](docs/ARCHITECTURE.md), [data-source review](docs/DATA_SOURCES.md), [dependency review](docs/DEPENDENCIES.md), [API contract](docs/API_CONTRACT.md), and [development plan](docs/PLAN.md). The initial application is a small FastAPI service, a process-local TTL cache, an append-only SQLite archive, and a static HTML/CSS/JavaScript frontend.

Resort status, elevation, and coordinate provenance are summarized in the [Tahoe resort registry review](docs/RESORT_REGISTRY.md).

The provider performs elevation-aware statistical downscaling. AlpineIQ does not present this as trained terrain-aware modeling or validated fine-resolution accuracy. Weather forecasts are not safety assessments; consult resort operations and official avalanche forecasting authorities for current safety information.

## Verify the local code

```sh
python -m pip install -r backend/requirements-dev.txt
python -m unittest discover -s tests -v
node --check frontend/app.js
```

These checks use a mocked Open-Meteo response for endpoint/archive/cache integration and do not claim live-provider availability.

## Roadmap and research record

- [Task tracker](docs/TASKS.md)
- [Status](docs/STATUS.md)
- [Experiment log](docs/EXPERIMENT_LOG.md)
- [Decision log](docs/DECISIONS.md)

The next research phase is to ingest observations and build a reproducible, chronology- and storm-aware benchmark before training or reporting a custom forecasting model.
