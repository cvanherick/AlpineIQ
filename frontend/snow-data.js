const DEPTH_URL = 'https://mapservices.weather.noaa.gov/raster/rest/services/snow/NOHRSC_Snow_Analysis/MapServer';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
export const FORECAST_MODEL = 'ncep_rrfs_conus';
export const OUTLOOK_MODEL = 'gfs_global';
export const DAY = 86_400_000;
export const RESORT_TIME_ZONE = 'America/Los_Angeles';
export const HOUR = 3_600_000;

function endpoint(base, path, parameters) {
  return base + '/' + path + '?' + new URLSearchParams(parameters);
}

async function request(url) {
  async function send() {
    return fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(14_000) });
  }
  let response;
  try {
    response = await send();
  } catch (error) {
    if (!url.startsWith(DEPTH_URL) || !['TypeError', 'TimeoutError'].includes(error.name)) throw error;
    response = await send();
  }
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const value = await response.json();
  if (value?.error) throw new Error(value.error.message);
  return value;
}

async function depthMetadata() {
  const data = await request(endpoint(DEPTH_URL, '2/query', {
    where: 'category=1',
    outFields: 'objectid,idp_validtime,lowps',
    returnGeometry: 'false',
    f: 'json',
  }));
  const records = data.features ?? [];
  if (records.length !== 1 || !Number.isFinite(records[0].attributes.idp_validtime)) {
    throw new Error('NOAA snow depth timestamp is unavailable');
  }
  return records[0].attributes;
}

function depthGrid(bounds, extent, step) {
  const [west, south, east, north] = bounds;
  const [x, y] = [extent.xmin, extent.ymax];
  const cells = [];
  for (let row = Math.floor((y - north) / step); row < Math.ceil((y - south) / step); row++) {
    for (let col = Math.floor((west - x) / step); col < Math.ceil((east - x) / step); col++) {
      const left = x + col * step, top = y - row * step;
      cells.push({
        lon: left + step / 2, lat: top - step / 2,
        bounds: [left, top - step, left + step, top], depth: null,
      });
    }
  }
  return cells;
}

const geometryKey = (lon, lat) => lon.toFixed(6) + ',' + lat.toFixed(6);

async function readDepthCells(cells, bounds, sourceId) {
  const byPosition = new Map(cells.map(cell => [geometryKey(cell.lon, cell.lat), cell]));
  const geometry = JSON.stringify({
    points: cells.map(cell => geometryKey(cell.lon, cell.lat).split(',').map(Number)),
    spatialReference: { wkid: 4326 },
  });
  const data = await request(endpoint(DEPTH_URL, 'identify', {
    geometry, geometryType: 'esriGeometryMultipoint',
    sr: 4326, layers: 'all:3', tolerance: 0, mapExtent: bounds.join(','),
    imageDisplay: '1000,800,96', returnGeometry: 'true', f: 'json',
  }));
  for (const item of data.results ?? []) {
    const { attributes, geometry: point } = item;
    if (item.layerId !== 3 || Number(attributes?.objectid) !== sourceId ||
        !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) continue;
    const cell = byPosition.get(geometryKey(point.x, point.y));
    const raw = attributes['Service Pixel Value'];
    const depth = typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : NaN;
    if (cell && Number.isFinite(depth) && depth >= 0) cell.depth = depth;
  }
}

export async function fetchSnowDepth(bounds) {
  const [source, layer] = await Promise.all([
    depthMetadata(), request(endpoint(DEPTH_URL, '3', { f: 'json' })),
  ]);
  const extent = layer.extent;
  const step = source.lowps;
  if (!extent || !Number.isFinite(extent.xmin) || !Number.isFinite(extent.ymax) ||
      extent.spatialReference?.wkid !== 4269 || !(step > .008 && step < .009)) {
    throw new Error('Unsupported NOAA snow depth grid');
  }
  const cells = depthGrid(bounds, extent, step);
  const requests = [];
  for (let offset = 0; offset < cells.length; offset += 30) {
    requests.push(readDepthCells(cells.slice(offset, offset + 30), bounds, source.objectid));
  }
  const results = await Promise.allSettled(requests);
  if (!cells.some(cell => cell.depth !== null)) {
    throw new Error('NOAA returned no matching snow depth cells');
  }
  const after = await depthMetadata();
  if (source.objectid !== after.objectid || source.idp_validtime !== after.idp_validtime) {
    throw new Error('NOAA is updating the analysis. Try again in a moment.');
  }
  return {
    cells, sourceId: source.objectid, validAt: source.idp_validtime, retrievedAt: Date.now(),
    units: 'm', partial: results.some(result => result.status === 'rejected'),
  };
}

