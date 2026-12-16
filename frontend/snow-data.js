const DEPTH_URL = 'https://mapservices.weather.noaa.gov/raster/rest/services/snow/NOHRSC_Snow_Analysis/MapServer';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
export const FORECAST_MODEL = 'ncep_rrfs_conus';
export const HOUR = 3_600_000;

function endpoint(base, path, parameters) {
  return base + '/' + path + '?' + new URLSearchParams(parameters);
}

async function request(url, type = 'json') {
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(18_000) });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const value = await response[type]();
  if (value?.error) throw new Error(value.error.message);
  return value;
}

async function depthMetadata() {
  const data = await request(endpoint(DEPTH_URL, '2/query', {
    where: 'category=1',
    outFields: 'objectid,idp_validtime',
    returnGeometry: 'false',
    f: 'json',
  }));
  const records = data.features ?? [];
  if (records.length !== 1 || !Number.isFinite(records[0].attributes.idp_validtime)) {
    throw new Error('NOAA snow depth timestamp is unavailable');
  }
  return records[0].attributes;
}

export async function fetchSnowDepth(bounds, size) {
  const source = await depthMetadata();
  // Using the export response directly avoids expired ArcGIS image URLs.
  // The DEM's extent and requested image size have the same aspect ratio.
  const imageUrl = endpoint(DEPTH_URL, 'export', {
    bbox: bounds.join(','),
    bboxSR: 4326,
    imageSR: 4326,
    size: size.join(','),
    transparent: 'true',
    format: 'png32',
    layers: 'show:3',
    f: 'image',
  });
  const [image, legend] = await Promise.all([
    request(imageUrl, 'blob').then(blob => createImageBitmap(blob)),
    request(endpoint(DEPTH_URL, 'legend', { f: 'json' })),
  ]);
  const after = await depthMetadata();
  if (source.objectid !== after.objectid || source.idp_validtime !== after.idp_validtime) {
    image.close();
    throw new Error('NOAA is updating the analysis. Try again in a moment.');
  }
  return {
    image, bounds, sourceId: source.objectid,
    validAt: source.idp_validtime, retrievedAt: Date.now(),
    legend: legend.layers.find(item => item.layerId === 3).legend,
  };
}

export async function identifySnowDepth(lon, lat, bounds, analysis) {
  const data = await request(endpoint(DEPTH_URL, 'identify', {
    geometry: lon.toFixed(6) + ',' + lat.toFixed(6),
    geometryType: 'esriGeometryPoint',
    sr: 4326, layers: 'all:3', tolerance: 0, mapExtent: bounds.join(','),
    imageDisplay: '1000,800,96', returnGeometry: 'false', f: 'json',
  }));
  const attributes = data.results?.[0]?.attributes;
  if (!attributes || Number(attributes.objectid) !== analysis.sourceId) return null;
  const raw = attributes['Service Pixel Value'];
  const depth = typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : NaN;
  return Number.isFinite(depth) && depth >= 0 ? depth : null;
}

// Each display tile represents a single terrain sample at its center.
export async function fetchNewSnow(bounds, elevationAt) {
  const [west, south, east, north] = bounds;
  const lonScale = 111_320 * Math.cos((north + south) / 2 * Math.PI / 180);
  const columns = Math.ceil((east - west) * lonScale / 2000);
  const rows = Math.ceil((north - south) * 111_000 / 2000);
  const dx = (east - west) / columns;
  const dy = (north - south) / rows;
  const cells = Array.from({ length: rows * columns }, (_, index) => {
    const x = west + index % columns * dx;
    const y = south + Math.floor(index / columns) * dy;
    const lon = Number((x + dx / 2).toFixed(5));
    const lat = Number((y + dy / 2).toFixed(5));
    return {
      bounds: [x, y, x + dx, y + dy],
      lon, lat,
      elevation: Math.round(elevationAt(lon, lat)),
    };
  });
  const coordinates = key => cells.map(cell => cell[key]).join(',');
  const params = new URLSearchParams({
    latitude: coordinates('lat'), longitude: coordinates('lon'), elevation: coordinates('elevation'),
    models: FORECAST_MODEL, hourly: 'snowfall', forecast_hours: '73',
    timeformat: 'unixtime', timezone: 'GMT',
  });
  const result = await request(FORECAST_URL + '?' + params);
  const data = Array.isArray(result) ? result : [result];
  if (data.length !== cells.length) throw new Error('Forecast samples could not be matched to the map');
  const retrievedAt = Date.now();
  const endTimes = new Set();
  data.forEach((row, index) => {
    const cell = cells[index];
    cell.snowfallByEnd = new Map();
    // Avoid associating the wrong terrain elevation or grid region with a sample.
    if (row?.hourly_units?.snowfall !== 'cm' || row.hourly_units.time !== 'unixtime' ||
        row.elevation !== cell.elevation ||
        !Number.isFinite(row.latitude) || !Number.isFinite(row.longitude) ||
        Math.abs(row.latitude - cell.lat) > .08 || Math.abs(row.longitude - cell.lon) > .08) return;
    cell.gridLatitude = row.latitude;
    cell.gridLongitude = row.longitude;
    row.hourly?.time?.forEach((time, i) => {
      const amount = row.hourly.snowfall?.[i];
      if (Number.isFinite(time) && Number.isFinite(amount) && amount >= 0) {
        cell.snowfallByEnd.set(time * 1000, amount / 100);
        if (time * 1000 >= Math.floor(retrievedAt / HOUR) * HOUR + HOUR) {
          endTimes.add(time * 1000);
        }
      }
    });
  });
  if (!endTimes.size) throw new Error('RRFS hourly snowfall is unavailable');
  return {
    provider: 'Open-Meteo', model: FORECAST_MODEL, initializedAt: null, units: 'm',
    cells, endTimes: [...endTimes].sort((a, b) => a - b), retrievedAt,
  };
}

export function totalSnow(cell, end, hours) {
  let total = 0;
  for (let elapsed = 0; elapsed < hours * HOUR; elapsed += HOUR) {
    const value = cell.snowfallByEnd.get(end - elapsed);
    if (value === undefined) return null;
    total += value;
  }
  return total;
}
