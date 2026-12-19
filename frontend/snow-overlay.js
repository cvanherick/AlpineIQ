import {
  DAY,
  DEPTH_FORECAST_DAYS,
  FORECAST_MODEL,
  HOUR,
  MAP_MODELS,
  OUTLOOK_MODEL,
  TERRAIN_HORIZON,
  TERRAIN_MODEL,
  RESORT_TIME_ZONE,
  fetchMapForecast,
  fetchPointSnowfall,
  fetchProjectedDepth,
  fetchSnowDepth,
  fetchSpotComparison,
  snowLiquidRatio,
  totalDailyMapRange,
  totalDailySnow,
  totalMapRange,
  totalSnow,
} from './snow-data.js';
import {
  buildSnowScale,
  depthColor,
  freezingLevelRgba,
  overlayRgba,
  overlayStops,
  rgbaString,
} from './snow-scale.js';
import { fetchRadarContext, fetchSatelliteContext } from './snow-context.js';
import { chooseSnowLevelFrame, projectSnowLevel, snowLevelAt } from './snow-level.js';
import { firstForecastHour, timelineFrames } from './snow-timeline.js';

const DAY_OPTIONS = { weekday: 'short', month: 'short', day: 'numeric' };
const outlookFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...DAY_OPTIONS });
const numFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const intFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const CACHE_TTL_MS = 15 * 60_000;
const RADAR_TTL_MS = 5 * 60_000;
const ELEVATIONS = [
  { id: 'base', label: 'Base' },
  { id: 'mid', label: 'Mid-mountain' },
  { id: 'summit', label: 'Peak' },
];

const LAYER_LABELS = {
  total: 'Total snowfall',
  depth: 'Snow depth',
  freeze: '0°C freezing level vs terrain',
  precip: 'Total precipitation (water equivalent)',
  temp: 'Air temperature (2 m)',
  wind: 'Wind speed & direction',
  cloud: 'Cloud cover',
  terrain: 'Base terrain',
};

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

function compassDir(deg) {
  if (!Number.isFinite(deg)) return '';
  return COMPASS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}

function formatSnow(meters, metric) {
  if (!Number.isFinite(meters)) return '—';
  const val = meters * (metric ? 100 : 1 / 0.0254);
  if (val > 0 && val < 0.05) return '<0.1';
  return numFmt.format(val);
}

function formatPrecip(mm, metric) {
  if (!Number.isFinite(mm)) return '—';
  if (metric) return mm > 0 && mm < 0.05 ? '<0.1 mm' : numFmt.format(mm) + ' mm';
  const inches = mm / 25.4;
  return (inches > 0 && inches < 0.05 ? '<0.05' : numFmt.format(inches)) + ' in';
}

function formatTemp(c, metric) {
  if (!Number.isFinite(c)) return '—';
  return Math.round(metric ? c : c * 9 / 5 + 32) + (metric ? '°C' : '°F');
}

function formatWind(ms, metric) {
  if (!Number.isFinite(ms)) return '—';
  return Math.round(metric ? ms : ms * 2.236936) + (metric ? ' m/s' : ' mph');
}

function formatElev(m, metric) {
  if (!Number.isFinite(m)) return '—';
  return intFmt.format(Math.round(metric ? m : m * 3.28084)) + (metric ? ' m' : ' ft');
}

function normalizeInitialLayer(initial) {
  if (!initial || initial === 'forecast') return 'total';
  if (Object.hasOwn(LAYER_LABELS, initial)) return initial;
  return 'total';
}

