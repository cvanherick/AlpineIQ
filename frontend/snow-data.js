const DEPTH_URL = 'https://mapservices.weather.noaa.gov/raster/rest/services/snow/NOHRSC_Snow_Analysis/MapServer';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
export const FORECAST_MODEL = 'ncep_rrfs_conus';
export const OUTLOOK_MODEL = 'gfs_global';
export const DEPTH_FORECAST_DAYS = 14;
export const DAY = 86_400_000;
export const RESORT_TIME_ZONE = 'America/Los_Angeles';
export const HOUR = 3_600_000;

export const MAP_MODELS = {
  ncep_rrfs_conus: {
    id: 'ncep_rrfs_conus',
    label: 'NOAA RRFS',
    shortLabel: 'RRFS · 3 km',
    resolution: '~3 km native grid',
    horizonLabel: '72h',
    maxOffset: 0.08,
    forecastHours: 73,
    horizons: [
      { id: '24h', label: '24h', type: 'hours', value: 24 },
      { id: '48h', label: '48h', type: 'hours', value: 48 },
      { id: '72h', label: '72h', type: 'hours', value: 72 },
    ],
  },
  ncep_nbm_conus: {
    id: 'ncep_nbm_conus',
    label: 'NOAA NBM',
    shortLabel: 'NBM · 2.5 km',
    resolution: '~2.5 km blend',
    horizonLabel: '10d',
    maxOffset: 0.08,
    forecastDays: 11,
    horizons: [
      { id: '24h', label: '24h', type: 'hours', value: 24 },
      { id: '48h', label: '48h', type: 'hours', value: 48 },
      { id: '72h', label: '72h', type: 'hours', value: 72 },
      { id: '5d', label: '5d', type: 'days', value: 5 },
      { id: '7d', label: '7d', type: 'days', value: 7 },
      { id: '10d', label: '10d', type: 'days', value: 10 },
    ],
  },
  gfs_global: {
    id: 'gfs_global',
    label: 'NOAA GFS',
    shortLabel: 'NOAA GFS',
    resolution: '0.11°/0.25° global grid',
    horizonLabel: '14d',
    maxOffset: 0.25,
    forecastDays: 15,
    horizons: [
      { id: '24h', label: '24h', type: 'hours', value: 24 },
      { id: '48h', label: '48h', type: 'hours', value: 48 },
      { id: '72h', label: '72h', type: 'hours', value: 72 },
      { id: '7d', label: '7d', type: 'days', value: 7 },
      { id: '14d', label: '14d', type: 'days', value: 14 },
    ],
  },
  ecmwf_ifs025: {
    id: 'ecmwf_ifs025',
    label: 'ECMWF IFS',
    shortLabel: 'ECMWF · 0.25°',
    resolution: '0.25° (~25 km) + DEM downscale',
    horizonLabel: '14d',
    maxOffset: 0.25,
    forecastDays: 15,
    horizons: [
      { id: '24h', label: '24h', type: 'hours', value: 24 },
      { id: '48h', label: '48h', type: 'hours', value: 48 },
      { id: '72h', label: '72h', type: 'hours', value: 72 },
      { id: '7d', label: '7d', type: 'days', value: 7 },
      { id: '14d', label: '14d', type: 'days', value: 14 },
    ],
  },
};

const HOURLY_FIELDS = [
  'snowfall',
  'precipitation',
  'temperature_2m',
  'wind_speed_10m',
  'wind_gusts_10m',
  'wind_direction_10m',
  'freezing_level_height',
  'cloud_cover',
].join(',');

