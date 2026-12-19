# Snow map and terrain atlas

Lake Tahoe is the default 2D and 3D view. One continuous terrain grid covers the lake and both shores, with Donner Summit and Mt. Rose at the north end and Kirkwood at the south end. **Focus resort** zooms to any of 11 Tahoe resorts and updates the daily and hourly charts to its named base, mid-mountain, and upper-mountain points. The full-region view starts with Palisades Tahoe in the chart. Use **Map area** to open the higher-resolution Palisades and Sierra-at-Tahoe close-ups, Mammoth Mountain, Mt. Bachelor, or the Salt Lake City map. The Utah map covers Brighton, Solitude, Deer Valley, Alta, and Snowbird. Lift and ski trail visibility can be set independently under Layers → Base terrain.

The cursor readout and spot inspector sample the USGS elevation grid and matching forecast tile at the pointer or tapped coordinate. Switch between `Relief`, `Slope` (degrees), and `Aspect` shading underneath any weather overlay. Regional Tahoe contours are 100 m apart, with darker lines every 500 m. The close-ups use 20 m contours, darker every 100 m. On Tahoe and Palisades, **Slope aspect** and **Contours** are available directly on the snowfall and snow-depth views.

The Palisades map includes the ridges and valleys around Olympic Valley and Alpine Meadows. The wider view adds roughly 1.4 km at each edge of the original terrain export. Home resets to the expanded view. The **Slope aspect** button adds compass coloring beneath snowfall, and the spot inspector reports slope angle and facing direction.

## Data and licensing