// Each display tile represents a single terrain sample at its center.
function forecastGrid(bounds, elevationAt) {
  const [west, south, east, north] = bounds;
  const lonScale = 111_320 * Math.cos((north + south) / 2 * Math.PI / 180);
  const columns = Math.ceil((east - west) * lonScale / 2000);
  const rows = Math.ceil((north - south) * 111_000 / 2000);
  const dx = (east - west) / columns;
  const dy = (north - south) / rows;
  return Array.from({ length: rows * columns }, (_, index) => {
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
}

async function requestForecast(cells, parameters) {
  const coordinates = key => cells.map(cell => cell[key]).join(',');
  const params = new URLSearchParams({
    latitude: coordinates('lat'), longitude: coordinates('lon'), elevation: coordinates('elevation'),
    ...parameters,
  });
  const result = await request(FORECAST_URL + '?' + params);
  const data = Array.isArray(result) ? result : [result];
  if (data.length !== cells.length) throw new Error('Forecast samples could not be matched to the map');
  return data;
}

function matchesSample(row, cell, maxOffset) {
  return row?.elevation === cell.elevation &&
    Number.isFinite(row.latitude) && Number.isFinite(row.longitude) &&
    Math.abs(row.latitude - cell.lat) <= maxOffset && Math.abs(row.longitude - cell.lon) <= maxOffset;
}

export async function fetchNewSnow(bounds, elevationAt) {
  const cells = forecastGrid(bounds, elevationAt);
  const data = await requestForecast(cells, {
    models: FORECAST_MODEL, hourly: 'snowfall', forecast_hours: '73',
    timeformat: 'unixtime', timezone: 'GMT',
  });
  const retrievedAt = Date.now();
  const endTimes = new Set();
  data.forEach((row, index) => {
    const cell = cells[index];
    cell.snowfallByEnd = new Map();
    // Avoid associating the wrong terrain elevation or grid region with a sample.
    if (row?.hourly_units?.snowfall !== 'cm' || row.hourly_units.time !== 'unixtime' ||
        !matchesSample(row, cell, .08)) return;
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

export async function fetchSnowOutlook(bounds, elevationAt) {
  const cells = forecastGrid(bounds, elevationAt);
  const data = await requestForecast(cells, {
    models: OUTLOOK_MODEL, daily: 'snowfall_sum', forecast_days: '15', timezone: RESORT_TIME_ZONE,
  });
  const retrievedAt = Date.now();
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: RESORT_TIME_ZONE }).format(retrievedAt);
  const todayUTC = Date.parse(today);
  const dates = Array.from({ length: 14 }, (_, index) =>
    new Date(todayUTC + DAY * (index + 1)).toISOString().slice(0, 10));
  data.forEach((row, index) => {
    const cell = cells[index];
    cell.snowfallByDate = new Map();
    if (row?.daily_units?.snowfall_sum !== 'cm' || row.daily_units.time !== 'iso8601' ||
        row.timezone !== RESORT_TIME_ZONE || !matchesSample(row, cell, .25)) return;
    cell.gridLatitude = row.latitude;
    cell.gridLongitude = row.longitude;
    for (const [i, date] of (row.daily?.time ?? []).entries()) {
      const amount = row.daily.snowfall_sum?.[i];
      if (dates.includes(date) && Number.isFinite(amount) && amount >= 0) {
        cell.snowfallByDate.set(date, amount / 100);
      }
    }
  });
  if (!cells.some(cell => cell.snowfallByDate.size)) throw new Error('GFS daily snowfall is unavailable');
  return {
    provider: 'Open-Meteo', model: OUTLOOK_MODEL, initializedAt: null, units: 'm',
    cells, dates, retrievedAt,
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
