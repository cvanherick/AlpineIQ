# Snow map and terrain atlas

The 2D and 3D Snow Map covers Palisades Tahoe, including Olympic Valley and Alpine Meadows, Sierra-at-Tahoe, Mammoth Mountain, Mt. Bachelor, and the Salt Lake City area. The Utah map has one continuous grid across Brighton, Solitude, Deer Valley, Alta, and Snowbird. **Focus resort** centers the view and selects the base-area forecast tile. The **Snowfall Forecast** tab opens the corresponding resort's point forecasts. Ski trails and lift lines are available under Layers → Base terrain.

The cursor readout and spot inspector sample the USGS elevation grid and matching forecast tile at the pointer or tapped coordinate. Switch between `Relief`, `Slope` (degrees), and `Aspect` shading underneath any weather overlay. Contours use a 20 m interval with darker lines every 100 m.

## Data and licensing

Elevation was exported from the USGS elevation image service on 2026-12-16. The individual mountain grids have cells about 5 m east–west by 6 m north–south. The wider Utah grid uses cells about 11 m east–west by 15 m north–south. Source resolution varies, and slope, aspect, and contours are approximate. [USGS 3D Elevation Program](https://www.usgs.gov/3d-elevation-program) · [Export service](https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer)

The runs, lift lines, and named summits are from [OpenStreetMap](https://www.openstreetmap.org/copyright), retrieved on 2026-12-16. The distributed `frontend/<mountain>/ski.json` data is © OpenStreetMap contributors and is available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Resort maps remain the reference for official names, ratings, and extent. The community data describes mapped segments and may omit features. Terrain geometry alone cannot establish current conditions.

## Rebuild the assets

Export a WGS84 TIFF with floating-point elevations in meters using the USGS image service's `exportImage` operation with `bboxSR=4326&imageSR=4326&format=tiff&pixelType=F32&f=image`. Download the matching OpenStreetMap area using the [map API](https://wiki.openstreetmap.org/wiki/API_v0.6#Retrieving_map_data_by_bounding_box:_GET_/api/0.6/map), whose JSON path is `/api/0.6/map.json?bbox=<bounds>`. Bounds below are west, south, east, north.

| Mountain | USGS bounds | USGS size | OSM bounds |
| --- | --- | --- | --- |
| `palisades` | `-120.293,39.125,-120.216,39.211` | `1340,1496` | `-120.293,39.169,-120.224,39.211` and `-120.293,39.125,-120.217,39.175` |
| `sierra` | `-120.105,38.777,-120.043,38.818` | `1078,713` | same as USGS |
| `mammoth` | `-119.074,37.608,-118.96,37.666` | `1983,1009` | `-119.065,37.612,-118.989,37.662` |
| `bachelor` | `-121.755,43.953,-121.626,44.035` | `1840,1635` | `-121.735,43.960,-121.633,44.023` |
| `salt-lake-city` | `-111.682,40.538,-111.418,40.686` | `1980,1440` | `-111.669,40.544,-111.589,40.593`, `-111.624,40.574,-111.545,40.635`, and `-111.542,40.594,-111.431,40.670` |

Run `python3 scripts/build_terrain.py <elevation.tif> <osm-map.json> <mountain>` with NumPy and Pillow installed. The script writes each grid's bounds and spacing, the gzipped little-endian row deltas in decimeters, and the selected OSM features. Use `scripts/merge_osm_extracts.py` to merge the Palisades Tahoe extracts. For Utah, divide each OSM bounding box into three latitude rows and four longitude columns to fit the public map API's size limit, then merge the extracts. Generate the rock and cliff overlays with `python3 scripts/build_rock_context.py <osm-map.json> frontend/<mountain>/rock.json`. GitHub Pages and FastAPI serve the bundled files.

## Snow and weather overlays

**Total snowfall & forecast overlays** query named Open-Meteo models for elevation-adjusted samples spaced at most 2 km apart. RRFS covers 72 hours, NBM covers ten complete days, and GFS and ECMWF cover fourteen complete days. Display spacing describes the sampling grid. Trail-scale forecast accuracy has not been validated. AlpineIQ converts snowfall depth to metres and adds complete hourly intervals or local calendar days. The atlas uses Mountain Time in Utah and Pacific Time elsewhere. Water-equivalent precipitation includes all phases. [Open-Meteo GFS, NBM, and RRFS documentation](https://open-meteo.com/en/docs/gfs-api)

**0°C freezing level** compares each cell's provider `freezing_level_height` (m AMSL) against the local USGS elevation grid. This layer marks where the terrain crosses the modeled 0°C altitude.

**Temperature, wind & gusts, and cloud cover** render smooth color rasters across valid sample cells using the active hourly model step, with wind arrows indicating downwind direction from meteorological `wind_direction_10m`.

**Snow depth** reads numeric cells from the latest [NOAA National Snow Analysis](https://www.nohrsc.noaa.gov/nsa/) (`NOHRSC_Snow_Analysis`) at its reported valid time (~1 km modeled analysis assimilating observations). Missing cells remain uncolored.

**Live stackable overlays** include [NOAA MRMS composite radar base reflectivity](https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity/MapServer) (`layers=show:3`), recent [NOAA-20 VIIRS true-color imagery from NASA GIBS](https://nasa-gibs.github.io/gibs-api-docs/gis-usage/) (falling back up to two previous UTC days when missing), and OpenStreetMap cliffs and bare-rock outlines (`rock.json`, ODbL 1.0). All overlays drape onto both the 2D canvas and the 1.25× vertically exaggerated 3D WebGL terrain mesh. Open-Meteo forecast data is [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and limited to [non-commercial use](https://open-meteo.com/en/terms) on the free tier.


## Reading the forecast controls

- Hourly charts show up to 24 intervals at a time. The bars and timeline share the same timestamps and obey the selected forecast horizon. When a source skips an hour or day, its value and any total that requires it stay unavailable.
- The NBM ten-day option includes the next ten full local calendar dates. GFS and ECMWF include fourteen full dates. Native model output beyond the short range may arrive in coarser time steps, which Open-Meteo can interpolate.
- Precipitation represents the water equivalent of all precipitation, including snow. The 0°C elevation is a model field. It can be unavailable and does not identify the snow line or precipitation phase on its own.
- Snow depth, forecast snowfall, and precipitation colors adapt to the selected resort area and period. Read the amounts in each legend before comparing colors across maps or times. Radar status displays retrieval time when echoes are visible. An empty radar image can also reflect gaps in coverage.
