const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast';
const FORECAST_TIMEZONE = 'America/Los_Angeles';
const CACHE_TTL_MS = 15 * 60 * 1000;
const HOURLY_VARIABLES = [
  'temperature_2m',
  'apparent_temperature',
  'precipitation',
  'snowfall',
  'wind_speed_10m',
  'wind_direction_10m',
  'wind_gusts_10m',
  'relative_humidity_2m',
  'cloud_cover',
  'freezing_level_height',
  'precipitation_probability',
];
const DAILY_VARIABLES = [
  'snowfall_sum',
  'precipitation_sum',
  'temperature_2m_min',
  'temperature_2m_max',
  'wind_speed_10m_max',
  'precipitation_probability_max',
];
const MODEL_LABELS = {
  gfs_global: 'NOAA GFS Global',
  ecmwf_ifs025: 'ECMWF IFS 0.25°',
  ncep_nbm_conus: 'NOAA NBM 2.5 km',
  ncep_rrfs_conus: 'NOAA RRFS 3 km',
};
const MODEL_FORECAST_DAYS = {
  gfs_global: '15',
  ecmwf_ifs025: '15',
  ncep_nbm_conus: '11',
  ncep_rrfs_conus: '3',
};
const responseCache = new Map();

function asFiniteNumber(series, index) {
  if (!Array.isArray(series) || index >= series.length || series[index] === null || series[index] === undefined) {
    return null;
  }
  const value = Number(series[index]);
  return Number.isFinite(value) ? value : null;
}