export function createSnowOverlay({
  bounds,
  resortBounds,
  overview = false,
  rockUrl,
  timeZone = RESORT_TIME_ZONE,
  elevationAt,
  slopeAt,
  aspectAt,
  terrainDetail = false,
  aspectVisible = () => false,
  toMap,
  redraw,
  resetPoint,
  setSampledPoint,
  useMetric,
  initial,
  initialModel,
  initialHorizon,
  initialDepthDay,
  initialResort,
  resorts,
}) {
  const $ = id => document.getElementById(id);
  const timestampFmt = new Intl.DateTimeFormat('en-US', {
    timeZone, ...DAY_OPTIONS, hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  });
  const dayFmt = new Intl.DateTimeFormat('en-US', { timeZone, ...DAY_OPTIONS });
  const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone });
  const hourFmt = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric' });
  const localHourFmt = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', timeZoneName: 'short' });
  const shortDayHourFmt = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: 'numeric' });

  let active = normalizeInitialLayer(initial);
  let activeModel = Object.hasOwn(MAP_MODELS, initialModel) ? initialModel
    : initialHorizon === '14d' ? OUTLOOK_MODEL : TERRAIN_MODEL;
  let activeHorizon = initialHorizon || (activeModel === TERRAIN_MODEL
    ? TERRAIN_HORIZON : MAP_MODELS[activeModel].horizons.at(-1).id);
  let resortSlug = initialResort;
  let focusedBounds = null;
  let depthDay = Number(initialDepthDay);
  if (!Number.isInteger(depthDay) || depthDay < 0 || depthDay > DEPTH_FORECAST_DAYS) depthDay = 0;
  let timeMode = 'window'; // 'window' | 'cumulative' | 'step'
  let data = null;
  let point = null;
  let pointName = null;
  let pointForecast = null;
  let pointRequestId = 0;
  let scale = null;
  let rasterOverlay = null;
  let snowLevelEnabled = true;
  let snowLevelTime = null;
  let snowLevelRaster = null;
  let requestId = 0;
  let compareRequestId = 0;
  let times = [];
  let end = null;
  let selectedChartFrame = null;
  let weatherError = false;

  const cache = new Map();
  const inFlight = new Map();
  const compareCache = new Map();
  const resortPoints = resorts.flatMap(resort => resort.locations
    .filter(point => ELEVATIONS.some(band => band.id === point.id))
    .map(point => ({ ...point, resort: resort.slug })));
  const $depthDay = $('depth-day');
  $depthDay.append(...Array.from({ length: DEPTH_FORECAST_DAYS }, (_, i) =>
    new Option(`Day ${i + 1} · GFS forecast`, String(i + 1))));
  $depthDay.value = String(depthDay);
  const weatherKey = () => `model:${activeModel}`;
  const currentWeather = () => cache.get(weatherKey());
  const projectedDepth = () => active === 'depth' && depthDay > 0;
  const depthValidAt = () => data?.validTimes?.[depthDay - 1];

  let satellite = null;
  let radar = null;
  let rocks = null;
  let rockHitContext = null;
  let satPromise = null;
  let rockPromise = null;
  let radarPromise = null;
  let contextRequestId = 0;

  const forecastLayerActive = () => !['depth', 'terrain'].includes(active);
  const usesHourlyInstant = () => ['freeze', 'temp', 'wind', 'cloud'].includes(active);
  const showBadges = () => $('opt-badges')?.checked ?? true;
  const showGrid = () => $('opt-grid')?.checked ?? false;
  const satVisible = () => $('ctx-satellite')?.checked ?? false;
  const radarVisible = () => $('ctx-radar')?.checked ?? false;
  const rockVisible = () => $('ctx-rock')?.checked ?? false;

  const snowUnits = () => useMetric() ? 'cm' : 'in';
  const snowWithUnits = meters => Number.isFinite(meters) ? `${formatSnow(meters, useMetric())} ${snowUnits()}` : '—';

  function currentHorizonSpec() {
    const modelMeta = MAP_MODELS[activeModel] || MAP_MODELS[FORECAST_MODEL];
    return modelMeta.horizons.find(h => h.id === activeHorizon)
      || modelMeta.horizons.at(-1);
  }

  function isDailyHorizon() {
    return currentHorizonSpec()?.type === 'days';
  }

  function ensureValidHorizon() {
    const modelMeta = MAP_MODELS[activeModel] || MAP_MODELS[FORECAST_MODEL];
    if (!modelMeta.horizons.some(h => h.id === activeHorizon)) {
      activeHorizon = modelMeta.horizons.at(-1).id;
    }
  }

  function cellAt(lon, lat) {
    return data?.cells.find(({ bounds: [w, s, e, n] }) => w <= lon && lon < e && s <= lat && lat < n) || null;
  }

  function activeSamplePoint() {
    return point || [(resortBounds[0] + resortBounds[2]) / 2, (resortBounds[1] + resortBounds[3]) / 2];
  }

  function activeHourlyTimestamp() {
    if (!data?.endTimes?.length) return null;
    if (usesHourlyInstant() || (!isDailyHorizon() && timeMode !== 'window')) return end ?? null;
    return firstForecastHour(data);
  }

  function windowValueFor(cell, mapKey, dailyKey, horizonSpec, forecast = data) {
    if (!cell || !forecast) return null;
    if (horizonSpec.type === 'hours') {
      const h = horizonSpec.value;
      return totalMapRange(cell[mapKey], firstForecastHour(forecast) + (h - 1) * HOUR, h);
    }
    return totalDailyMapRange(cell[dailyKey], forecast.dates, horizonSpec.value);
  }

  function accumulationValueFor(cell, mapKey, dailyKey) {
    if (!cell || !data) return null;
    if (timeMode === 'window') return windowValueFor(cell, mapKey, dailyKey, currentHorizonSpec());
    if (timeMode === 'cumulative') {
      const idx = Number($('snow-hour').value);
      return isDailyHorizon() ? totalDailyMapRange(cell[dailyKey], data.dates, idx + 1)
        : totalMapRange(cell[mapKey], end, idx + 1);
    }
    return isDailyHorizon() ? cell[dailyKey].get(end) ?? null
      : totalMapRange(cell[mapKey], end, Number($('snow-period').value));
  }

  function valueFor(cell) {
    if (!cell || !data || active === 'terrain') return null;
    if (active === 'depth') return projectedDepth()
      ? cell.depthByTime?.get(depthValidAt()) ?? null
      : cell.depth;

    if (active === 'total') return accumulationValueFor(cell, 'snowfallByEnd', 'snowfallByDate');
    if (active === 'precip') return accumulationValueFor(cell, 'precipByEnd', 'precipByDate');

    const t = activeHourlyTimestamp();
    if (!t) return null;
    if (active === 'freeze') return cell.freezeByEnd?.get(t) ?? null;
    if (active === 'temp') return cell.tempByEnd?.get(t) ?? null;
    if (active === 'wind') return cell.windByEnd?.get(t) ?? null;
    if (active === 'cloud') return cell.cloudByEnd?.get(t) ?? null;
    return null;
  }

  function prepareRockGeometry(features) {
    return features.map(({ kind, paths }) => {
      const path = new Path2D();
      for (const ring of paths) {
        ring.forEach(([lon, lat], index) => {
          const [x, y] = toMap(lon, lat);
          if (index === 0) path.moveTo(x, y);
          else path.lineTo(x, y);
        });
        if (kind === 'bare_rock') path.closePath();
      }
      return { kind, path };
    });
  }

  async function updateContextOverlays() {
    const status = $('context-status');
    const ticket = ++contextRequestId;
    const tasks = [];
    if (satVisible() && !satellite) {
      satPromise ??= fetchSatelliteContext(bounds).then(res => { satellite = res; })
        .finally(() => { satPromise = null; });
      tasks.push(satPromise);
    }
    if (radarVisible() && (!radar?.available || Date.now() - radar.retrievedAt > RADAR_TTL_MS)) {
      radarPromise ??= fetchRadarContext(bounds).then(res => {
        radar?.image?.close();
        radar = res;
      }).finally(() => { radarPromise = null; });
      tasks.push(radarPromise);
    }
    if (rockVisible() && !rocks) {
      rockPromise ??= fetch(rockUrl)
        .then(r => { if (!r.ok) throw new Error('Rock unavailable'); return r.json(); })
        .then(prepareRockGeometry)
        .then(res => { rocks = res; })
        .finally(() => { rockPromise = null; });
      tasks.push(rockPromise);
    }
    if (tasks.length) {
      status.textContent = 'Loading map context…';
      await Promise.allSettled(tasks);
    }
    if (ticket !== contextRequestId) return;

    const notices = [];
    const details = [];
    if (radarVisible()) {
      if (!radar?.available) notices.push('Radar unavailable');
      else if (radar.hasEchoes) details.push(`Radar retrieved ${timestampFmt.format(radar.retrievedAt)}`);
      else notices.push('Radar image blank over this map');
    }
    const imagery = $('satellite-credit');
    imagery.href = 'https://nasa-gibs.github.io/gibs-api-docs/';
    if (satVisible()) {
      if (satellite) {
        imagery.href = 'https://worldview.earthdata.nasa.gov/?l=VIIRS_NOAA20_CorrectedReflectance_TrueColor&t=' + satellite.date;
        details.push(`Satellite imagery from ${satellite.date} UTC`);
      } else {
        notices.push('Satellite imagery unavailable');
      }
    }
    if (rockVisible()) {
      if (!rocks?.length) notices.push('Cliff and rock outlines unavailable');
    }

    status.textContent = notices.join(' · ');
    $('data-overlay-time').textContent = details.join(' · ');
    updateSpotCard();
    redraw();
  }

  function buildDepthImage() {
    const cells = data.cells;
    const valid = cells.filter(cell => Number.isFinite(valueFor(cell)));
    if (!valid.length) return null;
    const west = Math.min(...cells.map(c => c.bounds[0]));
    const north = Math.max(...cells.map(c => c.bounds[3]));
    const [x1, y1, x2, y2] = cells[0].bounds;
    const dx = x2 - x1, dy = y2 - y1;
    const col = c => Math.round((c.bounds[0] - west) / dx);
    const row = c => Math.round((north - c.bounds[3]) / dy);
    const image = document.createElement('canvas');
    image.width = Math.max(...cells.map(col)) + 1;
    image.height = Math.max(...cells.map(row)) + 1;
    const target = image.getContext('2d');
    const clip = new Path2D();
    const depths = valid.map(valueFor);
    const range = scale?.range ?? [Math.min(...depths), Math.max(...depths)];
    for (const cell of valid) {
      target.fillStyle = depthColor(range, valueFor(cell));
      target.fillRect(col(cell), row(cell), 1, 1);
      const [left, top] = toMap(cell.bounds[0], cell.bounds[3]);
      const [right, bottom] = toMap(cell.bounds[2], cell.bounds[1]);
      clip.rect(left, top, right - left, bottom - top);
    }
    const [left, top] = toMap(west, north);
    const [right, bottom] = toMap(west + image.width * dx, north - image.height * dy);
    return { kind: 'depth', image, clip, rect: [left, top, right - left, bottom - top] };
  }

  function buildForecastRaster(kind) {
    if (!data?.grid || !data.cells?.length) return null;
    const { columns, rows, west, south, east, north } = data.grid;
    const image = document.createElement('canvas');
    image.width = columns;
    image.height = rows;
    const target = image.getContext('2d');
    const imgData = target.createImageData(columns, rows);
    const clip = new Path2D();
    let validCount = 0;

    for (const cell of data.cells) {
      const value = valueFor(cell);
      const rgba = overlayRgba(kind, value, scale?.range);
      if (!rgba) continue;
      validCount++;
      const py = rows - 1 - cell.row;
      const offset = (py * columns + cell.col) * 4;
      imgData.data[offset] = rgba[0];
      imgData.data[offset + 1] = rgba[1];
      imgData.data[offset + 2] = rgba[2];
      imgData.data[offset + 3] = rgba[3];
      const [left, top] = toMap(cell.bounds[0], cell.bounds[3]);
      const [right, bottom] = toMap(cell.bounds[2], cell.bounds[1]);
      clip.rect(left, top, right - left, bottom - top);
    }
    if (!validCount) return null;
    target.putImageData(imgData, 0, 0);
    const [left, top] = toMap(west, north);
    const [right, bottom] = toMap(east, south);
    return { kind, image, clip, rect: [left, top, right - left, bottom - top] };
  }

  function snowLevelWindow(time) {
    if (isDailyHorizon()) {
      const date = localDate.format(time - 1);
      if (timeMode === 'step') return date === end;
      const days = timeMode === 'cumulative' ? Number($('snow-hour').value) + 1 : currentHorizonSpec().value;
      return data.dates.slice(0, days).includes(date);
    }
    if (timeMode !== 'window') return time === end;
    return time < firstForecastHour(data) + currentHorizonSpec().value * HOUR;
  }

  function updateSnowLevel() {
    const controls = $('terrain-detail');
    const status = $('snow-level-status');
    controls.hidden = !terrainDetail || !['total', 'depth'].includes(active);
    $('snow-level-toggle').hidden = active !== 'total';
    snowLevelTime = null;
    status.classList.remove('has-line');
    status.textContent = '';
    if (controls.hidden || active !== 'total' || !snowLevelEnabled) return;
    if (activeModel !== TERRAIN_MODEL) {
      status.textContent = `Switch to ${overview ? 'Regional forecast' : 'Resort detail'} for snow level.`;
      return;
    }
    if (!data?.grid) return;
    const time = chooseSnowLevelFrame(data, focusedBounds ?? resortBounds, snowLevelWindow);
    if (!time) {
      status.textContent = 'No reported snow level with precipitation in this window.';
      return;
    }
    snowLevelTime = time;
    status.classList.add('has-line');
    status.textContent = `Snow level · ${timestampFmt.format(time)} · Shaded below`;
    if (snowLevelRaster?.forecast === data && snowLevelRaster.time === time) return;

    const [west, south, east, north] = bounds;
    const [left, top] = toMap(west, north);
    const [right, bottom] = toMap(east, south);
    const width = overview ? 1024 : 512;
    const height = Math.round(width * (bottom - top) / (right - left));
    const zones = projectSnowLevel(data, time, width, height, elevationAt);
    const image = document.createElement('canvas');
    image.width = width;
    image.height = height;
    const ctx = image.getContext('2d');
    const pixels = ctx.createImageData(width, height);
    const outline = [255, 190, 97, 255];
    const shading = [191, 119, 44, overview ? 78 : 115];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (zones[i] !== 1) continue;
        const edge = (x > 0 && zones[i - 1] === 2) || (x + 1 < width && zones[i + 1] === 2) ||
          (y > 0 && zones[i - width] === 2) || (y + 1 < height && zones[i + width] === 2);
        if (edge) pixels.data.set(outline, i * 4);
        else if ((x + y) % 7 < 2) pixels.data.set(shading, i * 4);
      }
    }
    ctx.putImageData(pixels, 0, 0);
    snowLevelRaster = { forecast: data, time, image, rect: [left, top, right - left, bottom - top] };
  }

  function buildFreezeRaster() {
    if (!data?.grid || !data.cells?.length) return null;
    const { columns, rows, west, south, east, north, dx, dy } = data.grid;
    const t = activeHourlyTimestamp();
    if (!t) return null;
    const byCoord = new Map();
    let validCount = 0;
    for (const cell of data.cells) {
      const fl = cell.freezeByEnd?.get(t);
      if (Number.isFinite(fl)) {
        byCoord.set(`${cell.col},${cell.row}`, fl);
        validCount++;
      }
    }
    if (!validCount) return null;

    const fw = 240;
    const lonMid = (north + south) / 2;
    const aspect = ((north - south) * 111_000) / ((east - west) * 111_320 * Math.cos(lonMid * Math.PI / 180));
    const fh = Math.max(80, Math.round(fw * aspect));
    const image = document.createElement('canvas');
    image.width = fw;
    image.height = fh;
    const target = image.getContext('2d');
    const imgData = target.createImageData(fw, fh);

    for (let py = 0; py < fh; py++) {
      const lat = north - (py + 0.5) / fh * (north - south);
      const gy = (lat - south) / dy - 0.5;
      const r0 = Math.max(0, Math.min(rows - 1, Math.floor(gy)));
      const r1 = Math.min(rows - 1, r0 + 1);
      const ty = Math.max(0, Math.min(1, gy - r0));
      const nearestR = Math.max(0, Math.min(rows - 1, Math.floor((lat - south) / dy)));

      for (let px = 0; px < fw; px++) {
        const lon = west + (px + 0.5) / fw * (east - west);
        const nearestC = Math.max(0, Math.min(columns - 1, Math.floor((lon - west) / dx)));
        const exact = byCoord.get(`${nearestC},${nearestR}`);
        if (exact === undefined) continue;

        const gx = (lon - west) / dx - 0.5;
        const c0 = Math.max(0, Math.min(columns - 1, Math.floor(gx)));
        const c1 = Math.min(columns - 1, c0 + 1);
        const tx = Math.max(0, Math.min(1, gx - c0));

        const v00 = byCoord.get(`${c0},${r0}`);
        const v10 = byCoord.get(`${c1},${r0}`);
        const v01 = byCoord.get(`${c0},${r1}`);
        const v11 = byCoord.get(`${c1},${r1}`);
        const freezeM = (v00 !== undefined && v10 !== undefined && v01 !== undefined && v11 !== undefined)
          ? (v00 * (1 - tx) * (1 - ty) + v10 * tx * (1 - ty) + v01 * (1 - tx) * ty + v11 * tx * ty)
          : exact;

        const rgba = freezingLevelRgba(elevationAt(lon, lat), freezeM);
        if (!rgba) continue;
        const idx = (py * fw + px) * 4;
        imgData.data[idx] = rgba[0];
        imgData.data[idx + 1] = rgba[1];
        imgData.data[idx + 2] = rgba[2];
        imgData.data[idx + 3] = rgba[3];
      }
    }
    target.putImageData(imgData, 0, 0);
    const [left, top] = toMap(west, north);
    const [right, bottom] = toMap(east, south);
    return { kind: 'freeze', image, clip: null, rect: [left, top, right - left, bottom - top] };
  }

  function rebuildOverlayRaster() {
    if (!data || active === 'terrain') {
      rasterOverlay = null;
      return;
    }
    if (active === 'depth') {
      rasterOverlay = buildDepthImage();
      return;
    }
    if (active === 'freeze') {
      rasterOverlay = buildFreezeRaster();
      return;
    }
    const scaleKey = active === 'total' ? 'snow' : active;
    rasterOverlay = buildForecastRaster(scaleKey);
  }

  function sampleSpacing() {
    const first = data?.cells[0];
    if (!first) return '';
    const [west, south, east, north] = first.bounds;
    const [x0, y0] = toMap(west, north);
    const [x1, y1] = toMap(east, south);
    const meters = Math.max(x1 - x0, y1 - y0);
    const distance = useMetric() ? meters / 1000 : meters / 1609.344;
    return `≈${distance.toFixed(1)} ${useMetric() ? 'km' : 'mi'} sample spacing`;
  }

  function updateLegend() {
    const box = $('map-legend');
    const colors = $('snow-colors');
    const unitNote = $('snow-unit');
    const gridNote = $('snow-grid-note');
    colors.replaceChildren();
    unitNote.textContent = '';
    gridNote.textContent = '';

    if (active === 'terrain' || !data) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    $('legend-title').textContent = active === 'depth'
      ? (projectedDepth() ? 'Forecast snow depth' : 'Current snow depth') : LAYER_LABELS[active];

    if (active === 'depth') {
      const range = scale?.range;
      if (!range) {
        unitNote.textContent = 'Snow depth unavailable at this time';
        return;
      }
      const [low, high] = range;
      const ticks = low === high ? [low] : [low, (low + high) / 2, high];
      const bar = document.createElement('div');
      bar.className = 'snow-gradient';
      const stops = Array.from({ length: 5 }, (_, i) => depthColor(range, low + (high - low) * i / 4));
      bar.style.background = `linear-gradient(90deg, ${stops.join(', ')})`;
      const labels = document.createElement('div');
      labels.className = 'snow-gradient-labels';
      ticks.forEach(t => {
        const s = document.createElement('span');
        s.textContent = snowWithUnits(t);
        labels.append(s);
      });
      colors.append(bar, labels);
      if (projectedDepth()) unitNote.textContent = 'Coarse model grid';
      else if (overview) unitNote.textContent = sampleSpacing();
      return;
    }

    if (active === 'freeze') {
      const row = document.createElement('div');
      row.className = 'freeze-legend';
      [
        ['#3e9eda', 'Above freezing elevation'],
        ['#f5c630', 'Near 0°C'],
        ['#d86644', 'Below freezing elevation'],
      ].forEach(([c, label]) => {
        const item = document.createElement('span');
        const sw = document.createElement('i');
        sw.style.background = c;
        item.append(sw, label);
        row.append(item);
      });
      colors.append(row);
      unitNote.textContent = data.cells.some(cell => Number.isFinite(valueFor(cell)))
        ? 'Modeled 0°C elevation · Precipitation type can vary'
        : 'No freezing-level data from this model at this hour';
      return;
    }

    const scaleKey = active === 'total' ? 'snow' : active;
    const range = scale?.range;
    if (!range) {
      unitNote.textContent = `${LAYER_LABELS[active]} unavailable for this window`;
      return;
    }

    const formatValue = value => {
      if (active === 'total') return snowWithUnits(value);
      if (active === 'precip') return formatPrecip(value, useMetric());
      if (active === 'temp') return formatTemp(value, useMetric());
      if (active === 'wind') return formatWind(value, useMetric());
      return Math.round(value) + '%';
    };
    const stops = overlayStops(scaleKey, range);
    const low = stops[0].at, high = stops.at(-1).at;
    const bar = document.createElement('div');
    bar.className = 'snow-gradient';
    if (low === high) {
      bar.style.background = rgbaString([ ...stops[0].rgba.slice(0, 3), 235 ]);
    } else {
      const gradient = stops.map(({ at, rgba }) =>
        `${rgbaString([ ...rgba.slice(0, 3), 235 ])} ${100 * (at - low) / (high - low)}%`);
      bar.style.background = `linear-gradient(90deg, ${gradient.join(', ')})`;
    }
    const labels = document.createElement('div');
    labels.className = 'snow-gradient-labels';
    const tickCount = low === high ? 1 : 4;
    for (let i = 0; i < tickCount; i++) {
      const tick = document.createElement('span');
      tick.textContent = formatValue(low + (high - low) * i / Math.max(1, tickCount - 1));
      labels.append(tick);
    }
    colors.append(bar, labels);
    const rangeLabel = focusedBounds ? 'Local range' : overview ? 'Regional range' : 'Resort range';
    const rangeValues = range[0] === range[1] ? formatValue(range[0])
      : `${formatValue(range[0])} – ${formatValue(range[1])}`;
    unitNote.textContent = `${rangeLabel}: ${rangeValues}`;
    if (active === 'total' && overview && [TERRAIN_MODEL, FORECAST_MODEL].includes(activeModel)) {
      gridNote.textContent = sampleSpacing() + (showGrid() ? ' · Sample cells' : ' · Blended colors');
    } else if (active === 'total' && scale.sourceCount) {
      const rendering = showGrid() ? ' · Sample cells' : range[0] === range[1] ? '' : ' · Blended colors';
      gridNote.textContent = scale.sourceCount === 1 ? `One source grid point${rendering}`
        : `${scale.sourceCount} source grid points${rendering}`;
    }
  }

  function renderHorizons(cell) {
    const container = $('horizon-pills');
    const modelMeta = MAP_MODELS[activeModel] || MAP_MODELS[FORECAST_MODEL];
    const buttons = modelMeta.horizons.map(h => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const activePill = timeMode === 'window' && h.id === activeHorizon;
      btn.setAttribute('aria-pressed', String(activePill));
      const val = cell ? windowValueFor(cell, 'snowfallByEnd', 'snowfallByDate', h) : null;
      const lbl = document.createElement('span');
      lbl.textContent = h.label;
      const strong = document.createElement('strong');
      strong.textContent = Number.isFinite(val) ? formatSnow(val, useMetric()) + (useMetric() ? ' cm' : '"') : '—';
      btn.append(lbl, strong);
      btn.addEventListener('click', () => {
        activeHorizon = h.id;
        timeMode = 'window';
        selectedChartFrame = null;
        if (!forecastLayerActive()) setLayer('total');
        else syncViewAfterControl(true);
      });
      return btn;
    });
    container.replaceChildren(...buttons);
  }

  function renderElevationBands(locations, forecast, selected, daily, stepHours) {
    const container = $('band-grid');
    container.replaceChildren(...ELEVATIONS.map(({ id, label }, index) => {
      const cell = locations[index];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.elevation = id;
      btn.disabled = !cell;
      btn.setAttribute('aria-pressed', String(Boolean(point && cell && point[0] === cell.lon && point[1] === cell.lat)));
      let snowM = windowValueFor(cell, 'snowfallByEnd', 'snowfallByDate', currentHorizonSpec(), forecast);
      if (selected && cell) {
        if (timeMode === 'cumulative' && forecastLayerActive()) {
          snowM = daily ? totalDailySnow(cell, forecast.dates, forecast.dates.indexOf(selected) + 1)
            : totalSnow(cell, selected, (selected - firstForecastHour(forecast)) / HOUR + 1);
        } else {
          snowM = daily ? cell.snowfallByDate.get(selected) : totalSnow(cell, selected, stepHours);
        }
      }
      const k = document.createElement('span');
      k.className = 'band-label';
      k.textContent = label;
      const el = document.createElement('span');
      el.className = 'band-elev';
      el.textContent = formatElev(cell?.elevation, useMetric());
      const v = document.createElement('span');
      v.className = 'band-val';
      v.textContent = snowWithUnits(snowM);
      const place = document.createElement('span');
      place.className = 'band-place';
      place.textContent = cell?.name || 'Location unavailable';
      btn.append(k, v, el, place);
      btn.addEventListener('click', () => {
        selectPoint(cell.lon, cell.lat, true, cell.name);
        container.querySelector(`[data-elevation="${id}"]`)?.focus({ preventScroll: true });
      });
      return btn;
    }));
  }

  function updateHero() {
    const depthActive = active === 'depth';
    $('forecast-card').hidden = depthActive;
    $('depth-card').hidden = !depthActive;

    const pos = activeSamplePoint();
    const cell = (!depthActive && selectedForecastLocation()) || cellAt(...pos);

    if (depthActive) {
      const d = valueFor(cell);
      $('depth-provider').textContent = projectedDepth() ? 'Forecast' : 'Current analysis';
      $('depth-hero').textContent = Number.isFinite(d) ? snowWithUnits(d) : '—';
      $('depth-sub').textContent = projectedDepth() && depthValidAt()
        ? `Valid ${timestampFmt.format(depthValidAt())}`
        : Number.isFinite(d) ? 'Snowpack at selected location' : 'Select a shaded area for depth';
      return;
    }

    const spec = currentHorizonSpec();
    const placeText = point
      ? `${pointName || 'Spot'} · ${formatElev(elevationAt(...point), useMetric())}`
      : (cell ? `Center · ${formatElev(cell.elevation, useMetric())}` : 'Mountain center');
    $('hero-place').textContent = placeText;

    let headlineSnow = null;
    let headlinePrecip = null;
    let kicker = '';

    if (timeMode === 'window' || usesHourlyInstant()) {
      kicker = `TOTAL SNOWFALL · ${spec.label.toUpperCase()}`;
      headlineSnow = windowValueFor(cell, 'snowfallByEnd', 'snowfallByDate', spec);
      headlinePrecip = windowValueFor(cell, 'precipByEnd', 'precipByDate', spec);
    } else if (timeMode === 'cumulative') {
      const idx = Number($('snow-hour').value);
      kicker = 'CUMULATIVE TO CURSOR';
      if (isDailyHorizon()) {
        headlineSnow = totalDailySnow(cell, data?.dates, idx + 1);
        headlinePrecip = totalDailyMapRange(cell?.precipByDate, data?.dates, idx + 1);
      } else {
        headlineSnow = times[idx] !== undefined ? totalSnow(cell, times[idx], idx + 1) : null;
        headlinePrecip = times[idx] !== undefined ? totalMapRange(cell?.precipByEnd, times[idx], idx + 1) : null;
      }
    } else {
      const hrs = Number($('snow-period').value);
      kicker = isDailyHorizon() ? 'DAILY SNOWFALL' : `${hrs}H INTERVAL SNOWFALL`;
      headlineSnow = isDailyHorizon() ? (cell?.snowfallByDate.get(end) ?? null) : totalSnow(cell, end, hrs);
      headlinePrecip = isDailyHorizon() ? (cell?.precipByDate.get(end) ?? null) : totalMapRange(cell?.precipByEnd, end, hrs);
    }

    $('hero-kicker').textContent = kicker;
    $('hero-total').textContent = snowWithUnits(headlineSnow);

    const subParts = [];
    if (Number.isFinite(headlinePrecip)) subParts.push(`${formatPrecip(headlinePrecip, useMetric())} water equivalent`);
    const slr = snowLiquidRatio(headlineSnow, headlinePrecip);
    if (Number.isFinite(slr)) subParts.push(`~${Math.round(slr)}:1 snow to total precip.`);
    $('hero-sub').textContent = subParts.join(' · ') || (data ? 'Select a spot on the map' : 'Loading forecast…');

    renderHorizons(cell);
  }

  function updateSpotCard() {
    const pos = activeSamplePoint();
    const cell = (forecastLayerActive() && selectedForecastLocation()) || cellAt(...pos);
    const terrainElevM = elevationAt(...pos);
    const slopeDeg = slopeAt(...pos);
    const exposure = slopeDeg < 1 ? 'Flat terrain' : `${slopeDeg.toFixed(0)}° · ${aspectAt(...pos)}-facing`;

    $('spot-title').textContent = point ? pointName || 'Selected map spot' : 'Mountain center';
    $('spot-elev').textContent = `${formatElev(terrainElevM, useMetric())} · ${exposure}`;
    $('spot-reset').hidden = !point;

    const metrics = [];
    if (active === 'depth') {
      metrics.push(['Snow depth', snowWithUnits(valueFor(cell))]);
    } else if (cell && data) {
      const spec = currentHorizonSpec();
      const resortAccumulation = active === 'total' || active === 'precip';
      const precise = active === 'total' && Boolean(pointForecast);
      const snowCell = precise ? pointForecast.result?.cell : cell;
      const snowWindow = resortAccumulation ? accumulationValueFor(snowCell, 'snowfallByEnd', 'snowfallByDate')
        : windowValueFor(cell, 'snowfallByEnd', 'snowfallByDate', spec);
      const precipWindow = resortAccumulation ? accumulationValueFor(cell, 'precipByEnd', 'precipByDate')
        : windowValueFor(cell, 'precipByEnd', 'precipByDate', spec);
      const period = resortAccumulation && timeMode !== 'window' ? (isDailyHorizon() ? 'Selected day' : 'Selected time') : spec.label;
      const t = activeHourlyTimestamp();
      const temp = t ? cell.tempByEnd?.get(t) : null;
      const wind = t ? cell.windByEnd?.get(t) : null;
      const gust = t ? cell.gustByEnd?.get(t) : null;
      const wdir = t ? cell.windDirByEnd?.get(t) : null;
      const freeze = t ? cell.freezeByEnd?.get(t) : null;
      const cloud = t ? cell.cloudByEnd?.get(t) : null;

      metrics.push([`${period} ${precise ? 'point snowfall' : 'snowfall'}`,
        precise && pointForecast.loading ? 'Loading…' : snowWithUnits(snowWindow)]);
      metrics.push([`${period} precip. (water eq.)`, formatPrecip(precipWindow, useMetric())]);
      metrics.push(['Air temp', formatTemp(temp, useMetric())]);
      const windText = Number.isFinite(wind)
        ? `${formatWind(wind, useMetric())} ${compassDir(wdir)}${Number.isFinite(gust) ? ` (G ${formatWind(gust, useMetric())})` : ''}`
        : '—';
      metrics.push(['Wind', windText]);
      metrics.push(['0°C freeze lvl', formatElev(freeze, useMetric())]);
      metrics.push(['Cloud cover', Number.isFinite(cloud) ? `${Math.round(cloud)}%` : '—']);
    }

    $('spot-grid').replaceChildren(...metrics.map(([label, value]) => {
      const box = document.createElement('div');
      box.className = 'spot-metric';
      const s = document.createElement('span');
      s.textContent = label;
      const b = document.createElement('strong');
      b.textContent = value;
      box.append(s, b);
      return box;
    }));

    const notes = [];
    if (point && rockVisible() && rocks?.length) {
      rockHitContext ??= document.createElement('canvas').getContext('2d');
      rockHitContext.lineWidth = 40;
      const [x, y] = toMap(...point);
      const rock = rocks.find(({ kind, path }) => kind === 'bare_rock'
        ? rockHitContext.isPointInPath(path, x, y, 'evenodd')
        : rockHitContext.isPointInStroke(path, x, y));
      if (rock) notes.push(rock.kind === 'cliff' ? 'Near a mapped cliff' : 'Mapped bare-rock terrain');
    }
    const result = pointForecast?.result;
    if (pointForecast?.error) notes.push('Point forecast unavailable');
    if (result) notes.push(`Point forecast retrieved ${timestampFmt.format(result.retrievedAt)}`);
    const sample = result?.cell ?? cell;
    if (sample && Number.isFinite(sample.gridLatitude)) {
      notes.push(`Source grid ${sample.gridLatitude.toFixed(3)}°, ${sample.gridLongitude.toFixed(3)}°`);
    }
    const level = snowLevelTime && snowLevelAt(cellAt(...pos), snowLevelTime);
    if (Number.isFinite(level)) {
      notes.push(`Snow level ${formatElev(level, useMetric())} · Terrain ${terrainElevM >= level ? 'above' : 'below'}`);
    }
    $('spot-note').textContent = notes.join(' · ');
  }

  function updateChart() {
    const forecast = currentWeather();
    const tracksMap = active === 'total' || active === 'precip';
    const daily = isDailyHorizon();
    const spec = currentHorizonSpec();
    const stepHours = timeMode === 'step' && tracksMap && !daily ? Number($('snow-period').value) : 1;
    const frames = timelineFrames(forecast, spec, {
      instantaneous: false, mode: tracksMap ? timeMode : 'window', stepHours,
    });
    const requestedFrame = tracksMap ? (timeMode === 'window' ? null : end) : selectedChartFrame;
    const selectedIndex = frames.indexOf(requestedFrame);
    const selected = selectedIndex >= 0 ? requestedFrame : null;
    const idx = Math.max(0, selectedIndex);
    const pageStart = daily ? 0 : Math.floor(idx / 24) * 24;
    const timestamps = daily ? frames : frames.slice(pageStart, pageStart + 24);
    const locations = ELEVATIONS.map(({ id }) => forecast?.locations?.find(site => site.resort === resortSlug && site.id === id));
    const resort = resorts.find(item => item.slug === resortSlug);
    const onSameGridPoint = locations.every(site => Number.isFinite(site?.gridLatitude) &&
      site.gridLatitude === locations[0].gridLatitude && site.gridLongitude === locations[0].gridLongitude);

    const dateLabel = t => daily ? outlookFmt.format(new Date(t + 'T12:00:00Z')) : timestampFmt.format(t);
    const shortLabel = t => daily ? outlookFmt.format(new Date(t + 'T12:00:00Z')) : shortDayHourFmt.format(t);
    const values = timestamps.map(t => locations.map(cell => {
      if (!cell) return null;
      return daily ? cell.snowfallByDate.get(t) : totalSnow(cell, t, stepHours);
    }));
    const valid = values.flat().filter(Number.isFinite);
    const maximum = valid.length ? Math.max(...valid) : 0;

    $('snow-chart-title').textContent = daily ? 'Daily snowfall' : stepHours === 1 ? 'Hourly snowfall' : `${stepHours}h snowfall`;
    $('chart-daily').setAttribute('aria-pressed', String(daily));
    $('chart-daily').textContent = MAP_MODELS[activeModel].forecastDays ? 'Daily' : 'Daily · NBM';
    $('chart-hourly').setAttribute('aria-pressed', String(!daily));
    $('resort-detail').setAttribute('aria-pressed', String(activeModel === TERRAIN_MODEL));
    $('long-outlook').setAttribute('aria-pressed', String(spec.id === '14d'));
    $('chart-location').textContent = resorts.length > 1 ? (resort?.name || '') : '';
    const model = MAP_MODELS[activeModel];
    const retrieved = forecast && !forecastLayerActive() ? ` · Retrieved ${timestampFmt.format(forecast.retrievedAt)}` : '';
    $('data-chart-model').textContent = `Chart · ${model.label} (${model.resolution})${retrieved}`;
    const periodText = !forecast
      ? (weatherError ? 'Snowfall forecast unavailable' : 'Loading snowfall…')
      : !valid.length ? 'Snowfall unavailable at these locations'
        : selected ? `${tracksMap && timeMode === 'cumulative' ? 'Through ' : ''}${dateLabel(selected)}`
          : daily ? `Next ${spec.value} full local days` : `Next ${spec.label} total`;
    const qualifier = weatherError && forecast ? ' · Refresh failed'
      : onSameGridPoint ? ' · Shared model grid point' : '';
    $('snow-chart-note').textContent = periodText + qualifier;
    $('snow-chart-start').textContent = timestamps.length ? shortLabel(timestamps[0]) : '';
    $('snow-chart-end').textContent = timestamps.length > 1 ? shortLabel(timestamps.at(-1)) : '';
    $('chart-reset').hidden = !selected;
    const dates = $('snow-chart-dates');
    dates.hidden = !daily || !timestamps.length;
    dates.replaceChildren(...(daily ? timestamps.map(date => {
      const label = document.createElement('span');
      label.textContent = String(Number(date.slice(-2)));
      return label;
    }) : []));
    renderElevationBands(locations, forecast, selected, daily, stepHours);

    const bars = $('snow-bars');
    bars.hidden = !timestamps.length;
    bars.replaceChildren(...timestamps.map((t, i) => {
      const globalIdx = pageStart + i;
      const amounts = values[i].map((value, j) => `${ELEVATIONS[j].label} ${Number.isFinite(value) ? snowWithUnits(value) : 'unavailable'}`);
      const label = `${dateLabel(t)} · ${amounts.join(' · ')}`;
      const bar = document.createElement('button');
      bar.type = 'button';
      bar.title = label;
      bar.setAttribute('aria-label', label);
      bar.setAttribute('aria-pressed', String(t === selected));
      values[i].forEach((value, j) => {
        const fill = document.createElement('span');
        fill.className = ELEVATIONS[j].id;
        if (Number.isFinite(value)) fill.style.height = Math.max(3, maximum ? value / maximum * 100 : 0) + '%';
        else fill.classList.add('missing');
        bar.append(fill);
      });

      bar.addEventListener('click', () => {
        if (tracksMap) {
          if (timeMode === 'window') {
            timeMode = 'step';
            $('snow-period').value = '1';
            syncTimeline();
          }
          $('snow-hour').value = String(globalIdx);
          syncViewAfterControl(false);
        } else {
          selectedChartFrame = selected === t ? null : t;
          updateChart();
        }
        bars.children[i]?.focus({ preventScroll: true });
      });
      return bar;
    }));

    document.querySelector('.map-time-controls').hidden = !tracksMap;
    document.querySelectorAll('.mode-switch [data-mode]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.mode === timeMode));
    });
  }

  function windowLabel() {
    if (!end) return 'No forecast window';
    if (usesHourlyInstant()) return `Valid ${timestampFmt.format(end)}`;
    if (isDailyHorizon()) {
      const d = outlookFmt.format(new Date(end + 'T12:00:00Z'));
      return timeMode === 'cumulative' ? `Through ${d}` : `${d} · Daily total`;
    }
    if (timeMode === 'cumulative' && data?.endTimes?.length) {
      return `${shortDayHourFmt.format(firstForecastHour(data) - HOUR)} → ${timestampFmt.format(end)}`;
    }
    const hrs = Number($('snow-period').value);
    const start = end - hrs * HOUR;
    const day = dayFmt.format(start);
    if (day !== dayFmt.format(end)) return `${timestampFmt.format(start)} → ${timestampFmt.format(end)}`;
    return `${day} · ${hourFmt.format(start)} – ${localHourFmt.format(end)}`;
  }

  function syncTimeline(reset = false) {
    if (!data || !forecastLayerActive()) {
      times = [];
      end = null;
      $('snow-time').hidden = true;
      return;
    }
    const hourlyRequired = usesHourlyInstant();
    const daily = isDailyHorizon() && !hourlyRequired;
    const hrs = Number($('snow-period').value);

    times = timelineFrames(data, currentHorizonSpec(), {
      instantaneous: hourlyRequired, mode: timeMode, stepHours: hrs,
    });

    const slider = $('snow-hour');
    slider.max = String(Math.max(0, times.length - 1));
    if (reset || Number(slider.value) > times.length - 1) slider.value = '0';
    slider.disabled = !times.length;
    end = times[Number(slider.value)];

    const showSlider = times.length > 0 && (timeMode !== 'window' || hourlyRequired);
    $('snow-time').hidden = !showSlider;
    $('snow-period').hidden = daily || timeMode !== 'step' || hourlyRequired;
    $('snow-window').textContent = windowLabel();
    slider.setAttribute('aria-valuetext', windowLabel());
    $('snow-prev').disabled = !Number(slider.value);
    $('snow-next').disabled = Number(slider.value) >= Number(slider.max);
  }

  function updateUI() {
    updateHero();
    updateChart();
    updateSpotCard();
    updateLegend();
  }

  function syncViewAfterControl(resetSlider = false) {
    syncTimeline(resetSlider);
    scale = data && active !== 'terrain' && active !== 'freeze'
      ? buildSnowScale(data.cells, valueFor, focusedBounds ?? resortBounds)
      : null;
    rebuildOverlayRaster();
    updateSnowLevel();
    updateUI();
    redraw();
  }

  function setDataStatus(text, notice = false) {
    const model = MAP_MODELS[OUTLOOK_MODEL];
    $('data-map-model').textContent = active === 'depth'
      ? (projectedDepth() ? `Depth · ${model.label} (${model.resolution})` : 'Depth · NOAA NOHRSC analysis (~1 km)')
      : '';
    $('data-map-time').textContent = active === 'terrain' ? '' : text;
    $('snow-status').textContent = active !== 'terrain' && notice ? text : '';
  }

  function readLayer(key, load) {
    const cached = cache.get(key);
    if (cached && Date.now() - cached.retrievedAt <= CACHE_TTL_MS) return Promise.resolve(cached);
    if (!inFlight.has(key)) {
      inFlight.set(key, load().then(result => {
        cache.set(key, result);
        return result;
      }).finally(() => inFlight.delete(key)));
    }
    return inFlight.get(key);
  }

  function displaySource() {
    if (projectedDepth()) {
      const at = depthValidAt();
      const hasDepth = data.cells.some(cell => Number.isFinite(cell.depthByTime.get(at)));
      setDataStatus(`${hasDepth ? 'Valid' : 'Depth unavailable for'} ${timestampFmt.format(at)} · Retrieved ${timestampFmt.format(data.retrievedAt)}`, !hasDepth);
    } else if (active === 'depth') {
      const age = Date.now() - data.validAt;
      const suffix = age > 48 * HOUR ? ' · Older analysis' : data.partial ? ' · Partial coverage' : '';
      setDataStatus(`Valid ${timestampFmt.format(data.validAt)}${suffix}`, Boolean(suffix));
    } else {
      setDataStatus(`Retrieved ${timestampFmt.format(data.retrievedAt)}`);
    }
  }

  async function loadLayer(resetSlider = true) {
    const ticket = ++requestId;
    ++pointRequestId;
    pointForecast = null;
    ensureValidHorizon();
    document.querySelectorAll('#model-tabs [data-model]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.model === activeModel));
    });
    const model = activeModel;
    weatherError = false;
    const weather = readLayer(weatherKey(), () =>
      fetchMapForecast(model, bounds, elevationAt, timeZone, resortPoints, { snowLevel: terrainDetail, overview }));
    weather.then(() => {
      if (ticket === requestId && !forecastLayerActive()) updateChart();
    }, () => {
      if (ticket !== requestId) return;
      weatherError = true;
      updateChart();
    });

    data = null;
    rasterOverlay = null;
    scale = null;
    setDataStatus('Loading map data…', true);
    syncTimeline(true);
    updateSnowLevel();
    updateUI();
    redraw();
    if (active === 'terrain') return;

    try {
      const fetched = active === 'depth'
        ? await (projectedDepth()
          ? readLayer('projected-depth', () => fetchProjectedDepth(bounds))
          : readLayer('depth', () => fetchSnowDepth(bounds, { targetCells: overview ? 2000 : Infinity })))
        : await weather;
      if (ticket !== requestId) return;
      data = fetched;
      if (projectedDepth()) {
        data.validTimes.forEach((time, index) => {
          $depthDay.options[index + 1].textContent = `Day ${index + 1} · ${dayFmt.format(time)}`;
        });
      }
      displaySource();
      syncViewAfterControl(resetSlider);
      loadPointForecast();
    } catch (error) {
      if (ticket !== requestId) return;
      setDataStatus('Map data unavailable. ', true);
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'source-retry';
      retry.textContent = 'Retry';
      retry.addEventListener('click', () => loadLayer(true));
      $('snow-status').append(retry);
      syncTimeline(true);
      updateUI();
      redraw();
      console.warn(error);
    }
  }

  async function refreshComparison(force = false) {
    const panel = $('compare-panel');
    if (!panel.open) return;
    const ticket = ++compareRequestId;
    const pos = activeSamplePoint();
    const elev = Math.round(elevationAt(...pos));
    const key = `${pos[0].toFixed(5)},${pos[1].toFixed(5)},${elev}`;
    $('compare-meta').textContent = `${formatElev(elev, useMetric())} · ${pos[1].toFixed(3)}°, ${pos[0].toFixed(3)}°`;

    let rows = !force ? compareCache.get(key) : null;
    if (!rows || Date.now() - rows.retrievedAt > CACHE_TTL_MS) {
      $('compare-body').textContent = 'Fetching RRFS, NBM, GFS, and ECMWF for this spot…';
      const fetched = await fetchSpotComparison(pos[0], pos[1], elev, timeZone);
      rows = { entries: fetched, retrievedAt: Date.now() };
      compareCache.set(key, rows);
    }

    if (ticket !== compareRequestId || !panel.open) return;
    const table = document.createElement('table');
    table.setAttribute('aria-label', `Model comparison in ${snowUnits()}`);
    table.className = 'compare-table';
    table.innerHTML = '<thead><tr><th>Model</th><th>24h</th><th>72h</th><th>7d</th><th>14d</th><th>Gust</th></tr></thead>';
    const tbody = document.createElement('tbody');
    for (const entry of rows.entries) {
      const tr = document.createElement('tr');
      const nameTd = document.createElement('td');
      nameTd.textContent = MAP_MODELS[entry.id]?.shortLabel || entry.label;
      tr.append(nameTd);
      if (!entry.available) {
        const errTd = document.createElement('td');
        errTd.colSpan = 5;
        errTd.className = 'cell-err';
        errTd.textContent = entry.error || 'Unavailable';
        tr.append(errTd);
      } else {
        const vals = [
          formatSnow(entry.snow24h, useMetric()),
          formatSnow(entry.snow72h, useMetric()),
          formatSnow(entry.snow7d, useMetric()),
          formatSnow(entry.snow14d, useMetric()),
          formatWind(entry.peakGust72Ms, useMetric()),
        ];
        vals.forEach(text => {
          const td = document.createElement('td');
          td.textContent = text;
          tr.append(td);
        });
      }
      tbody.append(tr);
    }
    table.append(tbody);
    $('compare-body').replaceChildren(table);
  }

  function setLayer(layer) {
    const next = normalizeInitialLayer(layer);
    if (next === active && data) return;
    active = next;
    document.querySelectorAll('[data-snow]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.snow === active));
    });
    loadLayer(true);
  }

  function paintWindArrows(ctx) {
    if (active !== 'wind' || !data?.cells?.length) return;
    const t = activeHourlyTimestamp();
    if (!t) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const cell of data.cells) {
      const speed = cell.windByEnd?.get(t);
      const dir = cell.windDirByEnd?.get(t);
      if (!Number.isFinite(speed) || !Number.isFinite(dir)) continue;
      const [cx, cy] = toMap(cell.lon, cell.lat);
      const rad = dir * Math.PI / 180;
      const ux = -Math.sin(rad);
      const uy = Math.cos(rad);
      const len = 340;
      const x1 = cx - ux * len * 0.45;
      const y1 = cy - uy * len * 0.45;
      const x2 = cx + ux * len * 0.55;
      const y2 = cy + uy * len * 0.55;
      const head = 115;
      const ang = Math.atan2(uy, ux);

      const drawArrow = () => {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.lineTo(x2 - head * Math.cos(ang - 0.55), y2 - head * Math.sin(ang - 0.55));
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - head * Math.cos(ang + 0.55), y2 - head * Math.sin(ang + 0.55));
        ctx.stroke();
      };
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 40;
      drawArrow();
      ctx.strokeStyle = '#142a38';
      ctx.lineWidth = 20;
      drawArrow();
    }
    ctx.restore();
  }

  function paint(ctx) {
    ctx.save();
    const satOn = satVisible() && satellite?.image;
    if (satOn) {
      const [west, south, east, north] = bounds;
      const [left, top] = toMap(west, north);
      const [right, bottom] = toMap(east, south);
      ctx.globalAlpha = active === 'terrain' ? 0.85 : 0.62;
      ctx.drawImage(satellite.image, left, top, right - left, bottom - top);
    }

    if (rasterOverlay) {
      ctx.save();
      if (rasterOverlay.clip) ctx.clip(rasterOverlay.clip);
      const showSnowCells = showGrid() && ['total', 'depth'].includes(active);
      ctx.imageSmoothingEnabled = !showSnowCells && (!projectedDepth() || overview);
      ctx.imageSmoothingQuality = 'high';
      const terrainColor = terrainDetail && ['total', 'depth'].includes(active) && aspectVisible();
      ctx.globalAlpha = satOn || terrainColor ? 0.52 : overview ? 0.67 : 0.78;
      ctx.drawImage(rasterOverlay.image, ...rasterOverlay.rect);
      ctx.restore();
    }

    if (snowLevelTime && snowLevelRaster) {
      ctx.save();
      ctx.globalAlpha = 1;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(snowLevelRaster.image, ...snowLevelRaster.rect);
      ctx.restore();
    }

    if (showGrid() && data?.cells?.length && active !== 'terrain') {
      ctx.save();
      ctx.strokeStyle = 'rgba(23, 45, 58, 0.25)';
      ctx.lineWidth = 10;
      for (const cell of data.cells) {
        const [w, s, e, n] = cell.bounds;
        const [l, t] = toMap(w, n);
        const [r, b] = toMap(e, s);
        ctx.strokeRect(l, t, r - l, b - t);
      }
      ctx.restore();
    }

    if (point && data && active !== 'terrain') {
      const selectedCell = cellAt(...point);
      if (selectedCell) {
        const [w, s, e, n] = selectedCell.bounds;
        const [l, t] = toMap(w, n);
        const [r, b] = toMap(e, s);
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.lineWidth = 28;
        ctx.strokeRect(l, t, r - l, b - t);
        ctx.strokeStyle = '#143252';
        ctx.lineWidth = 14;
        ctx.strokeRect(l, t, r - l, b - t);
        ctx.restore();
      }
    }

    if (radarVisible() && radar?.image) {
      const [west, south, east, north] = bounds;
      const [left, top] = toMap(west, north);
      const [right, bottom] = toMap(east, south);
      ctx.globalAlpha = 0.78;
      ctx.drawImage(radar.image, left, top, right - left, bottom - top);
    }

    paintWindArrows(ctx);

    if (rockVisible() && rocks?.length) {
      for (const { kind, path } of rocks) {
        ctx.strokeStyle = '#742c17';
        ctx.lineWidth = kind === 'cliff' ? 16 : 9;
        ctx.globalAlpha = 0.92;
        ctx.stroke(path);
        if (kind === 'bare_rock') {
          ctx.fillStyle = '#bf6536';
          ctx.globalAlpha = 0.22;
          ctx.fill(path, 'evenodd');
        }
      }
    }
    ctx.restore();
  }

  function cellLabels() {
    if (!showBadges() || !data?.cells?.length || active === 'terrain') return [];
    const results = [];
    for (const cell of data.cells) {
      const val = valueFor(cell);
      if (!Number.isFinite(val)) continue;
      let text = '';
      if (active === 'depth' || active === 'total') text = snowWithUnits(val);
      else if (active === 'precip') text = formatPrecip(val, useMetric());
      else if (active === 'temp') text = formatTemp(val, useMetric());
      else if (active === 'wind') text = formatWind(val, useMetric());
      else if (active === 'cloud') text = `${Math.round(val)}%`;
      else if (active === 'freeze') text = formatElev(val, useMetric());
      if (text) {
        const source = active === 'total' && Number.isFinite(cell.gridLatitude)
          ? `${cell.gridLatitude},${cell.gridLongitude},${val}` : null;
        results.push({ position: toMap(cell.lon, cell.lat), text, source });
      }
    }
    return results;
  }

  function selectPoint(lon, lat, mark, name = null) {
    point = [lon, lat];
    pointName = name;
    if (mark) setSampledPoint(point);
    loadPointForecast();
    updateUI();
    redraw();
    if ($('compare-panel').open) refreshComparison(false);
  }

  function selectedForecastLocation() {
    return point && data?.locations?.find(cell => cell.lon === point[0] && cell.lat === point[1]);
  }

  async function loadPointForecast() {
    const ticket = ++pointRequestId;
    pointForecast = null;
    if (active !== 'total' || !data || !point || selectedForecastLocation()) return;
    const [lon, lat] = point;
    pointForecast = { loading: true };
    updateSpotCard();
    try {
      const result = await fetchPointSnowfall(activeModel, lon, lat, elevationAt(lon, lat), timeZone);
      if (ticket !== pointRequestId) return;
      pointForecast = { result };
    } catch {
      if (ticket !== pointRequestId) return;
      pointForecast = { error: true };
    }
    updateSpotCard();
  }

  function showForecast(model, horizon) {
    const needsLoad = activeModel !== model || weatherError;
    activeModel = model;
    activeHorizon = horizon;
    selectedChartFrame = null;
    timeMode = 'window';
    if (needsLoad) loadLayer(true);
    else syncViewAfterControl(true);
  }

  // Event wiring
  document.querySelectorAll('[data-snow]').forEach(btn => {
    btn.addEventListener('click', () => {
      setLayer(btn.dataset.snow);
      if (btn.closest('#layers-popover')) {
        $('layers-popover').hidden = true;
        $('more-layers-btn').setAttribute('aria-expanded', 'false');
      }
    });
  });

  document.querySelectorAll('#model-tabs [data-model]').forEach(btn => {
    btn.addEventListener('click', () => {
      const model = btn.dataset.model;
      if (model === activeModel && !weatherError) return;
      showForecast(model, MAP_MODELS[model].horizons.at(-1).id);
    });
  });

  $('resort-detail').addEventListener('click', () => showForecast(TERRAIN_MODEL, TERRAIN_HORIZON));
  $('snow-level-toggle').addEventListener('click', event => {
    snowLevelEnabled = !snowLevelEnabled;
    event.currentTarget.setAttribute('aria-pressed', String(snowLevelEnabled));
    updateSnowLevel();
    updateSpotCard();
    redraw();
  });
  $('long-outlook').addEventListener('click', () => {
    const model = MAP_MODELS[activeModel].horizonLabel === '14d' ? activeModel : OUTLOOK_MODEL;
    showForecast(model, '14d');
  });
  $('chart-daily').addEventListener('click', () => {
    if (isDailyHorizon()) return;
    const model = MAP_MODELS[activeModel].forecastDays ? activeModel : TERRAIN_MODEL;
    showForecast(model, model === TERRAIN_MODEL ? TERRAIN_HORIZON : MAP_MODELS[model].horizons.at(-1).id);
  });
  $('chart-hourly').addEventListener('click', () => showForecast(activeModel, '24h'));
  $('chart-reset').addEventListener('click', () => {
    selectedChartFrame = null;
    timeMode = 'window';
    syncViewAfterControl(true);
    $(isDailyHorizon() ? 'chart-daily' : 'chart-hourly').focus({ preventScroll: true });
  });
  $depthDay.addEventListener('change', () => {
    const wasProjected = projectedDepth();
    depthDay = Number($depthDay.value);
    if (projectedDepth() !== wasProjected || (!data && !inFlight.has('projected-depth'))) loadLayer(true);
    else if (data) {
      displaySource();
      syncViewAfterControl(false);
    }
  });

  document.querySelectorAll('.mode-switch [data-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      const previousEnd = end;
      timeMode = btn.dataset.mode;
      syncTimeline();
      const idx = times.indexOf(previousEnd);
      if (idx !== -1) $('snow-hour').value = String(idx);
      syncViewAfterControl(idx === -1);
    });
  });

  $('snow-hour').addEventListener('input', () => syncViewAfterControl(false));
  $('snow-period').addEventListener('change', () => {
    const previousEnd = end;
    syncTimeline();
    const idx = times.indexOf(previousEnd);
    if (idx !== -1) $('snow-hour').value = String(idx);
    syncViewAfterControl(idx === -1);
  });
  $('snow-prev').addEventListener('click', () => { $('snow-hour').stepDown(); syncViewAfterControl(false); });
  $('snow-next').addEventListener('click', () => { $('snow-hour').stepUp(); syncViewAfterControl(false); });

  $('spot-reset').addEventListener('click', () => {
    point = null;
    loadPointForecast();
    resetPoint();
    updateUI();
    redraw();
    if ($('compare-panel').open) refreshComparison(false);
  });

  $('ctx-radar').addEventListener('change', updateContextOverlays);
  $('ctx-satellite').addEventListener('change', updateContextOverlays);
  $('ctx-rock').addEventListener('change', updateContextOverlays);
  $('opt-badges').addEventListener('change', redraw);
  $('opt-grid').addEventListener('change', () => {
    updateLegend();
    redraw();
  });

  $('compare-panel').addEventListener('toggle', () => {
    if ($('compare-panel').open) refreshComparison(false);
  });
  $('compare-refresh').addEventListener('click', () => refreshComparison(true));

  const moreBtn = $('more-layers-btn');
  const popover = $('layers-popover');
  moreBtn.addEventListener('click', e => {
    e.stopPropagation();
    const open = popover.hidden;
    popover.hidden = !open;
    moreBtn.setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('click', e => {
    if (!popover.hidden && !popover.contains(e.target) && e.target !== moreBtn) {
      popover.hidden = true;
      moreBtn.setAttribute('aria-expanded', 'false');
    }
  });

  popover.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    popover.hidden = true;
    moreBtn.setAttribute('aria-expanded', 'false');
    moreBtn.focus();
  });

  return {
    paint,
    cellLabels,
    inspect(lon, lat) { selectPoint(lon, lat, false); },
    inspectResort(lon, lat, name) { selectPoint(lon, lat, true, name); },
    focusResort(slug, local = false) {
      resortSlug = slug;
      selectedChartFrame = null;
      const sites = local ? resortPoints.filter(site => site.resort === slug) : [];
      focusedBounds = null;
      if (sites.length) {
        const lons = sites.map(site => site.longitude);
        const lats = sites.map(site => site.latitude);
        const degree = Math.PI / 180;
        const lonMargin = .009 / Math.cos(lats[0] * degree);
        focusedBounds = [
          Math.min(...lons) - lonMargin, Math.min(...lats) - .009,
          Math.max(...lons) + lonMargin, Math.max(...lats) + .009,
        ];
      }
      syncViewAfterControl(false);
    },
    clearPoint() {
      point = null;
      loadPointForecast();
      updateUI();
      redraw();
      if ($('compare-panel').open) refreshComparison(false);
    },
    active: () => active,
    model: () => activeModel,
    horizon: () => activeHorizon,
    depthDay: () => active === 'depth' ? depthDay : 0,
    daily: () => isDailyHorizon(),
    refreshUnits() {
      updateUI();
      if ($('compare-panel').open) refreshComparison(false);
    },
    load() {
      document.querySelectorAll('[data-snow]').forEach(btn => {
        btn.setAttribute('aria-pressed', String(btn.dataset.snow === active));
      });
      loadLayer(true);
    },
    snowText(lon, lat) {
      if (active === 'terrain' || !data) return '';
      const cell = cellAt(lon, lat);
      const value = cell && valueFor(cell);
      if (!Number.isFinite(value)) return ' · No data';
      if (active === 'depth') return ` · ${snowWithUnits(value)} depth`;
      if (active === 'total') {
        const suffix = timeMode === 'window' ? currentHorizonSpec().label : 'snow';
        return ` · ${snowWithUnits(value)} ${suffix}`;
      }
      if (active === 'precip') return ` · ${formatPrecip(value, useMetric())} precip.`;
      if (active === 'freeze') return ` · 0°C @ ${formatElev(value, useMetric())}`;
      if (active === 'temp') return ` · ${formatTemp(value, useMetric())}`;
      if (active === 'wind') {
        const t = activeHourlyTimestamp();
        const dir = compassDir(cell.windDirByEnd?.get(t));
        const g = cell.gustByEnd?.get(t);
        return ` · ${formatWind(value, useMetric())} ${dir}${Number.isFinite(g) ? ` (G ${formatWind(g, useMetric())})` : ''}`;
      }
      if (active === 'cloud') return ` · ${Math.round(value)}% cloud`;
      return '';
    },
  };
}