The map’s information control holds provider links, licenses, and forecast timestamps. A small weather-data link stays beside the map. The OpenStreetMap notice appears at startup and folds into the information panel after five seconds. [Open-Meteo license](https://open-meteo.com/en/license) · [OpenStreetMap attribution guidelines](https://osmfoundation.org/wiki/Attribution_Guidelines)

Elevation was exported from the USGS elevation image service. The Tahoe regional grid was retrieved on 2026-12-18 and uses cells about 36 m east–west by 36 m north–south. The December 16 individual mountain grids have cells about 5 m east–west by 6 m north–south. The wider Utah grid uses cells about 11 m east–west by 15 m north–south. Source resolution varies, and slope, aspect, and contours are approximate. [USGS 3D Elevation Program](https://www.usgs.gov/3d-elevation-program) · [Export service](https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer)

The runs, lift lines, and named summits are from [OpenStreetMap](https://www.openstreetmap.org/copyright). The Tahoe extract also includes seven town labels and the mapped [Lake Tahoe shoreline](https://www.openstreetmap.org/relation/1823287). The region uses the 2026-12-19 01:37:42 UTC OpenStreetMap snapshot. The other maps use December 16 extracts. The distributed `frontend/<mountain>/ski.json` data is © OpenStreetMap contributors and is available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Resort maps remain the reference for official names, ratings, and extent. The community data describes mapped segments and may omit features. Terrain geometry alone cannot establish current conditions.

## Rebuild the assets

Export a WGS84 TIFF with floating-point elevations in meters using the USGS image service's `exportImage` operation with `bboxSR=4326&imageSR=4326&format=tiff&pixelType=F32&f=image`. Download the matching OpenStreetMap area using the [map API](https://wiki.openstreetmap.org/wiki/API_v0.6#Retrieving_map_data_by_bounding_box:_GET_/api/0.6/map), whose JSON path is `/api/0.6/map.json?bbox=<bounds>`. Bounds below are west, south, east, north.

| Mountain | USGS bounds | USGS size | OSM bounds |
| --- | --- | --- | --- |
| `tahoe` | `-120.47,38.62,-119.82,39.40` | `1560,2400` | same as USGS |
| `palisades` | `-120.309,39.1120105485,-120.200,39.224` | `1896,1948` | `-120.293,39.169,-120.224,39.211` and `-120.293,39.125,-120.217,39.175` |
| `sierra` | `-120.105,38.777,-120.043,38.818` | `1078,713` | same as USGS |
| `mammoth` | `-119.074,37.608,-118.96,37.666` | `1983,1009` | `-119.065,37.612,-118.989,37.662` |
| `bachelor` | `-121.755,43.953,-121.626,44.035` | `1840,1635` | `-121.735,43.960,-121.633,44.023` |
| `salt-lake-city` | `-111.682,40.538,-111.418,40.686` | `1980,1440` | `-111.669,40.544,-111.589,40.593`, `-111.624,40.574,-111.545,40.635`, and `-111.542,40.594,-111.431,40.670` |

Run `python3 scripts/build_terrain.py <elevation.tif> <osm-map.json> <mountain>` with NumPy and Pillow installed. The script writes each grid's bounds and spacing, the gzipped little-endian row deltas in decimeters, and the selected OSM features. Use `scripts/merge_osm_extracts.py` to merge the Palisades Tahoe extracts. For Utah, divide each OSM bounding box into three latitude rows and four longitude columns to fit the public map API's size limit, then merge the extracts. Generate the rock and cliff overlays with `python3 scripts/build_rock_context.py <osm-map.json> frontend/<mountain>/rock.json`. GitHub Pages and FastAPI serve the bundled files.

For Tahoe use `adjustAspectRatio=false` and download the filtered area with an [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API) query. Overpass expects the coordinate order south, west, north, east.

```text
[out:json][timeout:45][bbox:38.62,-120.47,39.40,-119.82];
(
  way["aerialway"~"^(chair_lift|gondola|magic_carpet|cable_car|mixed_lift|drag_lift|t-bar|j-bar|platter|rope_tow)$"];
  way["piste:type"="downhill"];
  node["natural"="peak"]["name"];
  way["natural"~"^(bare_rock|cliff)$"];
  relation["type"="multipolygon"]["natural"="bare_rock"];
  nwr["natural"="water"]["name"="Lake Tahoe"];
  node["place"~"^(city|town|village)$"]["name"~"^(Truckee|Tahoe City|Incline Village|Kings Beach|South Lake Tahoe|Stateline|Tahoma|Glenbrook)$"];
);
(._;>>;);
out body;
```

For Palisades, the USGS export can be split into four WGS84 quadrants of 948 × 974 pixels with `adjustAspectRatio=false`. Join the arrays north-to-south and west-to-east, preserving the northwest tie point and the spacing of 0.109° / 1896. The ski and rock features retain the existing OpenStreetMap extract.

## Snow and weather overlays

**Resort detail** opens on five complete local days from NOAA's National Blend of Models. NBM provides native snowfall on a 2.5 km grid. The map requests the nearest provider grid point at each sample, with a target spacing of 1.25 km for NBM and RRFS and 2 km for global models. The map batch is capped at 120 samples, so large areas may use wider spacing. The finer display sampling locates transitions between provider grid points. It does not add trail-scale measurements. The map blends colors and reports the count of source grid points with data in the active area. **Show map sample cells** displays the snowfall colors without smoothing. Focusing a Utah resort scales the legend to the vicinity of its named forecast sites. [Open-Meteo GFS, NBM, and RRFS documentation](https://open-meteo.com/en/docs/gfs-api) · [NOAA National Blend of Models](https://vlab.noaa.gov/web/mdl/nbm)

The chart queries the registry's base, mid-mountain, and upper-mountain locations in the map batch. Tapping the snowfall map separately requests the same named model at the selected coordinates and USGS elevation. The inspector reports the point request's retrieval time, provider grid point, slope angle, and compass direction. The point amount uses the same validity window as the map. Compass direction is USGS terrain context. It does not modify the provider snowfall. Sites sharing a model grid point can receive the same forecast. [USGS 3D Elevation Program](https://www.usgs.gov/3d-elevation-program)

**Regional forecast** uses the same model and time window as Resort detail. Tahoe's NBM and RRFS maps use up to 260 sites, reducing spacing from about 6.5 km to about 4.3 km. The request uses each site's elevation from the regional terrain grid. The 14-day global snowfall maps retain their coarser sampling. The legend adapts when focusing a resort, and the chart uses the resort's named points. The snowfall layer retains the regional sample spacing. [Open-Meteo terrain-elevation parameter](https://open-meteo.com/en/docs/gfs-api)

**Snow level** on Tahoe and Palisades draws the NBM `snowfall_height` on the terrain during the first wet forecast hour in the displayed day or total window. Selecting an hour uses that hour's field. The regional raster is about 55 m per pixel. The interface displays the valid time and stipples the terrain below the reported level. Dry cells and cells with missing values are left blank. The overlay raster compares USGS elevation to the original nearest-cell height without blending numeric snow levels across forecast cells. Amounts still use the provider's accumulation output. Slope aspect and contours add terrain context without changing the numbers. [Open-Meteo NBM fields](https://open-meteo.com/en/docs/gfs-api#weather_variable_documentation)

**14-day outlook** switches to the global GFS forecast or uses ECMWF if already selected. Forecast settings provide the shorter NBM and RRFS ranges. AlpineIQ converts snowfall to meters and adds complete hourly intervals or complete local calendar days. The atlas uses Mountain Time in Utah and Pacific Time elsewhere.

**0°C freezing level** compares each cell's provider `freezing_level_height` (m AMSL) against the local USGS elevation grid. This layer marks where the terrain crosses the modeled 0°C altitude.

**Temperature, wind & gusts, and cloud cover** render smooth color rasters across valid sample cells using the active hourly model step, with wind arrows indicating downwind direction from meteorological `wind_direction_10m`.

**Snow depth** opens on the latest NOAA National Snow Analysis at its reported valid time. Tahoe now samples every second native pixel along each axis, about 1.4 km east–west by 1.9 km north–south. The individual resort maps use the full native analysis grid. The depth selector also offers fourteen GFS snapshots, sampled at 24-hour increments from the provider's first forecast hour. Those snapshots use the GFS physical `snow_depth` field in meters, with nearest-cell selection and elevation downscaling disabled. The map samples those coarse model cells at up to 8 km spacing and preserves missing values. Tahoe blends depth colors and exposes terrain shading in both views. Sample-cell mode shows the unsmoothed colors, and the inspector always reports the sampled amount. [NOAA National Snow Analysis](https://www.nohrsc.noaa.gov/nsa/) · [Open-Meteo GFS API](https://open-meteo.com/en/docs/gfs-api)

**Live stackable overlays** include [NOAA MRMS composite radar base reflectivity](https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity/MapServer) (`layers=show:3`), recent [NOAA-20 VIIRS true-color imagery from NASA GIBS](https://nasa-gibs.github.io/gibs-api-docs/gis-usage/) (falling back up to two previous UTC days when missing), and OpenStreetMap cliffs and bare-rock outlines (`rock.json`, ODbL 1.0). All overlays drape onto both the 2D canvas and the 1.25× vertically exaggerated 3D WebGL terrain mesh. Open-Meteo forecast data is [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and limited to [non-commercial use](https://open-meteo.com/en/terms) on the free tier.


## Reading the forecast controls

- Hourly charts show up to 24 intervals at a time. The bars and timeline share the same timestamps and obey the selected forecast horizon. When a source skips an hour or day, its value and any total that requires it stay unavailable.
- Selecting a bar on the total snowfall layer updates both the map and the three elevation amounts to that interval. **Show total** restores the full selected forecast window.
- The NBM ten-day option includes the next ten full local calendar dates. GFS and ECMWF include fourteen full dates. Native model output beyond the short range may arrive in coarser time steps, which Open-Meteo can interpolate.
- Precipitation represents the water equivalent of all precipitation, including snow. The 0°C elevation is a model field. It can be unavailable and does not identify the snow line or precipitation phase on its own.
- Snow depth, forecast snowfall, and precipitation colors adapt to the selected resort area and period. Read the amounts in each legend before comparing colors across maps or times. Radar status displays retrieval time when echoes are visible. An empty radar image can also reflect gaps in coverage.
