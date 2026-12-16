import { fetchSnowDepth, fetchNewSnow, fetchSnowOutlook, HOUR, totalSnow, RESORT_TIME_ZONE } from './snow-data.js';
import { buildSnowScale, depthColor } from './snow-scale.js';
import { fetchSatelliteContext } from './snow-context.js';

const SOURCES = {
  depth: { name: 'NOAA NOHRSC · ~1 km estimate', link: 'https://www.nohrsc.noaa.gov/nsa/' },
  hourly: { name: 'NOAA RRFS · 3 km native grid', link: 'https://open-meteo.com/en/docs/gfs-api' },
  daily: { name: 'NOAA GFS Global · regional outlook', link: 'https://open-meteo.com/en/docs/gfs-api' },
};
const DAY_OPTIONS = { weekday: 'short', month: 'short', day: 'numeric' };
const timestamp = new Intl.DateTimeFormat('en-US', {
  timeZone: RESORT_TIME_ZONE, ...DAY_OPTIONS, hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});
const dayFormat = new Intl.DateTimeFormat('en-US', { timeZone: RESORT_TIME_ZONE, ...DAY_OPTIONS });
const outlookFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...DAY_OPTIONS });
const hourFormat = new Intl.DateTimeFormat('en-US', { timeZone: RESORT_TIME_ZONE, hour: 'numeric' });
const stamp = time => timestamp.format(time);
const amountFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

function displayedAmount(meters, metric) {
  const amount = meters * (metric ? 100 : 1 / .0254);
  return amount > 0 && amount < .05 ? '<0.1' : amountFormat.format(amount);
}