const DAILY_FIELDS = [
  'snowfall_sum',
  'precipitation_sum',
  'temperature_2m_min',
  'temperature_2m_max',
  'wind_speed_10m_max',
].join(',');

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
  if (value?.error) throw new Error(value.error.message || value.reason || 'Provider error');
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
export function forecastGrid(bounds, elevationAt, spacingM = 2000) {
  const [west, south, east, north] = bounds;
  const lonScale = 111_320 * Math.cos((north + south) / 2 * Math.PI / 180);
  const columns = Math.ceil((east - west) * lonScale / spacingM);
  const rows = Math.ceil((north - south) * 111_000 / spacingM);
  const dx = (east - west) / columns;
  const dy = (north - south) / rows;
  const cells = Array.from({ length: rows * columns }, (_, index) => {
    const col = index % columns;
    const row = Math.floor(index / columns);
    const x = west + col * dx;
    const y = south + row * dy;
    const lon = Number((x + dx / 2).toFixed(5));
    const lat = Number((y + dy / 2).toFixed(5));
    return {
      col, row,
      bounds: [x, y, x + dx, y + dy],
      lon, lat,
      elevation: Math.round(elevationAt(lon, lat)),
    };
  });
  cells.grid = { columns, rows, west, south, east, north, dx, dy };
  return cells;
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

function matchesGridPoint(row, cell, maxOffset) {
  return Number.isFinite(row?.latitude) && Number.isFinite(row?.longitude) &&
    Math.abs(row.latitude - cell.lat) <= maxOffset && Math.abs(row.longitude - cell.lon) <= maxOffset;
}

function matchesSample(row, cell, maxOffset) {
  return row?.elevation === cell.elevation && matchesGridPoint(row, cell, maxOffset);
}

export async function fetchProjectedDepth(bounds) {
  const cells = forecastGrid(bounds, () => 0, 8_000);
  const rows = await requestForecast(cells.map(cell => ({ ...cell, elevation: 'nan' })), {
    models: OUTLOOK_MODEL,
    hourly: 'snow_depth',
    forecast_hours: String(DEPTH_FORECAST_DAYS * 24 + 1),
    timeformat: 'unixtime',
    timezone: 'GMT',
    cell_selection: 'nearest',
  });
  const retrievedAt = Date.now();
  const firstHour = rows.find(row => row?.hourly_units?.time === 'unixtime' &&
    row.hourly_units.snow_depth === 'm' && Number.isFinite(row.hourly?.time?.[0]))?.hourly.time[0];
  if (!Number.isFinite(firstHour)) throw new Error('NOAA GFS snow depth times are unavailable');
  const validTimes = Array.from({ length: DEPTH_FORECAST_DAYS }, (_, i) => firstHour * 1000 + (i + 1) * DAY);
  const wanted = new Set(validTimes);
  rows.forEach((row, index) => {
    const cell = cells[index];
    cell.depthByTime = new Map();
    if (row?.hourly_units?.time !== 'unixtime' || row.hourly_units.snow_depth !== 'm' ||
        !matchesGridPoint(row, cell, MAP_MODELS[OUTLOOK_MODEL].maxOffset)) return;
    cell.gridLatitude = row.latitude;
    cell.gridLongitude = row.longitude;
    cell.elevation = row.elevation;
    row.hourly?.time?.forEach((second, i) => {
      const depth = row.hourly.snow_depth?.[i];
      if (Number.isFinite(second) && wanted.has(second * 1000) && Number.isFinite(depth) && depth >= 0) {
        cell.depthByTime.set(second * 1000, depth);
      }
    });
  });
  if (!cells.some(cell => cell.depthByTime.size)) throw new Error('NOAA GFS snow depth is unavailable');
  return { cells, grid: cells.grid, validTimes, retrievedAt, provider: 'Open-Meteo', model: OUTLOOK_MODEL, units: 'm' };
}

function timeWithOffsetMs(value, offsetSeconds) {
  if (typeof value === 'number') return Number.isFinite(value) ? value * 1000 : NaN;
  if (typeof value !== 'string') return NaN;
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return Date.parse(value);
  if (!Number.isFinite(offsetSeconds)) return NaN;
  const totalMinutes = Math.trunc(Number(offsetSeconds) / 60);
  const sign = totalMinutes < 0 ? '-' : '+';
  const absolute = Math.abs(totalMinutes);
  const hours = String(Math.floor(absolute / 60)).padStart(2, '0');
  const minutes = String(absolute % 60).padStart(2, '0');
  return Date.parse(`${value}${sign}${hours}:${minutes}`);
}

function initCellMaps(cell) {
  cell.snowfallByEnd = new Map();
  cell.precipByEnd = new Map();
  cell.tempByEnd = new Map();
  cell.windByEnd = new Map();
  cell.gustByEnd = new Map();
  cell.windDirByEnd = new Map();
  cell.freezeByEnd = new Map();
  cell.cloudByEnd = new Map();
  cell.snowfallByDate = new Map();
  cell.precipByDate = new Map();
  cell.tempMinByDate = new Map();
  cell.tempMaxByDate = new Map();
  cell.windMaxByDate = new Map();
}

function parseHourlyVariables(row, cell, retrievedAt, endTimes) {
  if (!row?.hourly_units || !Array.isArray(row.hourly?.time)) return;
  const firstFuture = Math.floor(retrievedAt / HOUR) * HOUR + HOUR;
  const offsetSeconds = row.utc_offset_seconds;
  const snowUnit = row.hourly_units?.snowfall;
  const precipUnit = row.hourly_units?.precipitation;
  const tempUnit = row.hourly_units?.temperature_2m;
  const windUnit = row.hourly_units?.wind_speed_10m;
  const gustUnit = row.hourly_units?.wind_gusts_10m;
  const freezeUnit = row.hourly_units?.freezing_level_height;

  const convertWind = (value, unit) => {
    if (!Number.isFinite(value) || value < 0) return null;
    if (unit === 'km/h') return value / 3.6;
    if (unit === 'mp/h' || unit === 'mph') return value * 0.44704;
    if (unit === 'kn') return value * 0.514444;
    return unit === 'm/s' ? value : null;
  };

  row.hourly.time.forEach((rawTime, i) => {
    const timeMs = row.hourly_units?.time === 'unixtime' && typeof rawTime === 'number'
      ? rawTime * 1000
      : timeWithOffsetMs(rawTime, offsetSeconds);
    if (!Number.isFinite(timeMs)) return;

    const snow = row.hourly.snowfall?.[i];
    if (snowUnit === 'cm' && Number.isFinite(snow) && snow >= 0) {
      cell.snowfallByEnd.set(timeMs, snow / 100);

    }

    const precip = row.hourly.precipitation?.[i];
    if ((precipUnit === 'mm') && Number.isFinite(precip) && precip >= 0) {
      cell.precipByEnd.set(timeMs, precip);
    }

    const temp = row.hourly.temperature_2m?.[i];
    if ((tempUnit === '°C') && Number.isFinite(temp)) {
      cell.tempByEnd.set(timeMs, temp);
    }

    const wind = convertWind(row.hourly.wind_speed_10m?.[i], windUnit);
    if (wind !== null) cell.windByEnd.set(timeMs, wind);

    const gust = convertWind(row.hourly.wind_gusts_10m?.[i], gustUnit);
    if (gust !== null) cell.gustByEnd.set(timeMs, gust);

    const dir = row.hourly.wind_direction_10m?.[i];
    if (row.hourly_units.wind_direction_10m === '°' && Number.isFinite(dir)) cell.windDirByEnd.set(timeMs, ((dir % 360) + 360) % 360);

    const freeze = row.hourly.freezing_level_height?.[i];
    if ((freezeUnit === 'm') && Number.isFinite(freeze)) {
      cell.freezeByEnd.set(timeMs, freeze);
    }

    const cloud = row.hourly.cloud_cover?.[i];
    if (row.hourly_units.cloud_cover === '%' && Number.isFinite(cloud) && cloud >= 0 && cloud <= 100) {
      cell.cloudByEnd.set(timeMs, cloud);
    }
    if (timeMs >= firstFuture && [
      cell.snowfallByEnd, cell.precipByEnd, cell.tempByEnd,
      cell.windByEnd, cell.freezeByEnd, cell.cloudByEnd,
    ].some(values => values.has(timeMs))) endTimes.add(timeMs);
  });
}

function parseDailyVariables(row, cell, dates) {
  if (!row?.daily || row?.daily_units?.snowfall_sum !== 'cm' || row?.daily_units?.time !== 'iso8601') return;
  const windUnit = row.daily_units?.wind_speed_10m_max;
  const convertWind = (value) => {
    if (!Number.isFinite(value) || value < 0) return null;
    if (windUnit === 'km/h') return value / 3.6;
    if (windUnit === 'mp/h' || windUnit === 'mph') return value * 0.44704;
    if (windUnit === 'kn') return value * 0.514444;
    return windUnit === 'm/s' ? value : null;
  };
  for (const [i, date] of (row.daily.time ?? []).entries()) {
    if (!dates.includes(date)) continue;
    const snow = row.daily.snowfall_sum?.[i];
    if (Number.isFinite(snow) && snow >= 0) cell.snowfallByDate.set(date, snow / 100);

    const precip = row.daily.precipitation_sum?.[i];
    if (row.daily_units.precipitation_sum === 'mm' && Number.isFinite(precip) && precip >= 0) cell.precipByDate.set(date, precip);

    const tmin = row.daily.temperature_2m_min?.[i];
    if (row.daily_units.temperature_2m_min === '°C' && Number.isFinite(tmin)) cell.tempMinByDate.set(date, tmin);

    const tmax = row.daily.temperature_2m_max?.[i];
    if (row.daily_units.temperature_2m_max === '°C' && Number.isFinite(tmax)) cell.tempMaxByDate.set(date, tmax);

    const wmax = convertWind(row.daily.wind_speed_10m_max?.[i]);
    if (wmax !== null) cell.windMaxByDate.set(date, wmax);
  }
}

function locationSamples(points) {
  return points.map(point => ({
    ...point, lat: point.latitude, lon: point.longitude, elevation: Math.round(point.elevation_m),
  }));
}

export async function fetchNewSnow(bounds, elevationAt, points = []) {
  const cells = forecastGrid(bounds, elevationAt);
  const locations = locationSamples(points);
  const samples = [...cells, ...locations];
  const data = await requestForecast(samples, {
    models: FORECAST_MODEL,
    hourly: HOURLY_FIELDS,
    forecast_hours: '73',
    temperature_unit: 'celsius',
    wind_speed_unit: 'ms',
    precipitation_unit: 'mm',
    timeformat: 'unixtime',
    timezone: 'GMT',
  });
  const retrievedAt = Date.now();
  const endTimes = new Set();
  data.forEach((row, index) => {
    const cell = samples[index];
    initCellMaps(cell);
    // Avoid associating the wrong terrain elevation or grid region with a sample.
    if (row?.hourly_units?.snowfall !== 'cm' || row.hourly_units.time !== 'unixtime' ||
        !matchesSample(row, cell, .08)) return;
    cell.gridLatitude = row.latitude;
    cell.gridLongitude = row.longitude;
    parseHourlyVariables(row, cell, retrievedAt, endTimes);
  });
  if (!endTimes.size) throw new Error('RRFS hourly forecast is unavailable');
  return {
    provider: 'Open-Meteo', model: FORECAST_MODEL, initializedAt: null, units: 'm',
    grid: cells.grid, cells, locations, endTimes: [...endTimes].sort((a, b) => a - b), dates: [], retrievedAt,
  };
}

export async function fetchSnowOutlook(bounds, elevationAt, modelId = OUTLOOK_MODEL, timeZone = RESORT_TIME_ZONE, points = []) {
  if (!Object.hasOwn(MAP_MODELS, modelId)) throw new Error('Unsupported forecast model');
  const modelMeta = MAP_MODELS[modelId];
  const forecastDays = modelMeta.forecastDays || 15;
  const maxOffset = modelMeta.maxOffset || .25;
  const cells = forecastGrid(bounds, elevationAt);
  const locations = locationSamples(points);
  const samples = [...cells, ...locations];
  const data = await requestForecast(samples, {
    models: modelId,
    hourly: HOURLY_FIELDS,
    daily: DAILY_FIELDS,
    forecast_days: String(forecastDays),
    temperature_unit: 'celsius',
    wind_speed_unit: 'ms',
    precipitation_unit: 'mm',
    timezone: timeZone,
  });
  const retrievedAt = Date.now();
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone }).format(retrievedAt);
  const todayUTC = Date.parse(today);
  const completeDayCount = Math.max(1, forecastDays - 1);
  const dates = Array.from({ length: completeDayCount }, (_, index) =>
    new Date(todayUTC + DAY * (index + 1)).toISOString().slice(0, 10));
  const endTimes = new Set();

  data.forEach((row, index) => {
    const cell = samples[index];
    initCellMaps(cell);
    if (row?.timezone !== timeZone || !matchesSample(row, cell, maxOffset)) return;
    cell.gridLatitude = row.latitude;
    cell.gridLongitude = row.longitude;
    parseDailyVariables(row, cell, dates);
    parseHourlyVariables(row, cell, retrievedAt, endTimes);
  });
  if (!endTimes.size && !samples.some(cell => cell.snowfallByDate.size || cell.precipByDate.size)) {
    throw new Error(`${modelMeta.label} forecast is unavailable`);
  }
  return {
    provider: 'Open-Meteo', model: modelId, initializedAt: null, units: 'm',
    grid: cells.grid, cells, locations, dates, endTimes: [...endTimes].sort((a, b) => a - b), retrievedAt, timeZone,
  };
}

