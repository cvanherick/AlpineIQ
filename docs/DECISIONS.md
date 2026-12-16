# AlpineIQ decisions

## Decision log

| Date | Decision | Alternatives considered | Rationale | Owner |
|---|---|---|---|---|
| 2026-12-11 | Start with a Tahoe/Palisades vertical slice and show other resorts as unavailable until verified | Seed all resort cards as if they are operational | The specification requires verified geography and operating status; unsupported coverage should not look live | Product Lead / Lead |
| 2026-12-11 | Use Open-Meteo Forecast API with separately selected named models | Use provider best-match only; begin with direct NOAA GRIB ingestion | The provider exposes accessible coordinates/elevation, multiple public models, and a no-key forecast API; explicit model requests preserve comparability | Research / Architecture |
| 2026-12-11 | Keep provider-derived elevation adjustment distinct from AlpineIQ modeling | Describe it as validated terrain-aware downscaling | Open-Meteo documents 90 m DEM-based statistical downscaling, which is not evidence of 90 m forecast accuracy | Architecture / Lead |
| 2026-12-11 | Verify official seasonal operating status and published resort elevations across the Tahoe registry while leaving unverified forecast points unavailable | Mark every resort unknown until resort-level coordinates are complete | Status and published mountain statistics can be useful independently; neither proves representative forecast point coordinates | Research / Lead |
| 2026-12-11 | Archive retrieved forecasts locally in append-only SQLite | Depend on a third-party historical forecast API for the initial archive | This creates prospective operational history and avoids unclear historical API plan availability; it does not create a backtest dataset immediately | Architecture / Lead |
| 2026-12-11 | Do not publish model-skill metrics in the first slice | Present provider forecasts as AlpineIQ forecasts | There is no archived local history or observation-matched benchmark yet | Product / Lead |
| 2026-12-11 | Keep Open-Meteo free API use non-commercial and attribution-compliant | Deploy first and resolve terms later | The provider's published free tier is non-commercial and has usage limits; a commercial use case requires a paid license | Research / Lead |
| 2026-12-15 | License AlpineIQ source code under MIT for the requested public open-source repository | Publish without a license or choose a copyleft license | MIT is OSI-approved and fits the project's stated open-source goal; third-party forecast data remain under their own terms | Lead |