export function createSnowOverlay({ bounds, resortBounds, rockUrl, elevationAt, toMap, redraw,
  resetPoint, useMetric, initial, initialDaily }) {
  const get = id => document.getElementById(id);
  const info = get('snow-status');
  const legend = get('snow-colors');
  const controls = get('snow-time');
  const slider = get('snow-hour');
  const period = get('snow-period');
  const selection = get('snow-point');
  const contextToggle = get('snow-context-toggle');
  const contextStatus = get('snow-context-status');
  const buttons = Array.from(document.querySelectorAll('[data-snow]'));
  const cache = new Map();
  let active, data, end, times, point, scale, requestId = 0;
  let depthImage;
  let daily = initialDaily;
  let satellite, rocks, rockHitContext;
  let contextRequest;
  const contextVisible = () => active === 'depth' && contextToggle.checked;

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

  async function updateContext() {
    if (!contextVisible()) {
      contextStatus.replaceChildren();
      updatePoint();
      redraw();
      return;
    }
    contextStatus.textContent = 'Loading recent imagery and mapped rock…';
    if (!contextRequest) {
      contextRequest = Promise.allSettled([
        fetchSatelliteContext(bounds),
        fetch(rockUrl).then(response => {
          if (!response.ok) throw new Error('Rock geometry unavailable');
          return response.json();
        }).then(prepareRockGeometry),
      ]).then(([photo, rock]) => {
        satellite = photo.status === 'fulfilled' ? photo.value : null;
        rocks = rock.status === 'fulfilled' ? rock.value : null;
      });
    }
    await contextRequest;
    if (!contextVisible()) return;
    contextStatus.replaceChildren();
    if (satellite) {
      const link = document.createElement('a');
      link.href = 'https://worldview.earthdata.nasa.gov/?l=VIIRS_NOAA20_CorrectedReflectance_TrueColor&t=' + satellite.date;
      link.textContent = 'NASA VIIRS · ' + satellite.date + ' UTC';
      contextStatus.append(link, document.createElement('br'));
    } else {
      contextStatus.append('Recent satellite imagery unavailable. ');
    }
    contextStatus.append(rocks?.length ? 'Rust outlines mark cliffs and bare rock. ' : 'Rock mapping unavailable here. ',
      'NOAA depth values apply to whole cells.');
    updatePoint();
    redraw();
  }
  const source = () => active === 'depth' ? 'depth' : daily ? 'daily' : 'hourly';
  const units = () => useMetric() ? 'cm' : 'in';
  const amount = meters => displayedAmount(meters, useMetric());
  const amountWithUnits = meters => amount(meters) + ' ' + units();

  function valueFor(cell) {
    if (active === 'depth') return cell.depth;
    if (daily) return cell.snowfallByDate.get(end) ?? null;
    return totalSnow(cell, end, Number(period.value));
  }

  function cellAt(lon, lat) {
    return data?.cells.find(({ bounds: [west, south, east, north] }) =>
      west <= lon && lon < east && south <= lat && lat < north);
  }

  function windowLabel() {
    if (daily) return outlookFormat.format(new Date(end + 'T12:00:00Z')) + ' · Daily total';
    const start = end - Number(period.value) * HOUR;
    const day = dayFormat.format(start);
    if (day !== dayFormat.format(end)) return stamp(start) + ' → ' + stamp(end);
    return day + ' · ' + hourFormat.format(start) + ' – ' + hourFormat.format(end) + ' PT';
  }

  function updatePoint() {
    if (!data || !point) return;
    const cell = cellAt(...point);
    const value = cell && valueFor(cell);
    if (!Number.isFinite(value)) {
      selection.textContent = 'No data for this spot';
      return;
    }
    if (active === 'depth') {
      let note = '';
      if (contextVisible() && rocks?.length) {
        rockHitContext ??= document.createElement('canvas').getContext('2d');
        rockHitContext.lineWidth = 40;
        const [x, y] = toMap(...point);
        const rock = rocks.find(({ kind, path }) => kind === 'bare_rock'
          ? rockHitContext.isPointInPath(path, x, y, 'evenodd')
          : rockHitContext.isPointInStroke(path, x, y));
        if (rock) note = rock.kind === 'cliff' ? ' · Near a mapped cliff' : ' · Mapped bare-rock terrain';
      }
      selection.textContent = amountWithUnits(value) + ' estimated depth' + note;
      return;
    }
    const sampleElevation = useMetric() ? cell.elevation + ' m' : Math.round(cell.elevation * 3.28084) + ' ft';
    selection.textContent = amountWithUnits(value) + ' new snow · ' + sampleElevation + ' sample';
  }

  function updateLegend() {
    legend.replaceChildren();
    if (!data) return;
    const range = scale.range;
    get('snow-unit').textContent = range
      ? 'Resort range · ' + (range[0] === range[1] ? amountWithUnits(range[0])
        : amount(range[0]) + '–' + amountWithUnits(range[1]))
      : 'No data over the mapped runs';
    if (active === 'depth' && range) {
      const [low, high] = range;
      const ticks = low === high ? [low] : [low, (low + high) / 2, high];
      const bar = document.createElement('div');
      bar.className = 'snow-gradient';
      const colors = Array.from({ length: 5 }, (_, index) => depthColor(range, low + (high - low) * index / 4));
      bar.style.background = 'linear-gradient(90deg, ' + colors.join(', ') + ')';
      const labels = document.createElement('div');
      labels.className = 'snow-gradient-labels';
      for (const tick of ticks) {
        const label = document.createElement('span');
        label.textContent = amountWithUnits(tick);
        labels.append(label);
      }
      legend.append(bar, labels);
      legend.setAttribute('aria-label', 'Snow depth color scale');
      return;
    }
    for (const grade of scale.grades) {
      const item = document.createElement('span');
      const swatch = document.createElement('i');
      swatch.style.backgroundColor = grade.color;
      item.append(swatch, amount(grade.from) + (grade.from > 0 ? '+' : ''));
      legend.append(item);
    }
    legend.setAttribute('aria-label', 'Resort snow scale in ' + (useMetric() ? 'centimeters' : 'inches'));
  }

  function buildDepthImage() {
    const cells = data.cells;
    const valid = cells.filter(cell => Number.isFinite(cell.depth));
    if (!valid.length) return null;
    const west = Math.min(...cells.map(cell => cell.bounds[0]));
    const north = Math.max(...cells.map(cell => cell.bounds[3]));
    const [x1, y1, x2, y2] = cells[0].bounds;
    const dx = x2 - x1, dy = y2 - y1;
    const column = cell => Math.round((cell.bounds[0] - west) / dx);
    const row = cell => Math.round((north - cell.bounds[3]) / dy);
    const image = document.createElement('canvas');
    image.width = Math.max(...cells.map(column)) + 1;
    image.height = Math.max(...cells.map(row)) + 1;
    const target = image.getContext('2d');
    const clip = new Path2D();
    const range = scale.range ?? [Math.min(...valid.map(cell => cell.depth)), Math.max(...valid.map(cell => cell.depth))];
    for (const cell of valid) {
      target.fillStyle = depthColor(range, cell.depth);
      target.fillRect(column(cell), row(cell), 1, 1);
      const [left, top] = toMap(cell.bounds[0], cell.bounds[3]);
      const [right, bottom] = toMap(cell.bounds[2], cell.bounds[1]);
      clip.rect(left, top, right - left, bottom - top);
    }
    const [left, top] = toMap(west, north);
    const [right, bottom] = toMap(west + image.width * dx, north - image.height * dy);
    return { image, clip, rect: [left, top, right - left, bottom - top] };
  }

  function render() {
    scale = data ? buildSnowScale(data.cells, valueFor, resortBounds) : null;
    depthImage = active === 'depth' && data ? buildDepthImage() : null;
    updateLegend();
    updatePoint();
    redraw();
  }

  function updateChart() {
    const chart = get('snow-chart');
    chart.hidden = active !== 'forecast' || !data;
    if (chart.hidden) return;
    const center = [(resortBounds[0] + resortBounds[2]) / 2, (resortBounds[1] + resortBounds[3]) / 2];
    const cell = cellAt(...(point ?? center));
    const selectedIndex = Number(slider.value);
    const start = daily ? 0 : Math.floor(selectedIndex / 24) * 24;
    const timestamps = daily ? times : times.slice(start, start + 24);
    const dateLabel = time => daily ? outlookFormat.format(new Date(time + 'T12:00:00Z')) : stamp(time);
    const shortLabel = time => daily ? outlookFormat.format(new Date(time + 'T12:00:00Z')) : hourFormat.format(time) + ' PT';
    const values = timestamps.map(time => !cell ? null : daily ? cell.snowfallByDate.get(time) ?? null
      : totalSnow(cell, time, 1));
    const valid = values.filter(Number.isFinite);
    const maximum = valid.length ? Math.max(...valid) : 0;
    const bars = get('snow-bars');
    get('snow-chart-title').textContent = daily ? 'Daily snowfall' : 'Hourly snowfall';
    get('snow-chart-max').textContent = valid.length ? 'Peak ' + amountWithUnits(maximum) : 'No forecast here';
    get('snow-chart-start').textContent = timestamps.length ? shortLabel(timestamps[0]) : '';
    get('snow-chart-end').textContent = timestamps.length > 1 ? shortLabel(timestamps.at(-1)) : '';
    get('snow-chart-location').textContent = point ? 'Selected map area' : 'Center of the resort';
    bars.replaceChildren(...timestamps.map((time, i) => {
      const value = values[i];
      const label = dateLabel(time) + ' · ' + (Number.isFinite(value) ? amountWithUnits(value) : 'No data');
      const bar = document.createElement('button');
      const fill = document.createElement('span');
      bar.type = 'button';
      bar.title = label;
      bar.setAttribute('aria-label', label);
      bar.setAttribute('aria-pressed', String(time === end));
      if (Number.isFinite(value)) fill.style.height = Math.max(4, maximum ? value / maximum * 100 : 0) + '%';
      else fill.className = 'missing';
      bar.append(fill);
      bar.addEventListener('click', () => {
        slider.value = String(start + i);
        updateTimeline();
        bars.children[i]?.focus({ preventScroll: true });
      });
      return bar;
    }));
  }

  function updateTimeline(reset = false) {
    times = daily ? data.dates : data.endTimes.filter(time => time - Number(period.value) * HOUR >=
      Math.floor(data.retrievedAt / HOUR) * HOUR);
    slider.max = String(Math.max(0, times.length - 1));
    if (reset) slider.value = '0';
    slider.disabled = !times.length;
    end = times[Number(slider.value)];
    get('snow-window').textContent = end ? windowLabel() : 'No forecast window available';
    slider.setAttribute('aria-valuetext', get('snow-window').textContent);
    slider.setAttribute('aria-label', daily ? 'Forecast day' : 'Forecast hour');
    get('snow-prev').setAttribute('aria-label', daily ? 'Previous day' : 'Previous hour');
    get('snow-next').setAttribute('aria-label', daily ? 'Next day' : 'Next hour');
    get('snow-prev').disabled = !Number(slider.value);
    get('snow-next').disabled = Number(slider.value) >= Number(slider.max);
    updateChart();
    render();
  }

  function sourceLine(description) {
    const { name, link } = SOURCES[source()];
    const anchor = document.createElement('a');
    anchor.href = link;
    anchor.textContent = name;
    info.replaceChildren(anchor);
    if (active === 'forecast') {
      const license = document.createElement('a');
      license.href = 'https://creativecommons.org/licenses/by/4.0/';
      license.textContent = 'CC BY 4.0';
      info.append(' via Open-Meteo · ', license);
    }
    info.append(document.createElement('br'), description);
  }

  async function loadLayer() {
    const ticket = ++requestId;
    data = null;
    get('snow-info').hidden = !active;
    get('snow-chart').hidden = true;
    get('snow-view').hidden = active !== 'forecast';
    get('snow-context').hidden = active !== 'depth';
    controls.hidden = true;
    selection.textContent = '';
    get('snow-unit').textContent = '';
    get('snow-hourly').setAttribute('aria-pressed', String(!daily));
    get('snow-daily').setAttribute('aria-pressed', String(daily));
    period.hidden = get('snow-period-label').hidden = daily;
    render();
    if (!active) return;
    if (contextVisible()) updateContext();
    const type = source();
    sourceLine('Loading the latest data…');
    try {
      let candidate = cache.get(type);
      if (!candidate || Date.now() - candidate.retrievedAt > 15 * 60_000) {
        const fetchLayer = { depth: fetchSnowDepth, hourly: fetchNewSnow, daily: fetchSnowOutlook }[type];
        candidate = await fetchLayer(bounds, elevationAt);
        cache.set(type, candidate);
      }
      if (ticket !== requestId) return;
      data = candidate;
      selection.textContent = 'Select a spot for its value.';
      if (active === 'depth') {
        const age = Date.now() - data.validAt;
        const status = age > 48 * HOUR ? ' · Older analysis' : data.partial ? ' · Partial coverage' : '';
        sourceLine('Valid ' + stamp(data.validAt) + status);
        render();
      } else {
        sourceLine('Retrieved ' + stamp(data.retrievedAt) + (daily ? ' · Coarser daily guidance' : ' · Elevation-adjusted samples'));
        controls.hidden = false;
        updateTimeline(true);
      }
    } catch (error) {
      if (ticket !== requestId) return;
      sourceLine('Data unavailable. Reopen this layer to retry.');
      console.warn(error);
    }
  }

  function toggle(layer) {
    active = layer === 'terrain' || layer === active ? null : layer;
    point = null;
    resetPoint();
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.snow === (active || 'terrain')));
    loadLayer();
  }

  function paint(ctx) {
    if (!data && !contextVisible()) return;
    ctx.save();
    const context = contextVisible();
    if (context && satellite) {
      const [west, south, east, north] = bounds;
      const [left, top] = toMap(west, north);
      const [right, bottom] = toMap(east, south);
      ctx.globalAlpha = .82;
      ctx.drawImage(satellite.image, left, top, right - left, bottom - top);
    }
    if (depthImage) {
      ctx.save();
      ctx.clip(depthImage.clip);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'low';
      ctx.globalAlpha = context && satellite ? .24 : .68;
      ctx.drawImage(depthImage.image, ...depthImage.rect);
      ctx.restore();
    }
    for (const cell of active === 'forecast' ? data?.cells ?? [] : []) {
      const value = valueFor(cell);
      if (!Number.isFinite(value)) continue;
      const [west, south, east, north] = cell.bounds;
      const [left, top] = toMap(west, north);
      const [right, bottom] = toMap(east, south);
      ctx.fillStyle = scale.color(value);
      ctx.globalAlpha = context && satellite ? .22 : value === 0 ? .28 : .67;
      ctx.fillRect(left, top, right - left, bottom - top);
      ctx.globalAlpha = .64;
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#365269';
      ctx.strokeRect(left, top, right - left, bottom - top);
    }
    if (context && rocks) {
      for (const { kind, path } of rocks) {
        ctx.strokeStyle = '#742c17';
        ctx.lineWidth = kind === 'cliff' ? 16 : 9;
        ctx.globalAlpha = .95;
        ctx.stroke(path);
        if (kind === 'bare_rock') {
          ctx.fillStyle = '#bf6536';
          ctx.globalAlpha = .25;
          ctx.fill(path, 'evenodd');
        }
      }
    }
    ctx.restore();
  }

  contextToggle.addEventListener('change', updateContext);
  slider.addEventListener('input', () => updateTimeline());
  period.addEventListener('change', () => updateTimeline());
  get('snow-prev').addEventListener('click', () => { slider.stepDown(); updateTimeline(); });
  get('snow-next').addEventListener('click', () => { slider.stepUp(); updateTimeline(); });
  get('snow-hourly').addEventListener('click', () => { if (daily) { daily = false; loadLayer(); } });
  get('snow-daily').addEventListener('click', () => { if (!daily) { daily = true; loadLayer(); } });
  for (const button of buttons) button.addEventListener('click', () => toggle(button.dataset.snow));
  return {
    paint,
    inspect(lon, lat) { point = [lon, lat]; updatePoint(); updateChart(); },
    clearPoint() {
      point = null;
      if (data) selection.textContent = 'Select a spot for its value.';
      updateChart();
    },
    active: () => active,
    daily: () => daily,
    refreshUnits() { updateLegend(); updatePoint(); updateChart(); },
    load() { if (initial === 'depth' || initial === 'forecast') toggle(initial); },
    depthLabels() {
      return active === 'depth' && data
        ? data.cells.filter(cell => Number.isFinite(cell.depth)).map(cell => ({
          position: toMap(cell.lon, cell.lat), text: amountWithUnits(cell.depth),
        }))
        : [];
    },
    snowText(lon, lat) {
      if (!active || !data) return '';
      const cell = cellAt(lon, lat);
      const value = cell && valueFor(cell);
      if (!Number.isFinite(value)) return ' · No snow data';
      return ' · ' + amountWithUnits(value) + (active === 'depth' ? ' depth' : ' new');
    },
  };
}
