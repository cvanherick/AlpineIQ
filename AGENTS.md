# AlpineIQ contribution guide

## Forecast integrity

- Never invent or infer forecast values, observations, operating status, model runs, or evaluation results.
- Preserve provider, model identifier, retrieval time, validity times, coordinates, elevation, and units with forecast data.
- Do not label a retrieval timestamp as a model initialization time. Report initialization only when the source provides it.
- Keep forecasts from different model runs distinct. Archives are append-only; never replace an older forecast with a newer one.
- Make model unavailability explicit. Do not silently substitute a different model or provider.
- Treat provider-derived elevation values as statistical downscaling, not validated resort-scale forecasts.
- Do not make avalanche safety claims or treat experimental snow quality estimates as safety assessments.

## Data and cost

- Use official APIs and authorized datasets. Respect attribution, licensing, rate limits, and usage terms.
- The free Open-Meteo API is for non-commercial use. Do not deploy a commercial service against it without a suitable license.
- Do not add paid services, paid datasets, or significant compute costs without user approval.
- Keep secrets out of source control and browser code.
- Keep raw provider responses separate from normalized features and verification data.

## Engineering

- Keep provider adapters separate from API schemas, forecast calculations, and UI rendering.
- Store internal numeric weather values in SI units and expose units alongside displayed values.
- Prefer the standard library and local SQLite until real scale or profiling justifies more infrastructure.
- Use chronology-aware and storm-aware evaluation. Do not randomly split correlated forecast samples.
- Run focused tests after code changes. Do not report a benchmark score unless it is reproducible from documented data and code.
- Document material source, licensing, and architecture changes in docs/.
