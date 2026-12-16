# Terrain atlas

The atlas opens on Palisades Tahoe's Olympic Valley side. The mountain selector also opens Sierra-at-Tahoe and Mammoth Mountain. Use the layer buttons to switch between shaded relief, slope in degrees, and the direction that slopes face. Contours use a 20 m interval with darker lines every 100 m. Searching for a run, lift, or peak also provides a keyboard alternative to selecting it on the map.

The values beside the scale bar are sampled at the pointer or the center of the map after a keyboard pan. A selected line shows elevations in the order of the mapped geometry, its horizontal length, and the difference between its highest and lowest sampled ground elevations. A lift profile measures the ground underneath it. Named runs can have multiple lines in the source.

## Data and licensing

Elevation is from the [USGS 3D Elevation Program](https://www.usgs.gov/3d-elevation-program), exported from the [USGS elevation image service](https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer) on 2026-12-16. The exported grids have cells about 5 m east–west by 6.4 m north–south at these latitudes. The export spacing describes the grid, and the underlying source resolution varies. Slope and aspect use differences between neighboring elevation samples. Local slope, contour placement, and profiles are approximate.

The runs, lift lines, and named summits are from [OpenStreetMap](https://www.openstreetmap.org/copyright), retrieved on 2026-12-16. The distributed `frontend/<mountain>/ski.json` data is © OpenStreetMap contributors and is available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Resort maps remain the reference for official names, ratings, and extent. The community data describes mapped segments and may omit features. Terrain geometry alone cannot establish current conditions.

## Rebuild the assets

Export a WGS84 TIFF with floating-point elevations in meters using the USGS image service's `exportImage` operation with `bboxSR=4326&imageSR=4326&format=tiff&pixelType=F32&f=image`. Download the matching OpenStreetMap area using the [map API](https://wiki.openstreetmap.org/wiki/API_v0.6#Retrieving_map_data_by_bounding_box:_GET_/api/0.6/map), whose JSON path is `/api/0.6/map.json?bbox=<bounds>`. Bounds below are west, south, east, north.

| Mountain | USGS bounds | USGS size | OSM bounds |
| --- | --- | --- | --- |
| `palisades` | `-120.293,39.159,-120.216,39.211` | `1340,904` | `-120.293,39.169,-120.224,39.211` |
| `sierra` | `-120.105,38.777,-120.043,38.818` | `1078,713` | same as USGS |
| `mammoth` | `-119.074,37.608,-118.96,37.666` | `1983,1009` | `-119.065,37.612,-118.989,37.662` |

Run `python3 scripts/build_terrain.py <elevation.tif> <osm-map.json> <mountain>` with NumPy and Pillow installed. The script writes each grid's bounds and spacing, the gzipped little-endian row deltas in decimeters, and the selected OSM features. The Palisades filter excludes the Alpine Meadows side and lift lines that cross into it. The browser reads the bundled assets directly. GitHub Pages and FastAPI both serve the same terrain files.

## Snow layers

**Snow depth** draws the latest [NOAA National Snow Analysis](https://www.nohrsc.noaa.gov/nsa/) raster at its reported valid time. This is a modeled estimate of snow on the ground, based on a grid of roughly 1 km and assimilated observations. Click the map for NOAA's source pixel value. The map keeps NOAA's color bands and treats transparent regions as unclassified visually. The same map color can represent a range of depths. The point readout distinguishes unavailable pixels from reported zero. The source pixel lookup is tied to the analysis ID used by the displayed layer.

**New snow** uses [NOAA RRFS CONUS via Open-Meteo](https://open-meteo.com/en/docs/gfs-api), explicitly requested as `ncep_rrfs_conus`. The browser requests up to 73 time steps for the centers of display tiles spaced at most 2 km apart. It supplies the terrain elevation of each center from the USGS DEM. Each colored tile shows the single estimate for its center. The forecast's native grid is about 3 km. The display tile spacing and elevation adjustment do not establish trail-level accuracy. Open-Meteo derives snowfall depth from forecast frozen precipitation. AlpineIQ converts the provider's snowfall depth from centimeters to meters internally and sums only complete hourly intervals for the optional accumulation windows.

The slider uses Pacific local time for display and absolute UTC timestamps for accumulation. Each hourly value applies to the hour ending at the provider timestamp. Requests retain requested and provider coordinates, requested elevation, model ID, validity, and retrieval time. Exact model initialization is unavailable in this forecast response. A new fetch is kept separate from the previous result. Missing forecast data remains missing, and browsing the map does not add to the local forecast archive. Open-Meteo's forecast data is [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Its free API is for [non-commercial use](https://open-meteo.com/en/terms).

The 3D view uses a WebGL mesh from the existing USGS grids with 1.25× vertical exaggeration for readability. This only affects the view. Reported elevations and slopes use the underlying elevation grid. Both snow layers use the same geographic coordinates in 2D and 3D.