export async function fetchMapForecast(modelId, bounds, elevationAt, timeZone = RESORT_TIME_ZONE, points = []) {
  if (modelId === FORECAST_MODEL) return fetchNewSnow(bounds, elevationAt, points);
  return fetchSnowOutlook(bounds, elevationAt, modelId, timeZone, points);
}

export async function fetchSpotComparison(lon, lat, elevationM, timeZone = RESORT_TIME_ZONE) {
  const point = { lon: Number(lon.toFixed(5)), lat: Number(lat.toFixed(5)), elevation: Math.round(elevationM) };
  const modelIds = Object.keys(MAP_MODELS);
  const entries = await Promise.all(modelIds.map(async (modelId) => {
    const meta = MAP_MODELS[modelId];
    try {
      const isHourlyOnly = modelId === FORECAST_MODEL;
      const params = isHourlyOnly
        ? {
          models: modelId, hourly: HOURLY_FIELDS, forecast_hours: '73',
          temperature_unit: 'celsius', wind_speed_unit: 'ms', precipitation_unit: 'mm',
          timeformat: 'unixtime', timezone: 'GMT',
        }
        : {
          models: modelId, hourly: HOURLY_FIELDS, daily: DAILY_FIELDS,
          forecast_days: String(meta.forecastDays),
          temperature_unit: 'celsius', wind_speed_unit: 'ms', precipitation_unit: 'mm',
          timezone: timeZone,
        };
      const [row] = await requestForecast([point], params);
      if (!matchesSample(row, point, meta.maxOffset) || (!isHourlyOnly && row.timezone !== timeZone)) {
        return { id: modelId, label: meta.label, resolution: meta.resolution, available: false, error: 'Grid mismatch' };
      }
      const retrievedAt = Date.now();
      const cell = { ...point };
      initCellMaps(cell);
      const endTimesSet = new Set();
      parseHourlyVariables(row, cell, retrievedAt, endTimesSet);
      const endTimes = [...endTimesSet].sort((a, b) => a - b);

      let dates = [];
      if (!isHourlyOnly) {
        const today = new Intl.DateTimeFormat('sv-SE', { timeZone }).format(retrievedAt);
        const todayUTC = Date.parse(today);
        dates = Array.from({ length: Math.max(1, meta.forecastDays - 1) }, (_, i) =>
          new Date(todayUTC + DAY * (i + 1)).toISOString().slice(0, 10));
        parseDailyVariables(row, cell, dates);
      }

      if (!cell.snowfallByEnd.size && !cell.snowfallByDate.size) {
        return { id: modelId, label: meta.label, available: false, error: 'No snowfall data' };
      }
      const hoursStart = Math.floor(retrievedAt / HOUR) * HOUR;
      const snowForHours = h => totalSnow(cell, hoursStart + h * HOUR, h);
      const snowForDays = d => dates.length >= d ? totalDailySnow(cell, dates, d) : null;
      const precip72 = totalMapRange(cell.precipByEnd, hoursStart + 72 * HOUR, 72);
      const gusts72 = endTimes.slice(0, 72).map(t => cell.gustByEnd.get(t)).filter(Number.isFinite);
      const freezes72 = endTimes.slice(0, 72).map(t => cell.freezeByEnd.get(t)).filter(Number.isFinite);

      return {
        id: modelId,
        label: meta.label,
        shortLabel: meta.shortLabel,
        resolution: meta.resolution,
        horizonLabel: meta.horizonLabel,
        available: true,
        retrievedAt,
        snow24h: snowForHours(24),
        snow48h: snowForHours(48),
        snow72h: snowForHours(72),
        snow7d: snowForDays(7),
        snow10d: snowForDays(10),
        snow14d: snowForDays(14),
        precip72Mm: precip72,
        peakGust72Ms: gusts72.length ? Math.max(...gusts72) : null,
        freezeRange72M: freezes72.length ? [Math.min(...freezes72), Math.max(...freezes72)] : null,
      };
    } catch (error) {
      return {
        id: modelId,
        label: meta.label,
        shortLabel: meta.shortLabel,
        resolution: meta.resolution,
        horizonLabel: meta.horizonLabel,
        available: false,
        error: error?.message || 'Unavailable',
      };
    }
  }));
  return entries;
}

