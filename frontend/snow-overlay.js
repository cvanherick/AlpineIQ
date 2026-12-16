import {
  DAY,
  FORECAST_MODEL,
  HOUR,
  MAP_MODELS,
  RESORT_TIME_ZONE,
  elevationBandCells,
  fetchMapForecast,
  fetchSnowDepth,
  fetchSpotComparison,
  snowLiquidRatio,
  totalDailyMapRange,
  totalDailySnow,
  totalMapRange,
  totalSnow,
} from './snow-data.js';
import {
  OVERLAY_SCALES,
  buildSnowScale,
  depthColor,
  freezingLevelRgba,
  overlayRgba,
  rgbaString,
} from './snow-scale.js';
import { fetchRadarContext, fetchSatelliteContext } from './snow-context.js';

const DAY_OPTIONS = { weekday: 'short', month: 'short', day: 'numeric' };
const timestampFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: RESORT_TIME_ZONE, ...DAY_OPTIONS, hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});
const dayFmt = new Intl.DateTimeFormat('en-US', { timeZone: RESORT_TIME_ZONE, ...DAY_OPTIONS });
const outlookFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...DAY_OPTIONS });
const hourFmt = new Intl.DateTimeFormat('en-US', { timeZone: RESORT_TIME_ZONE, hour: 'numeric' });
const shortDayHourFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: RESORT_TIME_ZONE, weekday: 'short', hour: 'numeric',
});
const numFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const intFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const CACHE_TTL_MS = 15 * 60_000;
const RADAR_TTL_MS = 5 * 60_000;

const LAYER_LABELS = {
  total: 'Total snowfall',
  depth: 'Snow depth (NOHRSC)',
  freeze: '0°C freezing level vs terrain',
  precip: 'Liquid precipitation',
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
  if (LAYER_LABELS[initial]) return initial;
  return 'total';
}

