import test from 'node:test';
import assert from 'node:assert/strict';
import {
  elevationBandCells,
  fetchMapForecast,
  fetchNewSnow,
  fetchPointSnowfall,
  fetchProjectedDepth,
  fetchSnowDepth,
  fetchSnowOutlook,
  fetchSpotComparison,
  FORECAST_MODEL,
  forecastGrid,
  HOUR,
  TERRAIN_MODEL,
  snowLiquidRatio,
  totalDailySnow,
  totalSnow,
} from '../frontend/snow-data.js';
import { overlayStops, buildSnowScale, depthColor, freezingLevelRgba, overlayRgba } from '../frontend/snow-scale.js';
import { timelineFrames } from '../frontend/snow-timeline.js';
import { chooseSnowLevelFrame, projectSnowLevel, snowLevelAt } from '../frontend/snow-level.js';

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

test('named forecast points have their own values and stay separate from map cells', async t => {
  const start = Date.UTC(2026, 11, 16, 19);
  t.mock.method(Date, 'now', () => start);
  const points = [
    { id: 'base', resort: 'test', latitude: 39.0031, longitude: -120.0041, elevation_m: 1925.2 },
    { id: 'mid', resort: 'test', latitude: 39.0042, longitude: -120.0052, elevation_m: 2210 },
    { id: 'summit', resort: 'test', latitude: 39.0073, longitude: -120.0013, elevation_m: 2650 },
  ];
  t.mock.method(globalThis, 'fetch', async url => {
    const params = new URL(url).searchParams;
    assert.equal(params.get('elevation'), '2100,1925,2210,2650');
    assert.equal(params.get('latitude'), '39.005,39.0031,39.0042,39.0073');
    return Response.json(params.get('elevation').split(',').map((elevation, index) => ({
      latitude: 39.004,
      longitude: -120.004,
      elevation: index === 2 ? 9999 : Number(elevation),
      hourly_units: { time: 'unixtime', snowfall: 'cm' },
      hourly: { time: [(start + HOUR) / 1000], snowfall: [index + 1] },
    })));
  });
  const forecast = await fetchNewSnow([-120.01, 39, -120, 39.01], () => 2100, points);
  assert.equal(forecast.cells.length, 1);
  assert.deepEqual(forecast.locations.map(site => site.id), ['base', 'mid', 'summit']);
  assert.deepEqual(forecast.locations.map(site => totalSnow(site, start + HOUR, 1)), [.02, null, .04]);
});

test('resort sampling is denser for the regional models and the Wasatch fits one batch', () => {
  const small = [-120.29, 39.125, -120.216, 39.21];
  const wide = [-111.682, 40.538, -111.418, 40.686];
  const elevation = () => 2400;
  assert.ok(forecastGrid(small, elevation, 1250, 120).length > forecastGrid(small, elevation).length);
  const cells = forecastGrid(wide, elevation, 1250, 120);
  assert.ok(cells.length <= 120);
  assert.equal(cells.length, cells.grid.columns * cells.grid.rows);
  assert.equal(cells[0].bounds[0], wide[0]);
  assert.equal(cells.at(-1).bounds[3], wide[3]);
});