function timeWithOffset(value, offsetSeconds) {
  if (typeof value !== 'string' || /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return value;
  const totalMinutes = Math.trunc(Number(offsetSeconds || 0) / 60);
  const sign = totalMinutes < 0 ? '-' : '+';
  const absolute = Math.abs(totalMinutes);
  const hours = String(Math.floor(absolute / 60)).padStart(2, '0');
  const minutes = String(absolute % 60).padStart(2, '0');
  return `${value}${sign}${hours}:${minutes}`;
}

function normalizePoint(raw, location, modelId, retrievedAt, error = null) {
  const hourlySource = raw?.hourly && typeof raw.hourly === 'object' ? raw.hourly : {};
  const dailySource = raw?.daily && typeof raw.daily === 'object' ? raw.daily : {};
  const hourlyTimes = Array.isArray(hourlySource.time) ? hourlySource.time : [];
  const dailyTimes = Array.isArray(dailySource.time) ? dailySource.time : [];
  const issueTime = Date.parse(retrievedAt);
  const offsetSeconds = raw?.utc_offset_seconds;

  const hourly = hourlyTimes.map((validTime, index) => {
    const time = timeWithOffset(validTime, offsetSeconds);
    const validTimeMs = Date.parse(time);
    return {
      time,
      lead_hours_from_retrieval: Number.isFinite(validTimeMs) && Number.isFinite(issueTime)
        ? Math.round(((validTimeMs - issueTime) / 3600000) * 1e6) / 1e6
        : null,
      temperature_c: asFiniteNumber(hourlySource.temperature_2m, index),
      apparent_temperature_c: asFiniteNumber(hourlySource.apparent_temperature, index),
      precipitation_mm: asFiniteNumber(hourlySource.precipitation, index),
      snowfall_mm: (() => {
        const centimeters = asFiniteNumber(hourlySource.snowfall, index);
        return centimeters === null ? null : Math.round(centimeters * 10000) / 1000;
      })(),
      wind_speed_m_s: asFiniteNumber(hourlySource.wind_speed_10m, index),
      wind_direction_deg: asFiniteNumber(hourlySource.wind_direction_10m, index),
      wind_gusts_m_s: asFiniteNumber(hourlySource.wind_gusts_10m, index),
      humidity_pct: asFiniteNumber(hourlySource.relative_humidity_2m, index),
      cloud_cover_pct: asFiniteNumber(hourlySource.cloud_cover, index),
      freezing_level_m: asFiniteNumber(hourlySource.freezing_level_height, index),
      precipitation_probability_pct: asFiniteNumber(hourlySource.precipitation_probability, index),
    };
  });

  const daily = dailyTimes.map((date, index) => {
    const centimeters = asFiniteNumber(dailySource.snowfall_sum, index);
    return {
      date,
      snowfall_mm: centimeters === null ? null : Math.round(centimeters * 10000) / 1000,
      precipitation_mm: asFiniteNumber(dailySource.precipitation_sum, index),
      temp_min_c: asFiniteNumber(dailySource.temperature_2m_min, index),
      temp_max_c: asFiniteNumber(dailySource.temperature_2m_max, index),
      wind_max_m_s: asFiniteNumber(dailySource.wind_speed_10m_max, index),
      precipitation_probability_pct: asFiniteNumber(dailySource.precipitation_probability_max, index),
    };
  });

  return {
    id: modelId,
    label: MODEL_LABELS[modelId] || modelId,
    available: Boolean(raw),
    error,
    hourly,
    daily,
    timezone: raw?.timezone || FORECAST_TIMEZONE,
    location: {
      id: location.id,
      name: location.name,
      latitude: location.latitude,
      longitude: location.longitude,
      elevation_m: location.elevation_m,
      provider_grid_latitude: raw?.latitude ?? null,
      provider_grid_longitude: raw?.longitude ?? null,
    },
  };
}

export function isGitHubPages() {
  const hostname = globalThis.location?.hostname || '';
  const forceStatic = new URLSearchParams(globalThis.location?.search || '').get('static') === '1';
  return hostname.endsWith('.github.io') || forceStatic;
}

export async function fetchResortRegistry({ staticMode = isGitHubPages(), fetchImpl = globalThis.fetch } = {}) {
  const relativePath = staticMode ? 'data/resorts.json?v=2026-12-18' : 'api/resorts';
  const response = await fetchImpl(new URL(relativePath, globalThis.document.baseURI), {
    cache: 'no-cache',
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Resort registry returned HTTP ${response.status}.`);
  const payload = await response.json();
  const resorts = Array.isArray(payload) ? payload : payload.resorts;
  if (!Array.isArray(resorts) || !resorts.length) throw new Error('The resort registry returned no resorts.');
  return resorts;
}

export function buildOpenMeteoUrl(locations, modelId, timeZone = FORECAST_TIMEZONE) {
  if (!Object.hasOwn(MODEL_LABELS, modelId)) throw new Error(`Unsupported model identifier: ${modelId}`);
  if (!Array.isArray(locations) || !locations.length) throw new Error('No forecast locations are configured.');
  const params = new URLSearchParams({
    latitude: locations.map((location) => location.latitude).join(','),
    longitude: locations.map((location) => location.longitude).join(','),
    elevation: locations.map((location) => location.elevation_m).join(','),
    hourly: HOURLY_VARIABLES.join(','),
    daily: DAILY_VARIABLES.join(','),
    models: modelId,
    forecast_days: MODEL_FORECAST_DAYS[modelId] || '15',
    timezone: timeZone,
    temperature_unit: 'celsius',
    wind_speed_unit: 'ms',
    precipitation_unit: 'mm',
    timeformat: 'iso8601',
  });
  return `${OPEN_METEO_URL}?${params.toString()}`;
}

async function requestModel(locations, modelId, fetchImpl, timeZone) {
  const response = await fetchImpl(buildOpenMeteoUrl(locations, modelId, timeZone), {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Open-Meteo returned HTTP ${response.status}.`);
  const payload = await response.json();
  const rows = Array.isArray(payload) ? payload : [payload];
  if (rows.length !== locations.length || rows.some((row) => !row || typeof row !== 'object')) {
    throw new Error(`Open-Meteo returned ${rows.length} locations for ${locations.length} requested points.`);
  }
  return rows;
}

export async function fetchStaticForecast(
  resort,
  models,
  { fetchImpl = globalThis.fetch, now = () => Date.now(), cache = responseCache } = {},
) {
  const locations = Array.isArray(resort?.locations) ? resort.locations : [];
  const requestedModels = [...new Set(models || [])];
  if (!locations.length) throw new Error('This resort has no verified forecast points.');
  if (!requestedModels.length) throw new Error('Select at least one forecast model.');

  const requestedAt = new Date(now()).toISOString();
  const timeZone = resort.timezone || FORECAST_TIMEZONE;
  const outcomes = await Promise.all(requestedModels.map(async (modelId) => {
    if (!Object.hasOwn(MODEL_LABELS, modelId)) {
      return { modelId, rows: null, error: `Unsupported model identifier: ${modelId}`, cacheInfo: { status: 'unavailable' } };
    }

    const cacheKey = `${resort.slug}:${timeZone}:${modelId}:${locations.map((point) => `${point.latitude},${point.longitude},${point.elevation_m}`).join(';')}`;
    const cached = cache.get(cacheKey);
    const ageMs = cached ? Math.max(0, now() - cached.storedAt) : null;
    if (cached && ageMs < CACHE_TTL_MS) {
      return {
        modelId,
        rows: cached.rows,
        retrievedAt: cached.retrievedAt,
        cacheInfo: { status: 'hit', data_retrieved_at: cached.retrievedAt, age_seconds: Math.floor(ageMs / 1000) },
      };
    }

    try {
      const rows = await requestModel(locations, modelId, fetchImpl, timeZone);
      const retrievedAt = new Date(now()).toISOString();
      cache.set(cacheKey, { rows, retrievedAt, storedAt: now() });
      return {
        modelId,
        rows,
        retrievedAt,
        cacheInfo: { status: 'refreshed', data_retrieved_at: retrievedAt, age_seconds: 0 },
      };
    } catch (error) {
      if (cached) {
        return {
          modelId,
          rows: cached.rows,
          retrievedAt: cached.retrievedAt,
          error: `Refresh failed; serving cached data. ${error?.message || error}`,
          cacheInfo: {
            status: 'stale_fallback',
            data_retrieved_at: cached.retrievedAt,
            age_seconds: Math.floor(ageMs / 1000),
            refresh_error: error?.message || String(error),
          },
        };
      }
      return {
        modelId,
        rows: null,
        error: error?.message || String(error),
        cacheInfo: { status: 'unavailable', data_retrieved_at: null, age_seconds: null },
      };
    }
  }));

  const byModel = new Map(outcomes.map((outcome) => [outcome.modelId, outcome]));
  const locationsResult = locations.map((location, index) => ({
    ...location,
    models: outcomes.map((outcome) => {
      if (!outcome.rows) {
        return {
          id: outcome.modelId,
          label: MODEL_LABELS[outcome.modelId] || outcome.modelId,
          available: false,
          error: outcome.error || 'Unavailable',
          hourly: [],
          daily: [],
        };
      }
      const normalized = normalizePoint(outcome.rows[index], location, outcome.modelId, outcome.retrievedAt, outcome.error);
      if (outcome.error) normalized.error = outcome.error;
      return normalized;
    }),
  }));
  const retrievedTimes = outcomes.map((item) => item.retrievedAt).filter(Boolean).sort();
  const anyAvailable = outcomes.some((item) => item.rows);

  return {
    resort,
    source: {
      name: 'Open-Meteo',
      url: 'https://open-meteo.com/en/docs',
      license: 'CC BY 4.0; attribution required; free API use is non-commercial',
      license_url: 'https://creativecommons.org/licenses/by/4.0/',
      attribution: 'Weather data by Open-Meteo, licensed under CC BY 4.0.',
      modifications: 'AlpineIQ converts provider snowfall depth from centimetres to millimetres and selects the requested forecast points; forecast values remain provider output.',
    },
    retrieved_at: retrievedTimes.at(-1) || null,
    requested_at: requestedAt,
    cache: Object.fromEntries(outcomes.map((item) => [item.modelId, item.cacheInfo])),
    archive_status: 'not_available',
    archive_error: 'Static GitHub Pages hosting has no server-side forecast archive.',
    model_initialized_at: null,
    model_initialization_note: 'The Forecast API does not expose exact upstream model initialization timestamps.',
    lead_time_note: 'lead_hours_from_retrieval is elapsed time from AlpineIQ data retrieval, not upstream model lead time.',
    timezone: timeZone,
    forecast_days: 15,
    method_note: 'Named model output with provider statistical elevation downscaling. Elevation and location estimates have not been validated at trail scale.',
    locations: locationsResult,
    no_data: !anyAvailable,
  };
}

export async function fetchForecastData(slug, resort, models, { staticMode = isGitHubPages(), fetchImpl = globalThis.fetch } = {}) {
  if (staticMode) return fetchStaticForecast(resort, models, { fetchImpl });
  const params = new URLSearchParams({ models: models.join(',') });
  const url = new URL(`api/resorts/${encodeURIComponent(slug)}/forecast?${params.toString()}`, globalThis.document.baseURI);
  const response = await fetchImpl(url, { headers: { Accept: 'application/json' } });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.detail || `Forecast API returned HTTP ${response.status}.`);
  return data;
}
