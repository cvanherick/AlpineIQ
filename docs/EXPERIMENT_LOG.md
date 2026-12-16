# AlpineIQ experiment log

This log records executed forecasting experiments. Source discovery and application checks do not count as model-performance experiments.

## 2026-12-11 — initial data-source review

- **Type:** Source feasibility review; no forecasts trained or evaluated.
- **Question:** Can a no-key data source provide named-model forecasts and can the application begin preserving operational requests?
- **Evidence:** Open-Meteo documents a forecast endpoint with arbitrary coordinates, elevation overrides, hourly/daily variables, and explicit model selection. Its free tier is non-commercial and requires CC BY attribution. The provider's historic forecast pricing details are unclear, so external historical endpoints were not made a required runtime dependency.
- **Result:** Use explicit named model requests for the live slice and keep AlpineIQ's own append-only archive for future data collection.
- **Forecast metrics:** None.
- **Limitations:** No archived AlpineIQ forecast/observation pairs exist yet; no skill comparison, calibration, or trained model is claimed.
- **Sources:** https://open-meteo.com/en/docs · https://open-meteo.com/en/pricing · https://open-meteo.com/en/terms

## Future experiment template

- **Date / experiment ID:**
- **Hypothesis:**
- **Dataset and source versions:**
- **Observation target and quality rules:**
- **Chronological/storm/geographic split:**
- **Baselines:**
- **Model configuration:**
- **Metrics and sample counts:**
- **Uncertainty method:**
- **Results:**
- **Limitations and next step:**