test('a tapped slope requests only snowfall for the selected coordinates and elevation', async t => {
  const retrievedAt = Date.UTC(2026, 11, 17, 4);
  t.mock.method(Date, 'now', () => retrievedAt);
  t.mock.method(globalThis, 'fetch', async url => {
    const params = new URL(url).searchParams;
    assert.equal(params.get('models'), TERRAIN_MODEL);
    assert.equal(params.get('latitude'), '39.16673');
    assert.equal(params.get('longitude'), '-120.24175');
    assert.equal(params.get('elevation'), '2468');
    assert.equal(params.get('cell_selection'), 'nearest');
    assert.equal(params.get('hourly'), 'snowfall');
    assert.equal(params.get('daily'), 'snowfall_sum');
    return Response.json({
      latitude: 39.169,
      longitude: -120.248,
      elevation: 2468,
      timezone: 'America/Los_Angeles',
      daily_units: { time: 'iso8601', snowfall_sum: 'cm' },
      daily: { time: ['2026-12-17', '2026-12-18', '2026-12-19'], snowfall_sum: [8, null, 0] },
    });
  });
  const forecast = await fetchPointSnowfall(TERRAIN_MODEL, -120.24175, 39.16673, 2468.1);
  assert.equal(forecast.retrievedAt, retrievedAt);
  assert.equal(forecast.cell.gridLongitude, -120.248);
  assert.equal(forecast.cell.snowfallByDate.get('2026-12-17'), .08);
  assert.equal(forecast.cell.snowfallByDate.has('2026-12-18'), false);
  assert.equal(forecast.cell.snowfallByDate.get('2026-12-19'), 0);
});

test('the Tahoe forecast collects terrain elevations and snow levels in one denser request', async t => {
  const retrievedAt = Date.UTC(2026, 11, 16, 18);
  const validAt = retrievedAt + HOUR;
  t.mock.method(Date, 'now', () => retrievedAt);
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    requests++;
    const params = new URL(url).searchParams;
    assert.equal(params.get('models'), TERRAIN_MODEL);
    assert.match(params.get('hourly'), /snowfall_height/);
    const latitude = params.get('latitude').split(',').map(Number);
    const longitude = params.get('longitude').split(',').map(Number);
    const elevation = params.get('elevation').split(',').map(Number);
    return Response.json(latitude.map((lat, i) => ({
      latitude: lat, longitude: longitude[i], elevation: elevation[i], timezone: 'America/Los_Angeles',
      hourly_units: { time: 'unixtime', snowfall: 'cm', precipitation: 'mm', snowfall_height: 'm' },
      hourly: { time: [validAt / 1000], snowfall: [1], precipitation: [2], snowfall_height: [2200] },
    })));
  });
  const bounds = [-120.47, 38.62, -119.82, 39.4];
  const terrain = (_lon, lat) => lat > 39 ? 2300 : 1800;
  const data = await fetchMapForecast(TERRAIN_MODEL, bounds, terrain, 'America/Los_Angeles', [],
    { overview: true, snowLevel: true });
  assert.equal(requests, 1);
  assert.ok(data.cells.length > 230 && data.cells.length <= 260);
  assert.ok(data.cells.every(cell => cell.elevation === terrain(cell.lon, cell.lat)));
  assert.equal(snowLevelAt(data.cells[0], validAt), 2200);
});

test('GFS projected depth keeps physical depth and missing days distinct through day 14', async t => {
  const start = Date.UTC(2026, 11, 16, 19);
  const time = [0, 24, 48, 336].map(hour => (start + hour * HOUR) / 1000);
  t.mock.method(globalThis, 'fetch', async url => {
    const params = new URL(url).searchParams;
    assert.equal(params.get('models'), 'gfs_global');
    assert.equal(params.get('hourly'), 'snow_depth');
    assert.equal(params.get('forecast_hours'), '337');
    assert.equal(params.get('elevation'), 'nan');
    assert.equal(params.get('cell_selection'), 'nearest');
    return Response.json({
      latitude: 39.005, longitude: -120.005, elevation: 1800,
      hourly_units: { time: 'unixtime', snow_depth: 'm' },
      hourly: { time, snow_depth: [1.2, 0, null, 0.35] },
    });
  });
  const depth = await fetchProjectedDepth([-120.01, 39, -120, 39.01]);
  assert.equal(depth.validTimes.length, 14);
  assert.equal(depth.validTimes.at(-1), start + 336 * HOUR);
  assert.equal(depth.cells[0].depthByTime.get(depth.validTimes[0]), 0);
  assert.equal(depth.cells[0].depthByTime.has(depth.validTimes[1]), false);
  assert.equal(depth.cells[0].depthByTime.get(depth.validTimes.at(-1)), .35);
});

