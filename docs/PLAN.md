# AlpineIQ development plan

## Objective

Build a credible Tahoe mountain-forecasting vertical slice around timestamped provider forecasts, a sourced resort registry, an append-only archive, and a clear browser experience.

## Definition of done for the first slice

- A user can open the Palisades Tahoe page and request live forecasts without supplying an API key.
- Forecasts identify the source, selected model, retrieval time, local validity times, location, elevation, and units.
- Each model is requested by its explicit provider identifier. Unavailable models remain visibly unavailable.
- Base, mid-mountain, and summit points are separate coordinate/elevation requests where their metadata is sourced; any proxy or downscaling is labeled.
- Forecast retrievals are retained append-only with raw response and provenance. A newer forecast does not overwrite an older one.
- A reproducible verification path exists, but no skill score is reported until matching forecasts and observations are available.
- Setup, source terms, assumptions, and known limitations are documented.

## Work stages

1. **Frame** — Focus the first user outcome on a Tahoe skier choosing a resort and planning around snowfall, temperature, wind, and confidence. Keep trained ML, verified terrain-scale accuracy, avalanche assessment, and paid services outside this slice. A static GitHub Pages release was added after the user requested publication.
2. **Explore** — Verify forecast API capability, named models, terms, historical archive caveats, observations, and Palisades geography.
3. **Build** — Implement the API/provider/archive and responsive UI as separate work packets.
4. **Evaluate** — Review provenance, missing-data behavior, units, timestamp handling, model alignment, archive behavior, and actual UI loading/error states. Report no unsupported accuracy claims.
5. **Release** — Document local operation, data sources, limitations, decisions, and the next roadmap items. The user authorized publishing the static frontend to GitHub Pages; server-side API and SQLite archival remain local-only.

## Roles and work packets

| Role | Mission | Deliverable | Dependencies | Reviewer |
|---|---|---|---|---|
| Product Lead | Set Phase 1 user scope and acceptance | Prioritized slice and risks | None | Lead |
| Research Lead | Verify providers, licensing, models, observations | Source findings with primary links | None | Lead |
| Architecture Lead | Define modular MVP boundaries | API/provider/archive architecture | Product and research | Lead |
| Design Lead | Define forecast information hierarchy | Responsive interaction and visual direction | Product | Lead |
| Plan / Delivery Lead | Sequence work and gates | Build plan and acceptance criteria | Product, research, architecture, design | Lead |
| Builder A | Implement API, provider adapter, registry, archive | Backend and focused tests | Plan gate and API contract | Critic and QA |
| Builder B | Implement browser experience | Frontend consuming API contract | Plan gate and API contract | Critic and QA |
| Critic | Adversarially review implementation claims and design | Findings with evidence | Both builders | Lead |
| QA | Verify acceptance behavior and edge cases | Verification report | Both builders | Lead |
| Integrator | Reconcile work, resolve conflicts, prepare handoff | Final integrated state and updated docs | Review and QA | Lead |

## Risks and mitigations

- **Open-Meteo free tier is non-commercial:** keep this as a local/open-source prototype integration, preserve attribution, and do not publish a commercial deployment without licensing review.
- **Historical API access terms are inconsistent across Open-Meteo pricing materials:** build the initial archive from AlpineIQ retrievals and do not make third-party historic data a runtime dependency.
- **Forecasts are not observations:** keep the data types distinct and do not claim verification until both are archived and aligned.
- **Mountain microclimates are not resolved by a high-resolution display:** label provider elevation adjustment as downscaling and expose its source resolution/limitations.
- **Resort names and operations change:** keep status unknown until checked against an official source and display a dated source link.
- **This project has no initial data history:** the Time Machine and accuracy dashboard should remain unavailable until real records support them.

## Open questions

- Which additional resorts have current, authoritative coordinates, elevations, and operations pages recorded in a maintainable format?
- Which SNOTEL and NWS stations will be used for the first reproducible benchmark, and which observations are comparable to provider snowfall?
- Is Open-Meteo's historical forecast API available under the intended future deployment license and quota?
- Which operational scheduler and hosting target are appropriate after local data retention is demonstrated?
