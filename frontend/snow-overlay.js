import { fetchSnowDepth, identifySnowDepth, fetchNewSnow, HOUR, totalSnow } from './snow-data.js';

const OPTIONS = {
  depth: { source: 'NOAA NOHRSC · ~1 km analysis', link: 'https://www.nohrsc.noaa.gov/nsa/' },
  forecast: { source: 'NOAA RRFS via Open-Meteo · 3 km native grid', link: 'https://open-meteo.com/en/docs/gfs-api' },
};
const FORECAST_STOPS = [
  [0, '#c5d4d8'], [.00001, '#84d5eb'], [.0127, '#3a93c9'],
  [.0254, '#3463c3'], [.0508, '#5b46b0'], [.1016, '#852e89'],
];
const timestamp = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles', weekday: 'short', month: 'short',
  day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});
const TIMEZONE = 'America/Los_Angeles';
const dayFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: TIMEZONE, weekday: 'short', month: 'short', day: 'numeric',
});
const hourFormat = new Intl.DateTimeFormat('en-US', { timeZone: TIMEZONE, hour: 'numeric' });
const stamp = time => timestamp.format(time);
const forecastColor = meters => FORECAST_STOPS.findLast(([threshold]) => meters >= threshold)[1];

function snowText(meters, metric) {
  const value = meters * (metric ? 100 : 1 / .0254);
  if (value > 0 && value < .05) return '<0.1' + (metric ? ' cm' : ' in');
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(value) + (metric ? ' cm' : ' in');
}