test('the Palisades request retains native NBM snow level separately from snowfall amounts', async t => {
  const start = Date.UTC(2026, 11, 16, 19);
  const valid = start + HOUR;
  t.mock.method(Date, 'now', () => start);
  t.mock.method(globalThis, 'fetch', async url => {
    const fields = new URL(url).searchParams.get('hourly').split(',');
    assert.ok(fields.includes('snowfall_height'));
    return Response.json({
      latitude: 39.005, longitude: -120.005, elevation: 2400, timezone: 'America/Los_Angeles',
      hourly_units: { time: 'unixtime', snowfall: 'cm', snowfall_height: 'm', precipitation: 'mm' },
      hourly: { time: [valid / 1000], snowfall: [2], snowfall_height: [2200], precipitation: [3] },
    });
  });
  const data = await fetchMapForecast(TERRAIN_MODEL, [-120.01, 39, -120, 39.01], () => 2400,
    'America/Los_Angeles', [], { snowLevel: true });
  assert.equal(snowLevelAt(data.cells[0], valid), 2200);
  assert.equal(totalSnow(data.cells[0], valid, 1), .02);
});

test('projecting snow level distinguishes elevations and leaves dry areas blank', () => {
  const wet = Date.UTC(2026, 11, 16, 19);
  const dry = wet - HOUR;
  const cells = [
    { bounds: [-1, 0, 0, 1], snowLevelByEnd: new Map([[dry, 1800], [wet, 2000]]), precipByEnd: new Map([[dry, 0], [wet, 2]]) },
    { bounds: [0, 0, 1, 1], snowLevelByEnd: new Map([[wet, 1800]]), precipByEnd: new Map([[wet, 0]]) },
  ];
  const data = { endTimes: [dry, wet], cells, grid: { columns: 2, rows: 1, west: -1, south: 0, east: 1, north: 1 } };
  assert.equal(chooseSnowLevelFrame(data, [-1, 0, 1, 1], () => true), wet);
  assert.equal(chooseSnowLevelFrame(data, [-1, 0, 1, 1], time => time === dry), undefined);
  assert.deepEqual([...projectSnowLevel(data, wet, 4, 2, (_lon, lat) => lat > .5 ? 2300 : 1900)],
    [2, 2, 0, 0, 1, 1, 0, 0]);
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

test('regional depth samples a bounded number of original NOAA pixel centers', async t => {
  const step = 1 / 120;
  const west = -120.47;
  const north = 39.4;
  let batches = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    const endpoint = new URL(url);
    if (endpoint.pathname.endsWith('/query')) {
      return Response.json({ features: [{ attributes: {
        objectid: 5, idp_validtime: 1797422400000, lowps: step,
      } }] });
    }
    if (endpoint.pathname.endsWith('/3')) {
      return Response.json({ extent: { xmin: west, ymax: north, spatialReference: { wkid: 4269 } } });
    }
    batches++;
    const { points } = JSON.parse(endpoint.searchParams.get('geometry'));
    assert.ok(points.length <= 72);
    return Response.json({ results: points.map(([x, y]) => ({
      layerId: 3, geometry: { x, y }, attributes: { objectid: 5, 'Service Pixel Value': '0.42' },
    })) });
  });
  const { cells, partial } = await fetchSnowDepth([west, 38.62, -119.82, north], { targetCells: 2000 });
  assert.ok(batches <= 28);
  assert.ok(cells.length >= 1800);
  assert.ok(Math.abs(cells[0].bounds[2] - cells[0].bounds[0] - step * 2) < 1e-6);
  assert.equal(partial, false);
  for (const { lon, lat, depth } of cells) {
    assert.ok(Math.abs((lon - west) / step % 1 - .5) < 1e-6);
    assert.ok(Math.abs((north - lat) / step % 1 - .5) < 1e-6);
    assert.equal(depth, .42);
  }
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
    { bounds: [0, 0, 1, 1], depth: 0, gridLatitude: 39, gridLongitude: -120 },
    { bounds: [0, 0, 1, 1], depth: null, gridLatitude: 37, gridLongitude: -120 },
    { bounds: [0, 0, 1, 1], depth: .3, gridLatitude: 39, gridLongitude: -120 },
    { bounds: [0, 0, 1, 1], depth: .55, gridLatitude: 40, gridLongitude: -120 },
    { bounds: [2, 2, 3, 3], depth: 2, gridLatitude: 41, gridLongitude: -120 },
  ];
  const scale = buildSnowScale(cells, cell => cell.depth, [0, 0, 1, 1]);
  assert.deepEqual(scale.range, [0, .55]);
  assert.equal(scale.sourceCount, 2);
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

test('multi-model map forecast parses extended weather variables and guards incomplete totals', async t => {
  t.mock.method(Date, 'now', () => Date.UTC(2026, 11, 16, 18, 10));
  t.mock.method(globalThis, 'fetch', async url => {
    const params = new URL(url).searchParams;
    assert.equal(params.get('models'), 'ncep_nbm_conus');
    assert.equal(params.get('forecast_days'), '11');
    assert.equal(params.get('wind_speed_unit'), 'ms');
    return Response.json({
      latitude: 39.004,
      longitude: -120.004,
      elevation: 2200,
      timezone: 'America/Los_Angeles',
      utc_offset_seconds: -28800,
      hourly_units: {
        time: 'iso8601',
        snowfall: 'cm',
        precipitation: 'mm',
        temperature_2m: '°C',
        wind_speed_10m: 'm/s',
        wind_gusts_10m: 'm/s',
        freezing_level_height: 'm',
        wind_direction_10m: '°',
        cloud_cover: '%',
      },
      hourly: {
        time: ['2026-12-16T11:00', '2026-12-16T12:00'],
        snowfall: [1.5, 2.5],
        precipitation: [2.0, 2.0],
        temperature_2m: [-2.0, -3.0],
        wind_speed_10m: [6.0, 8.0],
        wind_gusts_10m: [11.0, 14.0],
        wind_direction_10m: [250, 260],
        freezing_level_height: [2050, 1950],
        cloud_cover: [90, 100],
      },
      daily_units: { time: 'iso8601', snowfall_sum: 'cm', precipitation_sum: 'mm' },
      daily: {
        time: ['2026-12-17', '2026-12-18'],
        snowfall_sum: [10, 15],
        precipitation_sum: [12, 18],
      },
    });
  });

  const data = await fetchMapForecast('ncep_nbm_conus', [-120.01, 39, -120, 39.01], () => 2200);
  const [cell] = data.cells;
  assert.equal(data.endTimes.length, 2);
  assert.equal(totalSnow(cell, data.endTimes[1], 2), 0.04);
  assert.equal(data.dates.length, 10);
  assert.equal(data.dates.at(-1), '2026-12-26');
  assert.equal(totalDailySnow(cell, data.dates, 2), 0.25);
  assert.equal(totalDailySnow(cell, data.dates, 5), null);
  assert.equal(cell.freezeByEnd.get(data.endTimes[0]), 2050);
  assert.equal(cell.cloudByEnd.get(data.endTimes[1]), 100);
  assert.equal(snowLiquidRatio(0.04, 4.0), 10);
  assert.equal(snowLiquidRatio(0.04, 0.1), null);
});

test('elevationBandCells selects low, mid, and peak samples over the resort extent', () => {
  const cells = [
    { bounds: [0, 0, 1, 1], elevation: 1900 },
    { bounds: [0, 0, 1, 1], elevation: 2300 },
    { bounds: [0, 0, 1, 1], elevation: 2700 },
    { bounds: [5, 5, 6, 6], elevation: 3200 },
  ];
  const bands = elevationBandCells(cells, [0, 0, 1, 1]);
  assert.equal(bands.low.elevation, 1900);
  assert.equal(bands.mid.elevation, 2300);
  assert.equal(bands.peak.elevation, 2700);
});

test('fetchSpotComparison preserves explicit model errors alongside available models', async t => {
  t.mock.method(Date, 'now', () => Date.UTC(2026, 11, 16, 22));
  t.mock.method(globalThis, 'fetch', async url => {
    const params = new URL(url).searchParams;
    const model = params.get('models');
    if (model === 'ecmwf_ifs025') return new Response('{}', { status: 503 });
    if (model === 'ncep_rrfs_conus') {
      return Response.json({
        latitude: 39.2, longitude: -120.2, elevation: 2400,
        hourly_units: { time: 'unixtime', snowfall: 'cm' },
        hourly: { time: [Math.ceil(Date.now() / 1000 + 3600)], snowfall: [1] },
      });
    }
    return Response.json({
      latitude: 39.2, longitude: -120.2, elevation: 2400,
      timezone: 'America/Los_Angeles', utc_offset_seconds: -28800,
      hourly_units: { time: 'iso8601', snowfall: 'cm' },
      hourly: { time: ['2026-12-16T15:00'], snowfall: [1] },
      daily_units: { time: 'iso8601', snowfall_sum: 'cm' },
      daily: { time: ['2026-12-17'], snowfall_sum: [5] },
    });
  });

  const results = await fetchSpotComparison(-120.2, 39.2, 2400);
  assert.equal(results.length, 4);
  const ecmwf = results.find(r => r.id === 'ecmwf_ifs025');
  assert.equal(ecmwf.available, false);
  assert.match(ecmwf.error, /HTTP 503/);
  const gfs = results.find(r => r.id === 'gfs_global');
  assert.equal(gfs.available, true);
  assert.equal(gfs.snow14d, null);
});

test('freezing level and overlay scales classify warm, transition, and alpine snow zones', () => {
  const cold = freezingLevelRgba(2600, 2000);
  const line = freezingLevelRgba(2010, 2000);
  const warm = freezingLevelRgba(1700, 2000);
  assert.ok(cold[2] > cold[0]);
  assert.ok(line[0] > 200 && line[1] > 180);
  assert.ok(warm[0] > warm[2]);
  assert.equal(freezingLevelRgba(2000, null), null);
  assert.equal(overlayRgba('snow', null), null);
  assert.ok(overlayRgba('snow', 0.3)[3] > overlayRgba('snow', 0)[3]);
});


test('timeline keeps missing hours fixed and respects the selected window and step', () => {
  const start = Date.UTC(2026, 11, 16, 19);
  const data = {
    retrievedAt: start + 1000,
    endTimes: [start + 2 * HOUR, start + 3 * HOUR, start + 4 * HOUR, start + 6 * HOUR],
    dates: ['2026-12-17', '2026-12-18', '2026-12-19'],
  };
  const hours = { type: 'hours', value: 4 };
  const days = { type: 'days', value: 2 };
  assert.deepEqual(timelineFrames(data, hours, { mode: 'window', stepHours: 1 }),
    [1, 2, 3, 4].map(n => start + n * HOUR));
  assert.deepEqual(timelineFrames(data, hours, { mode: 'step', stepHours: 3 }),
    [3, 4].map(n => start + n * HOUR));
  assert.deepEqual(timelineFrames(data, days, { mode: 'step', stepHours: 1 }), data.dates.slice(0, 2));
});

test('snowfall gradient follows the resort range and handles a dry forecast', () => {
  const range = [.25, .7];
  const stops = overlayStops('snow', range);
  assert.equal(stops[0].at, .25);
  assert.ok(Math.abs(stops.at(-1).at - .7) < 1e-12);
  assert.notDeepEqual(overlayRgba('snow', .25, range), overlayRgba('snow', .7, range));
  assert.deepEqual(overlayRgba('snow', 0, range), overlayRgba('snow', 0, [0, 0]));
  assert.equal(overlayStops('snow', [0, 0]).length, 1);
});
