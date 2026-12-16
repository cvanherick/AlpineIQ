# Data sources and access

Last checked: 2026-12-11

AlpineIQ source code is under [MIT](../LICENSE). External forecast and observation data retain the licenses and use limits described by their providers.

## Live forecasts

### Open-Meteo Forecast API

- Endpoint: https://api.open-meteo.com/v1/forecast
- Documentation: https://open-meteo.com/en/docs
- The API supports hourly and daily variables, arbitrary WGS84 coordinates, elevation overrides, and up to 16 forecast days.
- AlpineIQ requests explicitly named models when comparing forecasts. Supported identifiers are `gfs_global`, `ecmwf_ifs025`, `ncep_nbm_conus` (~2.5 km CONUS blend, up to 10 days), and `ncep_rrfs_conus` (~3 km CONUS, up to ~72h). Check regional coverage and provider documentation when changing them.
- Do not use `best_match` as a substitute for a named comparison: it can combine models by location, variable, and forecast hour.
- The provider documents statistical elevation downscaling using a 90 m DEM. This is provider processing, not AlpineIQ validation of 90 m weather accuracy.
- Attribution: CC BY 4.0. Display an Open-Meteo source link, credit the provider, and disclose AlpineIQ processing where applicable.
- Open-Meteo's public API supports browser CORS requests. The GitHub Pages static mode uses this no-key route and makes two explicit model requests by default; it remains subject to the provider's non-commercial terms and quotas.
- Free API terms are non-commercial with published limits of 10,000 calls/day, 5,000/hour, 600/minute, and 300,000/month; no uptime guarantee. Verify current terms before publication or commercial use. Do not use this tier for a commercial deployment.
- Pricing and licensing: https://open-meteo.com/en/pricing and https://open-meteo.com/en/terms

### Archived provider forecasts

- Historical Forecast API: https://open-meteo.com/en/docs/historical-forecast-api
- Previous Runs API: https://open-meteo.com/en/docs/previous-runs-api
- Single Runs API: https://open-meteo.com/en/docs/single-runs-api
- These products differ in coverage and run fidelity. Provider pricing materials appear inconsistent about historical API access under free plans. They are not a Phase 1 runtime dependency. AlpineIQ's own archive records operational requests from the time ingestion begins.

## Observation candidates

- NRCS AWDB REST API: https://wcc.sc.egov.usda.gov/awdbRestApi/swagger-ui.html
- Tahoe City Cross SNOTEL, station 809, official station page: https://wcc.sc.egov.usda.gov/nwcc/site?sitenum=809
- Palisades Tahoe SNOTEL, station 784, official station page: https://wcc.sc.egov.usda.gov/nwcc/site?sitenum=784
- NRCS station coordinate list: https://www.wcc.nrcs.usda.gov/ftpref/support/air_temp_bias/nrcs_air_temp_unbias.html
- NWS API documentation: https://www.weather.gov/documentation/services-web-api
- NOAA NCEI Global Hourly: https://www.ncei.noaa.gov/products/land-based-station/integrated-surface-database
- Station observations are not interchangeable with fresh snowfall. Any benchmark must record variable, quality flags, observation timing, station elevation, and sample size.

## Tahoe operating status and resort elevation facts

The official resort pages below reported operations for the 2026/27 season when checked on 2026-12-11. This is a dated season-level check, not a guarantee that every lift or trail is open now. The app links to the current operational page where one was identified. The official links and the distinction between seasonal status and live lift status are recorded in [the resort registry](RESORT_REGISTRY.md).

| Resort | Season status source | Published elevation source | Published base / upper elevation |
|---|---|---|---|
| Palisades Tahoe | [Hours](https://www.palisadestahoe.com/mountain-information/hours-of-operation) | [Mountain statistics](https://www.palisadestahoe.com/footer/mountain-statistics) | 6,200 / 9,050 ft overall resort peak |
| Alpine Meadows | [Hours](https://www.palisadestahoe.com/mountain-information/hours-of-operation) | [Mountain statistics](https://www.palisadestahoe.com/footer/mountain-statistics) | 6,835 / 8,637 ft Ward Peak |
| Sierra-at-Tahoe | [Hours](https://sierraattahoe.com/hours-of-operation/) | [Maps and stats](https://sierraattahoe.com/maps-and-stats/) | 6,640 / 8,852 ft |
| Sugar Bowl | [Hours](https://www.sugarbowl.com/hours) | [Press room statistics](https://www.sugarbowl.com/pressroom) | 6,883 / 8,383 ft |
| Diamond Peak | [Mountain information](https://www.diamondpeak.com/the-mountain/) | [Trail map](https://www.diamondpeak.com/the-mountain/trail-map/) | 6,700 / 8,540 ft |
| Homewood | [Resort site](https://skihomewood.com/) | [Trail map](https://skihomewood.com/trailmap/) | 6,230 / 7,880 ft |
| Donner Ski Ranch | [Lift status](https://www.donnerskiranch.com/liftstatus) | [About](https://www.donnerskiranch.com/about/) | Exact base/top pair not published in the checked source; highest peak described as over 8,000 ft |
| Boreal Mountain | [Winter hours](https://www.rideboreal.com/explore/facilities/hours-of-operation-winter/) | [Press kit](https://www.rideboreal.com/press-media/press-kit/) | Exact elevations not found in checked official material |
| Mt. Rose | [Snow report](https://skirose.com/snow-report/) | [Mountain webcams and stats](https://skirose.com/the-mountain-web-cams/) | 8,260 / 9,700 ft |
| Heavenly | [Hours](https://www.skiheavenly.com/explore-the-resort/about-the-resort/hours-of-operation) | [Mountain information](https://www.skiheavenly.com/the-mountain/about-the-mountain/mountain-info.aspx) | Published 6,657 ft base / 10,067 ft highest point; the base figure represents one of multiple base areas |
| Kirkwood | [Terrain and lift status](https://www.kirkwood.com/the-mountain/mountain-conditions/terrain-and-lift-status) | [Resort snow page](https://www.kirkwood.com/travel-guide/kirkwood-california-snow.aspx) | 7,800 / 9,800 ft |
| Northstar California | [Terrain and lift status](https://www.northstarcalifornia.com/the-mountain/mountain-conditions/terrain-and-lift-status) | [Mountain information](https://www.northstarcalifornia.com/the-mountain/about-the-mountain/mountain-info.aspx) | 6,330 / 8,610 ft |

Elevations above are resort-published facts and are stored separately from forecast locations. They do not imply that AlpineIQ has verified a coordinate at that elevation. Coordinates for Palisades forecast points have mixed provenance: the base is an approximate geocoded address, SNOTEL is an observation-site proxy, and the Granite Chief coordinate is from a third-party viewer of USGS GNIS feature 260740. All need further geographic review before they are treated as validated ski-terrain points. Other resort forecast points remain unavailable until representative point coordinates and elevations are source-checked.

Palisades Tahoe reports an overall resort peak of 9,050 ft; Granite Chief is a separate named 9,006 ft forecast point. The NRCS Palisades SNOTEL site is station 784 at 8,010 ft and must not be presented as a summit or resort-wide snowfall average. Sugar Bowl's status page has dynamic lift and base-station information; this project does not hardcode daily lift counts.
