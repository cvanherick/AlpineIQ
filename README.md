# AlpineIQ

AlpineIQ is an open mountain-weather forecasting and ski-intelligence project. Its first vertical slice serves live, explicitly selected numerical forecast models at separate Palisades Tahoe locations and keeps an immutable local record of retrieved forecast responses.

## Snowfall map & terrain atlas

The 2D and 3D map shows the daily or hourly snowfall chart beside the terrain. The chart uses named base, mid-mountain, and upper-mountain locations at Palisades Tahoe, Sierra-at-Tahoe, Mammoth Mountain, Mt. Bachelor, and five Utah resorts on one Wasatch map. Alpine Meadows is part of the Palisades terrain. Switch between new snowfall, current NOAA snow depth, and GFS depth forecasts through day 14. [Terrain and snow data](docs/TERRAIN.md)

## Current state

- The FastAPI service supports separate named GFS, ECMWF, NBM, and RRFS forecasts through Open-Meteo for nine resort entries.
- Point forecasts carry their requested coordinates and elevations. The Palisades mid-mountain point uses a SNOTEL location as a proxy.
- The local API appends raw forecast responses to SQLite as requests are served.
- No custom model has been trained, and no forecast accuracy or backtest claim is available.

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

GitHub Pages publishes the atlas from `main`. Regenerate the checked-in data with `python3 scripts/export_static_registry.py` after changing the Python registry. The atlas requests named models directly from Open-Meteo. Run the FastAPI app locally for the SQLite archive. [Live AlpineIQ](https://cvanherick.github.io/AlpineIQ/)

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
npm run test:frontend
```

These checks use a mocked Open-Meteo response for endpoint/archive/cache integration and do not claim live-provider availability.

## Roadmap and research record

- [Task tracker](docs/TASKS.md)
- [Status](docs/STATUS.md)
- [Experiment log](docs/EXPERIMENT_LOG.md)
- [Decision log](docs/DECISIONS.md)

The next research phase is to ingest observations and build a reproducible, chronology- and storm-aware benchmark before training or reporting a custom forecasting model.