export function createSnowOverlay({ bounds, size, elevationAt, toMap, redraw, resetPoint, useMetric, initial }) {
  const get = id => document.getElementById(id);
  const panel = get('snow-info');
  const info = get('snow-status');
  const legend = get('snow-colors');
  const controls = get('snow-time');
  const slider = get('snow-hour');
  const period = get('snow-period');
  const selection = get('snow-point');
  const buttons = Array.from(document.querySelectorAll('[data-snow]'));
  const cache = {};
  let active, data, end, times = [], requestId = 0, pointRequestId = 0, point;

  function windowLabel() {
    const start = end - Number(period.value) * HOUR;
    const day = dayFormat.format(start);
    if (day !== dayFormat.format(end)) return stamp(start) + ' → ' + stamp(end);
    return day + ' · ' + hourFormat.format(start) + ' – ' + hourFormat.format(end) + ' PT';
  }

  function forecastAt(lon, lat) {
    const cell = data?.cells.find(({ bounds: [west, south, east, north] }) =>
      west <= lon && lon < east && south <= lat && lat < north,
    );
    return cell ? { cell, amount: totalSnow(cell, end, Number(period.value)) } : null;
  }

  function sectionDetails() {
    legend.replaceChildren();
    if (!data) return;
    if (active === 'depth') {
      for (const item of data.legend) {
        const label = document.createElement('span');
        const swatch = document.createElement('img');
        swatch.src = 'data:image/png;base64,' + item.imageData;
        swatch.alt = '';
        const limits = item.label.split(/\s+-\s+/).map(Number);
        const text = useMetric() && limits.every(Number.isFinite)
          ? limits.map(inches => (inches * 2.54).toFixed(inches < 1 ? 1 : 0)).join('–') : item.label;
        label.append(swatch, text);
        legend.append(label);
      }
      legend.setAttribute('aria-label', 'NOAA snow depth bands in ' + (useMetric() ? 'centimeters' : 'inches'));
    } else {
      for (const [meters, color] of FORECAST_STOPS) {
        const item = document.createElement('span');
        const swatch = document.createElement('i');
        swatch.style.backgroundColor = color;
        const amount = meters === 0 ? '0' : meters === .00001 ? 'Trace+' : snowText(meters, useMetric()) + '+';
        item.append(swatch, amount);
        legend.append(item);
      }
      legend.setAttribute('aria-label', 'Forecast snowfall bands');
    }
    get('snow-unit').textContent = active === 'depth' ? (useMetric() ? 'cm' : 'in') : '';
    if (point) updatePoint();
  }

  function updateTimeline(reset = false) {
    times = data.endTimes.filter(time => time - Number(period.value) * HOUR >=
      Math.floor(data.retrievedAt / HOUR) * HOUR);
    if (reset) slider.value = '0';
    slider.max = String(Math.max(0, times.length - 1));
    slider.disabled = !times.length;
    end = times[Number(slider.value)];
    get('snow-window').textContent = Number.isFinite(end) ? windowLabel() : 'No forecast window available';
    slider.setAttribute('aria-valuetext', get('snow-window').textContent);
    get('snow-prev').disabled = !Number(slider.value);
    get('snow-next').disabled = Number(slider.value) >= Number(slider.max);
    if (point) updatePoint();
    redraw();
  }

  function updatePoint() {
    if (!point || !data) return;
    const [lon, lat] = point.coordinates;
    if (active === 'depth') {
      selection.textContent = point.pending ? 'Reading NOAA estimate…' : point.depth === null
        ? 'Snow depth unavailable at this point.' : 'Estimated snow depth · ' + snowText(point.depth, useMetric());
      return;
    }
    const result = forecastAt(lon, lat);
    if (!result || result.amount === null) {
      selection.textContent = 'Forecast unavailable at this point for the selected hours.';
      return;
    }
    const { cell, amount } = result;
    const height = useMetric() ? cell.elevation + ' m' : Math.round(cell.elevation * 3.28084) + ' ft';
    selection.textContent = snowText(amount, useMetric()) + ' new snow · ' + height + ' terrain sample, ' +
      cell.lat.toFixed(4) + ', ' + cell.lon.toFixed(4);
  }

  async function inspect(lon, lat) {
    if (!active || !data) return;
    const ticket = ++pointRequestId;
    point = { coordinates: [lon, lat], pending: active === 'depth', depth: null };
    updatePoint();
    if (active === 'depth') {
      const result = await identifySnowDepth(lon, lat, bounds, data).catch(() => null);
      if (ticket !== pointRequestId) return;
      point.depth = result;
      point.pending = false;
      updatePoint();
    }
  }

  function sourceLine(description) {
    const source = OPTIONS[active];
    const link = document.createElement('a');
    link.href = source.link;
    link.textContent = source.source;
    info.replaceChildren(link);
    if (active === 'forecast') {
      const license = document.createElement('a');
      license.href = 'https://creativecommons.org/licenses/by/4.0/';
      license.textContent = 'CC BY 4.0';
      info.append(' · ', license);
    }
    info.append(document.createElement('br'), description);
  }

  async function toggle(layer) {
    const ticket = ++requestId;
    pointRequestId++;
    active = layer === 'terrain' || layer === active ? null : layer;
    data = null;
    point = null;
    resetPoint();
    panel.hidden = !active;
    controls.hidden = true;
    legend.replaceChildren();
    selection.textContent = '';
    get('snow-unit').textContent = '';
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.snow === (active || 'terrain')));
    redraw();
    if (!active) return;
    const type = active;
    sourceLine('Loading the latest data…');
    try {
      let candidate = cache[type];
      if (!candidate || Date.now() - candidate.retrievedAt > 15 * 60_000) {
        candidate = await (type === 'depth' ? fetchSnowDepth(bounds, size) : fetchNewSnow(bounds, elevationAt));
        cache[type] = candidate;
      }
      if (ticket !== requestId) return;
      data = candidate;
      if (active === 'depth') {
        const age = Date.now() - data.validAt;
        sourceLine('Estimated depth valid ' + stamp(data.validAt) + (age > 48 * HOUR ? ' · Older analysis' : ''));
      } else {
        sourceLine('Retrieved ' + stamp(data.retrievedAt) + ' · Elevation-adjusted sample tiles');
        controls.hidden = false;
        updateTimeline(true);
      }
      selection.textContent = 'Select a spot or a trail to inspect snow.';
      sectionDetails();
      redraw();
    } catch (error) {
      if (ticket !== requestId) return;
      sourceLine('Layer unavailable. Toggle it off and on to retry.');
      console.warn(error);
    }
  }

  function paint(ctx) {
    if (!data) return;
    ctx.save();
    if (active === 'depth') {
      const [west, south, east, north] = data.bounds;
      const [left, top] = toMap(west, north);
      const [right, bottom] = toMap(east, south);
      ctx.imageSmoothingEnabled = false;
      ctx.globalAlpha = .7;
      ctx.drawImage(data.image, left, top, right - left, bottom - top);
    } else {
      for (const cell of data.cells) {
        const amount = totalSnow(cell, end, Number(period.value));
        if (amount === null) continue;
        const [west, south, east, north] = cell.bounds;
        const [left, top] = toMap(west, north);
        const [right, bottom] = toMap(east, south);
        ctx.fillStyle = forecastColor(amount);
        ctx.globalAlpha = amount === 0 ? .24 : .65;
        ctx.fillRect(left, top, right - left, bottom - top);
        ctx.globalAlpha = .45;
        ctx.lineWidth = 6;
        ctx.strokeStyle = '#34526d';
        ctx.strokeRect(left, top, right - left, bottom - top);
      }
    }
    ctx.restore();
  }

  slider.addEventListener('input', () => updateTimeline());
  period.addEventListener('change', () => updateTimeline());
  get('snow-prev').addEventListener('click', () => { slider.stepDown(); updateTimeline(); });
  get('snow-next').addEventListener('click', () => { slider.stepUp(); updateTimeline(); });
  for (const button of buttons) button.addEventListener('click', () => toggle(button.dataset.snow));
  return {
    paint, inspect, active: () => active, refreshUnits: sectionDetails,
    load() { if (Object.hasOwn(OPTIONS, initial)) toggle(initial); },
    forecastText(lon, lat) {
      if (active !== 'forecast' || !data) return '';
      const result = forecastAt(lon, lat);
      return !result || result.amount === null ? ' · No forecast' : ' · ' + snowText(result.amount, useMetric()) + ' new';
    },
  };
}