export function totalMapRange(map, end, hours) {
  if (!map || !Number.isFinite(end) || hours <= 0) return null;
  let total = 0;
  for (let elapsed = 0; elapsed < hours * HOUR; elapsed += HOUR) {
    const value = map.get(end - elapsed);
    if (value === undefined || !Number.isFinite(value)) return null;
    total += value;
  }
  return total;
}

export function totalSnow(cell, end, hours) {
  return totalMapRange(cell?.snowfallByEnd, end, hours);
}

export function totalDailyMapRange(map, dates, daysCount) {
  if (!map || !Array.isArray(dates) || dates.length < daysCount || daysCount <= 0) return null;
  let total = 0;
  for (let i = 0; i < daysCount; i++) {
    const value = map.get(dates[i]);
    if (value === undefined || !Number.isFinite(value)) return null;
    total += value;
  }
  return total;
}

export function totalDailySnow(cell, dates, daysCount) {
  return totalDailyMapRange(cell?.snowfallByDate, dates, daysCount);
}

export function snowLiquidRatio(snowfallM, precipMm) {
  if (!Number.isFinite(snowfallM) || !Number.isFinite(precipMm) || precipMm < 0.25 || snowfallM <= 0) {
    return null;
  }
  return (snowfallM * 1000) / precipMm;
}

export function elevationBandCells(cells, resortBounds) {
  if (!Array.isArray(cells) || !cells.length) return null;
  const overlapping = cells.filter(cell => {
    const [w, s, e, n] = cell.bounds;
    return w < resortBounds[2] && e > resortBounds[0] && s < resortBounds[3] && n > resortBounds[1];
  });
  const pool = (overlapping.length ? overlapping : cells)
    .filter(cell => Number.isFinite(cell.elevation))
    .slice()
    .sort((a, b) => a.elevation - b.elevation);
  if (!pool.length) return null;
  return {
    low: pool[0],
    mid: pool[Math.floor((pool.length - 1) / 2)],
    peak: pool[pool.length - 1],
  };
}
