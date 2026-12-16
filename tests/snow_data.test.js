import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchNewSnow, FORECAST_MODEL, HOUR, totalSnow } from '../frontend/snow-data.js';

test('hourly RRFS data preserves sample elevations and keeps zeros and gaps distinct', async t => {
  const start = Date.UTC(2026, 11, 16, 19);
  t.mock.method(Date, 'now', () => start + 15 * 60_000);
  t.mock.method(globalThis, 'fetch', async url => {
    const params = new URL(url).searchParams;
    assert.equal(params.get('models'), FORECAST_MODEL);
    assert.equal(params.get('elevation'), '2100');
    assert.equal(params.get('timeformat'), 'unixtime');
    return new Response(JSON.stringify({
      latitude: 39.004, longitude: -120.004, elevation: 2100,
      hourly_units: { time: 'unixtime', snowfall: 'cm' },
      hourly: {
        time: [1, 2, 3].map(i => (start + i * HOUR) / 1000),
        snowfall: [0, 2, null],
      },
    }));
  });
  const forecast = await fetchNewSnow([-120.01, 39, -120, 39.01], () => 2099.6);
  const [cell] = forecast.cells;
  assert.equal(cell.elevation, 2100);
  assert.equal(cell.gridLongitude, -120.004);
  assert.equal(totalSnow(cell, start + HOUR, 1), 0);
  assert.equal(totalSnow(cell, start + 2 * HOUR, 2), .02);
  assert.equal(totalSnow(cell, start + 3 * HOUR, 2), null);
  assert.equal(totalSnow(cell, start + 2 * HOUR, 3), null);
});

test('hourly forecast rejects mismatched terrain samples', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    latitude: 39, longitude: -120, elevation: 9999,
    hourly_units: { time: 'unixtime', snowfall: 'cm' },
    hourly: { time: [Math.ceil(Date.now() / 1000 + 3600)], snowfall: [2] },
  })));
  await assert.rejects(
    fetchNewSnow([-120.01, 39, -120, 39.01], () => 2100), /unavailable/,
  );
});
