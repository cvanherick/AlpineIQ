# Snow map and terrain atlas

The Snow Map opens on total forecast snowfall across Palisades Tahoe (Olympic Valley and Alpine Meadows connected on one grid), Sierra-at-Tahoe, and Mammoth Mountain in 2D and 3D. Ski trails and lift lines are hidden by default to keep the snowfall and weather overlays unobstructed, and can be toggled on under Layers → Base terrain. Named summits and resort zone labels remain visible for spatial orientation.

The cursor readout and spot inspector sample the 5 m USGS elevation grid and matching forecast tile at the pointer or tapped coordinate. Switch between `Relief`, `Slope` (degrees), and `Aspect` shading underneath any weather overlay. Contours use a 20 m interval with darker lines every 100 m.

## Data and licensing

Elevation is from the [USGS 3D Elevation Program](https://www.usgs.gov/3d-elevation-program), exported from the [USGS elevation image service](https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer) on 2026-12-16. The exported grids have cells about 5 m east–west by 6.4 m north–south at these latitudes. The export spacing describes the grid, and the underlying source resolution varies. Slope and aspect use differences between neighboring elevation samples. Local slope, contour placement, and profiles are approximate.

The runs, lift lines, and named summits are from [OpenStreetMap](https://www.openstreetmap.org/copyright), retrieved on 2026-12-16. The distributed `frontend/<mountain>/ski.json` data is © OpenStreetMap contributors and is available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Resort maps remain the reference for official names, ratings, and extent. The community data describes mapped segments and may omit features. Terrain geometry alone cannot establish current conditions.

## Rebuild the assets

Export a WGS84 TIFF with floating-point elevations in meters using the USGS image service's `exportImage` operation with `bboxSR=4326&imageSR=4326&format=tiff&pixelType=F32&f=image`. Download the matching OpenStreetMap area using the [map API](https://wiki.openstreetmap.org/wiki/API_v0.6#Retrieving_map_data_by_bounding_box:_GET_/api/0.6/map), whose JSON path is `/api/0.6/map.json?bbox=<bounds>`. Bounds below are west, south, east, north.

| Mountain | USGS bounds | USGS size | OSM bounds |
| --- | --- | --- | --- |
| `palisades` | `-120.293,39.125,-120.216,39.211` | `1340,1496` | `-120.293,39.169,-120.224,39.211` and `-120.293,39.125,-120.217,39.175` |
| `sierra` | `-120.105,38.777,-120.043,38.818` | `1078,713` | same as USGS |
| `mammoth` | `-119.074,37.608,-118.96,37.666` | `1983,1009` | `-119.065,37.612,-118.989,37.662` |

Run `python3 scripts/build_terrain.py <elevation.tif> <osm-map.json> <mountain>` with NumPy and Pillow installed. The script writes each grid's bounds and spacing, the gzipped little-endian row deltas in decimeters, and the selected OSM features. For Palisades Tahoe, run `python3 scripts/merge_osm_extracts.py <merged.json> <olympic-valley.json> <alpine-meadows.json>` and use the merged extract for trail and rock geometry. The browser reads the bundled assets directly. GitHub Pages and FastAPI both serve the same terrain files.

## Snow and weather overlays

**Total snowfall & forecast overlays** query Open-Meteo explicitly per model (`ncep_rrfs_conus` ~3 km / 72h, `ncep_nbm_conus` ~2.5 km / 10 days, `gfs_global` 0.25° / 14 days, and `ecmwf_ifs025` 0.25° / 14 days). The browser requests elevation-adjusted samples at tile centers spaced at most 2 km apart using the USGS DEM elevation of each center. Note that the 2 km display grid and provider statistical downscaling do not establish trail-scale accuracy on coarser global grids (`gfs_global`, `ecmwf_ifs025`). Open-Meteo converts forecast frozen precipitation into centimetres of snowfall depth; AlpineIQ converts snowfall internally to metres and sums only complete hourly intervals (`24h`, `48h`, `72h`) or complete Pacific calendar dates (`5d`, `7d`, `10d`, `14d`). Liquid precipitation (`mm`) and implied snow-to-liquid ratio (`snowfall / precip` when liquid >= 0.25 mm) are displayed alongside snowfall for water-content context without inventing a separate snow model.

**0°C freezing level** compares each cell's provider `freezing_level_height` (m AMSL) against the 5 m USGS DEM elevation across the terrain to visualize rain-risk vs snow-elevation zones and the 0°C contour line. This is provider guidance projected onto terrain, not a validated snow-level guarantee.

**Temperature, wind & gusts, and cloud cover** render smooth color rasters across valid sample cells using the active hourly model step, with wind arrows indicating downwind direction from meteorological `wind_direction_10m`.

**Snow depth** reads numeric cells from the latest [NOAA National Snow Analysis](https://www.nohrsc.noaa.gov/nsa/) (`NOHRSC_Snow_Analysis`) at its reported valid time (~1 km modeled analysis assimilating observations). Missing cells remain uncolored.

**Live stackable overlays** include [NOAA MRMS composite radar base reflectivity](https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity/MapServer) (`layers=show:0`), recent [NOAA-20 VIIRS true-color imagery from NASA GIBS](https://nasa-gibs.github.io/gibs-api-docs/gis-usage/) (falling back up to two previous UTC days when missing), and OpenStreetMap cliffs and bare-rock outlines (`rock.json`, ODbL 1.0). All overlays drape onto both the 2D canvas and the 1.25× vertically exaggerated 3D WebGL terrain mesh. Open-Meteo forecast data is [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and limited to [non-commercial use](https://open-meteo.com/en/terms) on the free tier.
