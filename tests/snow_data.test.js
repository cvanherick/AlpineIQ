import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchNewSnow, fetchSnowDepth, fetchSnowOutlook, FORECAST_MODEL, HOUR, totalSnow } from '../frontend/snow-data.js';
import { buildSnowScale, depthColor } from '../frontend/snow-scale.js';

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

test('numeric depth cells match returned coordinates even when results are reordered or absent', async t => {
  let sampled;
  t.mock.method(globalThis, 'fetch', async url => {
    const endpoint = new URL(url);
    if (endpoint.pathname.endsWith('/query')) {
      return Response.json({ features: [{ attributes: {
        objectid: 5, idp_validtime: 1797422400000, lowps: 1 / 120,
      } }] });
    }
    if (endpoint.pathname.endsWith('/3')) {
      return Response.json({ extent: {
        xmin: -120.02, ymax: 39.015, spatialReference: { wkid: 4269 },
      } });
    }
    sampled = JSON.parse(endpoint.searchParams.get('geometry')).points;
    assert.equal(endpoint.searchParams.get('geometryType'), 'esriGeometryMultipoint');
    const row = ([x, y], value, objectid = 5) => ({
      layerId: 3, geometry: { x, y }, attributes: { objectid, 'Service Pixel Value': value },
    });
    return Response.json({ results: [row(sampled[1], '0'), row(sampled[0], '0.42'), row(sampled[2], '3', 4)] });
  });
  const data = await fetchSnowDepth([-120.01, 39, -119.99, 39.01]);
  assert.deepEqual(data.cells.slice(0, 3).map(cell => cell.depth), [.42, 0, null]);
});

test('two-week GFS outlook uses complete Pacific calendar days and preserves missing totals', async t => {
  t.mock.method(Date, 'now', () => Date.UTC(2026, 11, 17, 3));
  t.mock.method(globalThis, 'fetch', async url => {
    const params = new URL(url).searchParams;
    assert.equal(params.get('models'), 'gfs_global');
    assert.equal(params.get('forecast_days'), '15');
    assert.equal(params.get('timezone'), 'America/Los_Angeles');
    return Response.json({
      latitude: 39.004, longitude: -120.004, elevation: 2100, timezone: 'America/Los_Angeles',
      daily_units: { time: 'iso8601', snowfall_sum: 'cm' },
      daily: { time: ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-30'],
        snowfall_sum: [12, 0, null, 20] },
    });
  });
  const data = await fetchSnowOutlook([-120.01, 39, -120, 39.01], () => 2100);
  const [cell] = data.cells;
  assert.equal(data.dates.length, 14);
  assert.equal(data.dates[0], '2026-12-17');
  assert.equal(data.dates.at(-1), '2026-12-30');
  assert.equal(cell.snowfallByDate.has('2026-12-16'), false);
  assert.equal(cell.snowfallByDate.get('2026-12-17'), 0);
  assert.equal(cell.snowfallByDate.has('2026-12-18'), false);
  assert.equal(cell.snowfallByDate.get(data.dates.at(-1)), .2);
});

test('the snow scale uses only valid cells over the resort', () => {
  const cells = [
    { bounds: [0, 0, 1, 1], depth: 0 },
    { bounds: [0, 0, 1, 1], depth: null },
    { bounds: [0, 0, 1, 1], depth: .3 },
    { bounds: [0, 0, 1, 1], depth: .55 },
    { bounds: [2, 2, 3, 3], depth: 2 },
  ];
  const scale = buildSnowScale(cells, cell => cell.depth, [0, 0, 1, 1]);
  assert.deepEqual(scale.range, [0, .55]);
  assert.notEqual(scale.color(0), scale.color(.55));
  assert.equal(scale.color(.55), scale.color(2));
  assert.deepEqual(buildSnowScale(cells.slice(0, 2), cell => cell.depth, [0, 0, 1, 1]).range, [0, 0]);
  assert.equal(buildSnowScale(cells.slice(1, 2), cell => cell.depth, [0, 0, 1, 1]).range, null);
});


test('depth colors vary smoothly and clamp to the resort scale', () => {
  const range = [.2, .8];
  assert.equal(depthColor(range, .1), depthColor(range, .2));
  assert.notEqual(depthColor(range, .31), depthColor(range, .32));
  assert.equal(depthColor(range, 2), depthColor(range, .8));
});
