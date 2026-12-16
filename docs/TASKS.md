# AlpineIQ task tracker

## Phase 1 — functional Tahoe forecasting slice

- [x] Frame first user outcome and acceptance criteria.
- [x] Verify Open-Meteo forecast API and current model identifiers.
- [x] Document API, sources, source terms, architecture, and limitations.
- [x] Create the 12-resort registry with explicit forecast availability.
- [x] Verify dated official 2026/27 season-status sources across the Tahoe list.
- [x] Add source-linked published elevation facts where official values were available.
- [x] Implement live-model retrieval, explicit failure states, and an API contract.
- [x] Implement prospective append-only forecast storage, duplicate handling, and a local TTL cache with stale fallback.
- [x] Implement the responsive Palisades forecast interface.
- [x] Review the running local app end to end: health, static page, registry, and unavailable-resort route.
- [x] Verify API failure, stale-cache, missing-variable, and empty-history states (22 tests pass).
- [x] Confirm live Open-Meteo retrieval through the forecast route for both named models; the check used a temporary archive.
- [ ] Add regional snowfall rankings when more than one resort has verified forecast points.
- [ ] Add an interactive map for source-verified resort forecast points.
- [ ] Verify representative base/mid/summit coordinates and elevations before enabling more resorts; Palisades points remain provisional and the other resort points are unset.
- [ ] Verify exact official base/top elevations for Boreal and Donner Ski Ranch.
- [ ] Add repeatable scheduled forecast/observation ingestion to accumulate a history suitable for backtesting.
- [x] Select an open-source license for AlpineIQ's code (MIT).
- [x] Review current Open-Meteo terms before the non-commercial GitHub Pages publication; preserve attribution and honor quotas.
- [ ] Confirm the first GitHub Pages workflow completes and inspect the live site.

## Phase 2 — observations and verification

- [ ] Ingest NRCS SNOTEL and suitable NOAA/NWS observations with quality flags.
- [ ] Keep snow depth, snow-water equivalent, precipitation, and snowfall distinct.
- [ ] Build aligned forecast-observation samples with station/elevation metadata.
- [ ] Implement chronology-aware and storm-blocked backtests.
- [ ] Add metrics only when sample availability supports reproducibility.

## Phase 3 — statistical and ML forecasting

- [ ] Implement climatology and persistence where appropriate.
- [ ] Benchmark individual models and equal-weight blending.
- [ ] Add bias correction and performance-weighted blending.
- [ ] Evaluate a terrain-aware LightGBM or Ridge baseline against untouched holdouts.
- [ ] Add calibrated quantiles only after an appropriate training dataset exists.

## Phase 4 — terrain and product expansion

- [ ] Verify resort points and add base/mid/summit coverage resort by resort.
- [ ] Add map layers with native model resolution clearly separated from display grid resolution.
- [ ] Add the Forecast Time Machine after archived runs are available.
- [ ] Evaluate server-side hosting separately; GitHub Pages is static and does not provide the API or SQLite archive.

## Phase 5 — advanced research

- [ ] Test whether terrain-aware correction generalizes across held-out resorts.
- [ ] Test whether model disagreement predicts errors.
- [ ] Compare quantile calibration and storm-level coverage.
- [ ] Pursue advanced neural methods only when baselines and a measurable hypothesis justify them.
