import assert from 'node:assert/strict';
import test from 'node:test';
import { buildOpenMeteoUrl, fetchStaticForecast, fetchResortRegistry } from '../frontend/api.js';

const locations = [
  { id: 'base', name: 'Base', latitude: 39.1, longitude: -120.1, elevation_m: 1900 },
  { id: 'mid', name: 'Mid', latitude: 39.2, longitude: -120.2, elevation_m: 2400 },
];
const resort = { slug: 'palisades-tahoe', name: 'Palisades Tahoe', forecast_available: true, locations };

function providerRow(overrides = {}) {
  return {
    latitude: 39.1,
    longitude: -120.1,
    elevation: 1900,
    timezone: 'America/Los_Angeles',
    utc_offset_seconds: -28800,
    hourly: {
      time: ['2026-12-15T10:00'],
      temperature_2m: [-2],
      snowfall: [2],
      precipitation: [1.5],
    },
    daily: {
      time: ['2026-12-15'],
      snowfall_sum: [4],
      precipitation_sum: [3],
    },
    ...overrides,
  };
}

function responseFor(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => payload };
}

test('builds an explicit named-model Open-Meteo request', () => {
  const url = new URL(buildOpenMeteoUrl(locations, 'gfs_global'));
  assert.equal(url.searchParams.get('models'), 'gfs_global');
  assert.equal(url.searchParams.get('forecast_days'), '15');
  assert.equal(url.searchParams.get('timezone'), 'America/Los_Angeles');
  assert.equal(url.searchParams.get('latitude'), '39.1,39.2');
  assert.match(url.searchParams.get('hourly'), /snowfall/);
  assert.doesNotMatch(url.search, /best_match/);
  const utahRequest = new URL(buildOpenMeteoUrl(locations, 'ncep_nbm_conus', 'America/Denver'));
  assert.equal(utahRequest.searchParams.get('forecast_days'), '11');
  assert.equal(utahRequest.searchParams.get('timezone'), 'America/Denver');
  assert.equal(new URL(buildOpenMeteoUrl(locations, 'ncep_rrfs_conus')).searchParams.get('forecast_days'), '3');
  assert.throws(() => buildOpenMeteoUrl(locations, 'unknown'), /Unsupported model/);
});

test('loads the static registry from the repository base path', async () => {
  const originalDocument = globalThis.document;
  globalThis.document = { baseURI: 'https://cvanherick.github.io/AlpineIQ/' };
  try {
    let requestedUrl;
    const payload = { resorts: [{ slug: 'palisades-tahoe' }] };
    const resorts = await fetchResortRegistry({
      staticMode: true,
      fetchImpl: async (url) => {
        requestedUrl = String(url);
        return responseFor(payload);
      },
    });
    assert.equal(new URL(requestedUrl).pathname, '/AlpineIQ/data/resorts.json');
    assert.deepEqual(resorts, payload.resorts);
  } finally {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  }
});

test('normalizes snowfall, timestamps, and missing variables in static mode', async () => {
  const requests = [];
  const forecast = await fetchStaticForecast(resort, ['gfs_global'], {
    now: () => Date.parse('2026-12-15T12:00:00Z'),
    cache: new Map(),
    fetchImpl: async (url) => {
      requests.push(String(url));
      return responseFor([providerRow(), providerRow({ latitude: 39.2, longitude: -120.2 })]);
    },
  });

  assert.equal(requests.length, 1);
  assert.equal(forecast.locations.length, 2);
  assert.equal(forecast.locations[0].models[0].hourly[0].snowfall_mm, 20);
  assert.equal(forecast.locations[0].models[0].daily[0].snowfall_mm, 40);
  assert.equal(forecast.locations[0].models[0].hourly[0].temperature_c, -2);
  assert.equal(forecast.locations[0].models[0].hourly[0].wind_speed_m_s, null);
  assert.equal(forecast.locations[0].models[0].hourly[0].time, '2026-12-15T10:00-08:00');
  assert.equal(forecast.cache.gfs_global.status, 'refreshed');
  assert.equal(forecast.archive_status, 'not_available');
});

test('model failure stays explicit while another named model succeeds', async () => {
  const forecast = await fetchStaticForecast(resort, ['gfs_global', 'ecmwf_ifs025'], {
    now: () => Date.parse('2026-12-15T12:00:00Z'),
    cache: new Map(),
    fetchImpl: async (url) => {
      const model = new URL(url).searchParams.get('models');
      if (model === 'ecmwf_ifs025') return responseFor({ error: 'temporarily unavailable' }, 503);
      return responseFor([providerRow(), providerRow()]);
    },
  });
  const models = forecast.locations[0].models;
  assert.equal(models[0].id, 'gfs_global');
  assert.equal(models[0].available, true);
  assert.equal(models[1].id, 'ecmwf_ifs025');
  assert.equal(models[1].available, false);
  assert.match(models[1].error, /HTTP 503/);
});

test('serves expired browser cache with a stale warning when refresh fails', async () => {
  const cache = new Map();
  let now = Date.parse('2026-12-15T12:00:00Z');
  const success = async () => responseFor([providerRow(), providerRow()]);
  await fetchStaticForecast(resort, ['gfs_global'], { now: () => now, cache, fetchImpl: success });
  now += 16 * 60 * 1000;

  const stale = await fetchStaticForecast(resort, ['gfs_global'], {
    now: () => now,
    cache,
    fetchImpl: async () => responseFor({}, 503),
  });
  assert.equal(stale.cache.gfs_global.status, 'stale_fallback');
  assert.equal(stale.locations[0].models[0].available, true);
  assert.match(stale.locations[0].models[0].error, /serving cached data/);
});