export function createSnowOverlay({
  bounds,
  resortBounds,
  rockUrl,
  elevationAt,
  slopeAt,
  toMap,
  redraw,
  resetPoint,
  setSampledPoint,
  useMetric,
  initial,
  initialModel,
  initialHorizon,
  initialDaily,
}) {
  const $ = id => document.getElementById(id);

  let active = normalizeInitialLayer(initial);
  let activeModel = MAP_MODELS[initialModel]
    ? initialModel
    : initialDaily ? 'gfs_global' : FORECAST_MODEL;
  let activeHorizon = initialHorizon || (initialDaily ? '14d' : (MAP_MODELS[activeModel].horizons.at(-1)?.id || '72h'));
  let timeMode = 'window'; // 'window' | 'cumulative' | 'step'
  let data = null;
  let point = null;
  let scale = null;
  let rasterOverlay = null;
  let requestId = 0;
  let times = [];
  let end = null;

  const cache = new Map();
  const compareCache = new Map();

  let satellite = null;
  let radar = null;
  let rocks = null;
  let rockHitContext = null;
  let satPromise = null;
  let rockPromise = null;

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
    if (usesHourlyInstant() || (!isDailyHorizon() && timeMode !== 'window')) {
      return data.endTimes[Number($('snow-hour').value)] ?? data.endTimes[0];
    }
    return data.endTimes[0];
  }

  function windowValueFor(cell, mapKey, dailyKey, horizonSpec) {
    if (!cell || !data) return null;
    if (horizonSpec.type === 'hours') {
      const h = horizonSpec.value;
      if (!data.endTimes.length || data.endTimes.length < h) return null;
      return totalMapRange(cell[mapKey], data.endTimes[0] + (h - 1) * HOUR, h);
    }
    return totalDailyMapRange(cell[dailyKey], data.dates, horizonSpec.value);
  }

  function valueFor(cell) {
    if (!cell || !data || active === 'terrain') return null;
    if (active === 'depth') return cell.depth;

    if (active === 'total' || active === 'precip') {
      const mapKey = active === 'total' ? 'snowfallByEnd' : 'precipByEnd';
      const dailyKey = active === 'total' ? 'snowfallByDate' : 'precipByDate';
      const idx = Number($('snow-hour').value);

      if (timeMode === 'window') {
        return windowValueFor(cell, mapKey, dailyKey, currentHorizonSpec());
      }
      if (timeMode === 'cumulative') {
        if (isDailyHorizon()) return totalDailyMapRange(cell[dailyKey], data.dates, idx + 1);
        return times[idx] !== undefined ? totalMapRange(cell[mapKey], times[idx], idx + 1) : null;
      }
      // Step mode
      if (isDailyHorizon()) return cell[dailyKey].get(end) ?? null;
      return totalMapRange(cell[mapKey], end, Number($('snow-period').value));
    }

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
    const tasks = [];
    if (satVisible() && !satellite) {
      satPromise ??= fetchSatelliteContext(bounds).then(res => { satellite = res; });
      tasks.push(satPromise);
    }
    if (radarVisible() && (!radar || Date.now() - radar.retrievedAt > RADAR_TTL_MS)) {
      tasks.push(fetchRadarContext(bounds).then(res => { radar = res; }));
    }
    if (rockVisible() && !rocks) {
      rockPromise ??= fetch(rockUrl)
        .then(r => { if (!r.ok) throw new Error('Rock unavailable'); return r.json(); })
        .then(prepareRockGeometry)
        .then(res => { rocks = res; })
        .catch(() => { rocks = null; });
      tasks.push(rockPromise);
    }
    if (tasks.length) {
      status.textContent = 'Updating live context overlays…';
      await Promise.allSettled(tasks);
    }

    const parts = [];
    if (radarVisible()) {
      if (!radar?.available) parts.push('NOAA MRMS radar unavailable');
      else if (radar.hasEchoes) parts.push(`NOAA MRMS radar · ${timestampFmt.format(radar.retrievedAt)}`);
      else parts.push('NOAA MRMS radar · No precipitation echoes');
    }
    if (satVisible()) {
      if (satellite) {
        const link = document.createElement('a');
        link.href = 'https://worldview.earthdata.nasa.gov/?l=VIIRS_NOAA20_CorrectedReflectance_TrueColor&t=' + satellite.date;
        link.target = '_blank';
        link.rel = 'noreferrer';
        link.textContent = 'NASA VIIRS · ' + satellite.date + ' UTC';
        parts.push(link);
      } else {
        parts.push('NASA VIIRS satellite unavailable');
      }
    }
    if (rockVisible()) {
      parts.push(rocks?.length ? 'Rust outlines: OSM cliffs & bare rock' : 'OSM rock context unavailable');
    }

    status.replaceChildren();
    parts.forEach((part, idx) => {
      if (idx > 0) status.append(' · ');
      status.append(part);
    });
    updateSpotCard();
    redraw();
  }

  function buildDepthImage() {
    const cells = data.cells;
    const valid = cells.filter(cell => Number.isFinite(cell.depth));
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
    const range = scale?.range ?? [Math.min(...valid.map(c => c.depth)), Math.max(...valid.map(c => c.depth))];
    for (const cell of valid) {
      target.fillStyle = depthColor(range, cell.depth);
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
      const rgba = overlayRgba(kind, value);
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

  function updateLegend() {
    const box = $('map-legend');
    const colors = $('snow-colors');
    const unitNote = $('snow-unit');
    colors.replaceChildren();
    unitNote.textContent = '';

    if (active === 'terrain' || !data) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    $('legend-title').textContent = LAYER_LABELS[active] || active;

    if (active === 'depth') {
      const range = scale?.range;
      if (!range) {
        unitNote.textContent = 'No depth cells over terrain';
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
      return;
    }

    if (active === 'freeze') {
      const row = document.createElement('div');
      row.className = 'freeze-legend';
      [
        ['#3e9eda', 'Snow (>0°C above)'],
        ['#f5c630', '0°C Line'],
        ['#d86644', 'Warm (<0°C below)'],
      ].forEach(([c, label]) => {
        const item = document.createElement('span');
        const sw = document.createElement('i');
        sw.style.background = c;
        item.append(sw, label);
        row.append(item);
      });
      colors.append(row);
      unitNote.textContent = 'Provider 0°C elevation on USGS DEM';
      return;
    }

    const scaleKey = active === 'total' ? 'snow' : active;
    const spec = OVERLAY_SCALES[scaleKey];
    const bar = document.createElement('div');
    bar.className = 'snow-gradient';
    const stops = spec.stops.map(s => rgbaString([s.rgba[0], s.rgba[1], s.rgba[2], 235]));
    bar.style.background = `linear-gradient(90deg, ${stops.join(', ')})`;
    const labels = document.createElement('div');
    labels.className = 'snow-gradient-labels';

    let tickLabels = [];
    if (scaleKey === 'snow') {
      tickLabels = useMetric() ? ['0', '3', '15', '30', '60', '90+ cm'] : ['0', '1"', '6"', '12"', '24"', '36"+'];
    } else if (scaleKey === 'precip') {
      tickLabels = useMetric() ? ['0', '6', '20', '50', '100+ mm'] : ['0', '0.25"', '0.8"', '2"', '4"+'];
    } else if (scaleKey === 'temp') {
      tickLabels = useMetric() ? ['-18°', '-3°', '0°', '8°', '15°C'] : ['0°', '27°', '32°', '46°', '59°F'];
    } else if (scaleKey === 'wind') {
      tickLabels = useMetric() ? ['0', '5', '11', '18', '25 m/s'] : ['0', '11', '25', '40', '56 mph'];
    } else if (scaleKey === 'cloud') {
      tickLabels = ['0%', '25%', '60%', '100%'];
    }
    tickLabels.forEach(t => {
      const s = document.createElement('span');
      s.textContent = t;
      labels.append(s);
    });
    colors.append(bar, labels);

    const range = scale?.range;
    if (range) {
      const fmtRange = v => {
        if (active === 'total') return snowWithUnits(v);
        if (active === 'precip') return formatPrecip(v, useMetric());
        if (active === 'temp') return formatTemp(v, useMetric());
        if (active === 'wind') return formatWind(v, useMetric());
        if (active === 'cloud') return Math.round(v) + '%';
        return String(v);
      };
      unitNote.textContent = `Map range: ${fmtRange(range[0])} – ${fmtRange(range[1])}`;
    } else {
      unitNote.textContent = `${LAYER_LABELS[active]} unavailable in this model`;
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
        if (!forecastLayerActive()) setLayer('total');
        else syncViewAfterControl();
      });
      return btn;
    });
    container.replaceChildren(...buttons);
  }

  function renderElevationBands(selectedCell) {
    const container = $('band-grid');
    if (!data?.cells?.length) {
      container.replaceChildren();
      return;
    }
    const bands = elevationBandCells(data.cells, resortBounds);
    if (!bands) {
      container.replaceChildren();
      return;
    }
    const spec = currentHorizonSpec();
    const rows = [
      { key: 'low', label: 'Low', cell: bands.low },
      { key: 'mid', label: 'Mid', cell: bands.mid },
      { key: 'peak', label: 'Peak', cell: bands.peak },
    ];
    container.replaceChildren(...rows.map(({ label, cell }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(Boolean(point && selectedCell === cell)));
      const snowM = windowValueFor(cell, 'snowfallByEnd', 'snowfallByDate', spec);
      const k = document.createElement('span');
      k.className = 'band-label';
      k.textContent = label;
      const el = document.createElement('span');
      el.className = 'band-elev';
      el.textContent = formatElev(cell.elevation, useMetric());
      const v = document.createElement('span');
      v.className = 'band-val';
      v.textContent = snowWithUnits(snowM);
      btn.append(k, el, v);
      btn.addEventListener('click', () => {
        point = [cell.lon, cell.lat];
        setSampledPoint(point);
        updateUI();
        redraw();
      });
      return btn;
    }));
  }

  function updateHero() {
    const depthActive = active === 'depth';
    $('forecast-card').hidden = depthActive;
    $('depth-card').hidden = !depthActive;

    const pos = activeSamplePoint();
    const cell = cellAt(...pos);

    if (depthActive) {
      const d = cell?.depth;
      $('depth-hero').textContent = Number.isFinite(d) ? snowWithUnits(d) : '—';
      $('depth-sub').textContent = Number.isFinite(d)
        ? (point ? 'Selected cell snowpack depth' : 'Mountain center snowpack depth')
        : 'Select a shaded cell for depth';
      return;
    }

    const spec = currentHorizonSpec();
    const placeText = point
      ? `Spot · ${formatElev(elevationAt(...point), useMetric())}`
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
    if (Number.isFinite(headlinePrecip)) subParts.push(`${formatPrecip(headlinePrecip, useMetric())} liquid`);
    const slr = snowLiquidRatio(headlineSnow, headlinePrecip);
    if (Number.isFinite(slr)) subParts.push(`~${Math.round(slr)}:1 implied ratio`);
    if (cell && data?.endTimes?.length) {
      const horizonHrs = spec.type === 'hours' ? spec.value : Math.min(72, data.endTimes.length);
      const slice = data.endTimes.slice(0, horizonHrs);
      const gusts = slice.map(t => cell.gustByEnd?.get(t)).filter(Number.isFinite);
      if (gusts.length) subParts.push(`peak gust ${formatWind(Math.max(...gusts), useMetric())}`);
    }
    $('hero-sub').textContent = subParts.join(' · ') || (data ? 'Select a spot on the map' : 'Loading forecast…');

    renderHorizons(cell);
    renderElevationBands(cell);
  }

  function updateSpotCard() {
    const pos = activeSamplePoint();
    const cell = cellAt(...pos);
    const terrainElevM = elevationAt(...pos);
    const slopeDeg = slopeAt ? slopeAt(...pos) : null;

    $('spot-title').textContent = point ? 'Selected map spot' : 'Mountain center';
    $('spot-elev').textContent = formatElev(terrainElevM, useMetric())
      + (Number.isFinite(slopeDeg) ? ` terrain · ${slopeDeg.toFixed(0)}° slope` : '')
      + (cell ? ` · Sample ${formatElev(cell.elevation, useMetric())}` : '');
    $('spot-reset').hidden = !point;

    const metrics = [];
    if (active === 'depth') {
      metrics.push(['Snow depth', snowWithUnits(cell?.depth)]);
    } else if (cell && data) {
      const spec = currentHorizonSpec();
      const snowWindow = windowValueFor(cell, 'snowfallByEnd', 'snowfallByDate', spec);
      const precipWindow = windowValueFor(cell, 'precipByEnd', 'precipByDate', spec);
      const t = activeHourlyTimestamp();
      const temp = t ? cell.tempByEnd?.get(t) : null;
      const wind = t ? cell.windByEnd?.get(t) : null;
      const gust = t ? cell.gustByEnd?.get(t) : null;
      const wdir = t ? cell.windDirByEnd?.get(t) : null;
      const freeze = t ? cell.freezeByEnd?.get(t) : null;
      const cloud = t ? cell.cloudByEnd?.get(t) : null;

      metrics.push([`${spec.label} snow`, snowWithUnits(snowWindow)]);
      metrics.push([`${spec.label} liquid`, formatPrecip(precipWindow, useMetric())]);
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
    if (cell && Number.isFinite(cell.gridLatitude)) {
      notes.push(`Sample grid ${cell.gridLatitude.toFixed(3)}°, ${cell.gridLongitude.toFixed(3)}°`);
    }
    $('spot-note').textContent = notes.join(' · ');
  }

  function updateChart() {
    const chart = $('snow-chart');
    if (active === 'depth' || active === 'terrain' || !data) {
      chart.hidden = true;
      return;
    }
    chart.hidden = false;
    const cell = cellAt(...activeSamplePoint());
    const daily = isDailyHorizon() && !usesHourlyInstant();
    const spec = currentHorizonSpec();
    const fullTimestamps = daily ? data.dates : data.endTimes;
    const idx = Number($('snow-hour').value);
    const pageStart = !daily && fullTimestamps.length > 73 ? Math.floor(idx / 72) * 72 : 0;
    const timestamps = !daily && fullTimestamps.length > 73
      ? fullTimestamps.slice(pageStart, pageStart + 72)
      : fullTimestamps;

    const dateLabel = t => daily ? outlookFmt.format(new Date(t + 'T12:00:00Z')) : timestampFmt.format(t);
    const shortLabel = t => daily ? outlookFmt.format(new Date(t + 'T12:00:00Z')) : shortDayHourFmt.format(t);
    const values = timestamps.map(t => {
      if (!cell) return null;
      if (daily) return cell.snowfallByDate.get(t) ?? null;
      return totalSnow(cell, t, 1);
    });
    const valid = values.filter(Number.isFinite);
    const maximum = valid.length ? Math.max(...valid) : 0;

    $('snow-chart-title').textContent = daily ? 'Daily snowfall' : 'Hourly snowfall';
    $('snow-chart-max').textContent = valid.length ? `Peak ${snowWithUnits(maximum)}` : 'No snowfall series';
    $('snow-chart-start').textContent = timestamps.length ? shortLabel(timestamps[0]) : '';
    $('snow-chart-end').textContent = timestamps.length > 1 ? shortLabel(timestamps.at(-1)) : '';

    const windowCount = timeMode === 'window'
      ? (daily ? spec.value : Math.min(fullTimestamps.length, spec.value))
      : 0;

    const bars = $('snow-bars');
    bars.style.gap = timestamps.length > 30 ? '1px' : '2px';
    bars.replaceChildren(...timestamps.map((t, i) => {
      const globalIdx = pageStart + i;
      const value = values[i];
      const label = `${dateLabel(t)} · ${Number.isFinite(value) ? snowWithUnits(value) : 'No data'}`;
      const bar = document.createElement('button');
      const fill = document.createElement('span');
      bar.type = 'button';
      bar.title = label;
      bar.setAttribute('aria-label', label);

      const isSelected = timeMode !== 'window' && globalIdx === idx;
      const inWindow = timeMode === 'window'
        ? globalIdx < windowCount
        : timeMode === 'cumulative' && globalIdx <= idx;
      bar.classList.toggle('in-window', inWindow);
      bar.setAttribute('aria-pressed', String(isSelected));

      if (Number.isFinite(value)) fill.style.height = Math.max(3, maximum ? value / maximum * 100 : 0) + '%';
      else fill.className = 'missing';
      bar.append(fill);

      bar.addEventListener('click', () => {
        if (timeMode === 'window') timeMode = usesHourlyInstant() ? 'step' : 'cumulative';
        $('snow-hour').value = String(globalIdx);
        syncViewAfterControl(false);
        bars.children[i]?.focus({ preventScroll: true });
      });
      return bar;
    }));

    document.querySelectorAll('.mode-switch [data-mode]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.mode === timeMode));
    });
  }

  function windowLabel() {
    if (!end) return 'No forecast window';
    if (isDailyHorizon() && !usesHourlyInstant()) {
      const d = outlookFmt.format(new Date(end + 'T12:00:00Z'));
      return timeMode === 'cumulative' ? `Through ${d}` : `${d} · Daily total`;
    }
    if (timeMode === 'cumulative' && data?.endTimes?.length) {
      return `${shortDayHourFmt.format(data.endTimes[0])} → ${timestampFmt.format(end)}`;
    }
    if (usesHourlyInstant()) return `Valid ${timestampFmt.format(end)}`;
    const hrs = Number($('snow-period').value);
    const start = end - hrs * HOUR;
    const day = dayFmt.format(start);
    if (day !== dayFmt.format(end)) return `${timestampFmt.format(start)} → ${timestampFmt.format(end)}`;
    return `${day} · ${hourFmt.format(start)} – ${hourFmt.format(end)} PT`;
  }

  function syncTimeline(reset = false) {
    if (!data) {
      $('snow-time').hidden = true;
      return;
    }
    const hourlyRequired = usesHourlyInstant();
    const daily = isDailyHorizon() && !hourlyRequired;
    const hrs = Number($('snow-period').value);

    if (daily) {
      times = data.dates;
    } else if (timeMode === 'step' && !hourlyRequired) {
      times = data.endTimes.filter(t => t - hrs * HOUR >= Math.floor(data.retrievedAt / HOUR) * HOUR);
    } else {
      times = data.endTimes;
    }

    const slider = $('snow-hour');
    slider.max = String(Math.max(0, times.length - 1));
    if (reset || Number(slider.value) > times.length - 1) slider.value = '0';
    slider.disabled = !times.length;
    end = times[Number(slider.value)];

    const showSlider = timeMode !== 'window' || hourlyRequired;
    $('snow-time').hidden = !showSlider;
    $('snow-period').hidden = daily || timeMode !== 'step' || hourlyRequired;
    $('snow-window').textContent = windowLabel();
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
      ? buildSnowScale(data.cells, valueFor, resortBounds)
      : null;
    rebuildOverlayRaster();
    updateUI();
    redraw();
  }

  function sourceLine(text) {
    const status = $('snow-status');
    status.replaceChildren();
    if (active === 'terrain') {
      status.textContent = 'Terrain base view · Select an overlay above for live snow or weather data.';
      return;
    }
    if (active === 'depth') {
      const link = document.createElement('a');
      link.href = 'https://www.nohrsc.noaa.gov/nsa/';
      link.target = '_blank';
      link.rel = 'noreferrer';
      link.textContent = 'NOAA NOHRSC Snow Analysis (~1 km)';
      status.append(link, document.createElement('br'), text);
      return;
    }
    const meta = MAP_MODELS[activeModel] || MAP_MODELS[FORECAST_MODEL];
    const om = document.createElement('a');
    om.href = 'https://open-meteo.com/en/docs/gfs-api';
    om.target = '_blank';
    om.rel = 'noreferrer';
    om.textContent = `${meta.label} (${meta.resolution})`;
    const cc = document.createElement('a');
    cc.href = 'https://creativecommons.org/licenses/by/4.0/';
    cc.target = '_blank';
    cc.rel = 'noreferrer';
    cc.textContent = 'CC BY 4.0';
    status.append(om, ' via Open-Meteo (', cc, ')', document.createElement('br'), text);
  }

  async function loadLayer(resetSlider = true) {
    const ticket = ++requestId;
    ensureValidHorizon();
    document.querySelectorAll('#model-tabs [data-model]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.model === activeModel));
    });

    if (active === 'terrain') {
      data = null;
      rasterOverlay = null;
      scale = null;
      sourceLine('');
      syncTimeline(true);
      updateUI();
      redraw();
      return;
    }

    const cacheKey = active === 'depth' ? 'depth' : `model:${activeModel}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.retrievedAt <= CACHE_TTL_MS) {
      data = cached;
      if (active === 'depth') {
        const age = Date.now() - data.validAt;
        sourceLine(`Valid ${timestampFmt.format(data.validAt)}${age > 48 * HOUR ? ' · Older analysis' : ''}`);
      } else {
        sourceLine(`Retrieved ${timestampFmt.format(data.retrievedAt)} · Elevation-sampled (not model init time)`);
      }
      syncViewAfterControl(resetSlider);
      return;
    }

    data = null;
    rasterOverlay = null;
    scale = null;
    sourceLine('Loading latest data…');
    updateUI();
    redraw();

    try {
      const fetched = active === 'depth'
        ? await fetchSnowDepth(bounds)
        : await fetchMapForecast(activeModel, bounds, elevationAt);
      if (ticket !== requestId) return;
      cache.set(cacheKey, fetched);
      data = fetched;
      if (active === 'depth') {
        const age = Date.now() - data.validAt;
        const suffix = age > 48 * HOUR ? ' · Older analysis' : data.partial ? ' · Partial coverage' : '';
        sourceLine(`Valid ${timestampFmt.format(data.validAt)}${suffix}`);
      } else {
        sourceLine(`Retrieved ${timestampFmt.format(data.retrievedAt)} · Elevation-sampled (not model init time)`);
      }
      syncViewAfterControl(resetSlider);
    } catch (error) {
      if (ticket !== requestId) return;
      sourceLine(`Data unavailable (${error?.message || 'request failed'}). Switch layer or retry.`);
      syncTimeline(true);
      updateUI();
      redraw();
      console.warn(error);
    }
  }

  async function refreshComparison(force = false) {
    const panel = $('compare-panel');
    if (!panel.open) return;
    const pos = activeSamplePoint();
    const elev = Math.round(elevationAt(...pos));
    const key = `${pos[0].toFixed(3)},${pos[1].toFixed(3)},${elev}`;
    $('compare-meta').textContent = `${formatElev(elev, useMetric())} · ${pos[1].toFixed(3)}°, ${pos[0].toFixed(3)}°`;

    let rows = !force ? compareCache.get(key) : null;
    if (!rows || Date.now() - rows.retrievedAt > CACHE_TTL_MS) {
      $('compare-body').textContent = 'Fetching RRFS, NBM, GFS, and ECMWF for this spot…';
      const fetched = await fetchSpotComparison(pos[0], pos[1], elev);
      rows = { entries: fetched, retrievedAt: Date.now() };
      compareCache.set(key, rows);
    }

    const table = document.createElement('table');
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
    if (usesHourlyInstant() && timeMode === 'window') {
      timeMode = 'step';
    }
    if (!usesHourlyInstant() && active === 'total' && !data?.endTimes?.length && isDailyHorizon()) {
      timeMode = 'window';
    }
    loadLayer(false);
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
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.globalAlpha = satOn ? 0.52 : 0.78;
      ctx.drawImage(rasterOverlay.image, ...rasterOverlay.rect);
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
      if (text) results.push({ position: toMap(cell.lon, cell.lat), text });
    }
    return results;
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
      if (btn.dataset.model === activeModel) return;
      activeModel = btn.dataset.model;
      if (!forecastLayerActive()) active = 'total';
      document.querySelectorAll('[data-snow]').forEach(b => {
        b.setAttribute('aria-pressed', String(b.dataset.snow === active));
      });
      loadLayer(true);
    });
  });

  document.querySelectorAll('.mode-switch [data-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      timeMode = btn.dataset.mode;
      syncViewAfterControl(false);
    });
  });

  $('snow-hour').addEventListener('input', () => syncViewAfterControl(false));
  $('snow-period').addEventListener('change', () => syncViewAfterControl(false));
  $('snow-prev').addEventListener('click', () => { $('snow-hour').stepDown(); syncViewAfterControl(false); });
  $('snow-next').addEventListener('click', () => { $('snow-hour').stepUp(); syncViewAfterControl(false); });

  $('back-to-snow').addEventListener('click', () => setLayer('total'));
  $('spot-reset').addEventListener('click', () => {
    point = null;
    resetPoint();
    updateUI();
    redraw();
    if ($('compare-panel').open) refreshComparison(false);
  });

  $('ctx-radar').addEventListener('change', updateContextOverlays);
  $('ctx-satellite').addEventListener('change', updateContextOverlays);
  $('ctx-rock').addEventListener('change', updateContextOverlays);
  $('opt-badges').addEventListener('change', redraw);
  $('opt-grid').addEventListener('change', redraw);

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

  return {
    paint,
    cellLabels,
    inspect(lon, lat) {
      point = [lon, lat];
      updateUI();
      redraw();
      if ($('compare-panel').open) refreshComparison(false);
    },
    clearPoint() {
      point = null;
      updateUI();
      redraw();
    },
    active: () => active,
    model: () => activeModel,
    horizon: () => activeHorizon,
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
      if (active === 'precip') return ` · ${formatPrecip(value, useMetric())} liquid`;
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
