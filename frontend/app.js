import { fetchForecastData, fetchResortRegistry, isGitHubPages } from './api.js';

(() => {
  const MODELS = {
    gfs_global: { label: 'NOAA GFS', color: 'pine' },
    ecmwf_ifs025: { label: 'ECMWF IFS', color: 'blue' },
    ncep_nbm_conus: { label: 'NOAA NBM', color: 'sky' },
    ncep_rrfs_conus: { label: 'NOAA RRFS', color: 'orange' },
  };
  const state = { unit: 'imperial', selectedModels: ['gfs_global', 'ecmwf_ifs025'], forecast: null, resort: null, resorts: [], staticMode: false };
  const $ = (selector) => document.querySelector(selector);
  const select = $('#resort-select');
  const message = $('#page-message');
  const content = $('#forecast-content');

  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  }

  function finiteNumber(value) {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function safeHttpUrl(value) {
    if (!value) return null;
    try {
      const url = new URL(value, window.location.origin);
      return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
    } catch {
      return null;
    }
  }

  function setMessage(text, type = 'loading') {
    message.className = `message-banner${type === 'error' ? ' is-error' : ''}`;
    message.replaceChildren();
    if (type === 'loading') {
      const loader = document.createElement('span');
      loader.className = 'loader';
      loader.setAttribute('aria-hidden', 'true');
      message.append(loader);
    }
    const copy = document.createElement('span');
    copy.textContent = text;
    message.append(copy);
    message.hidden = false;
    content.hidden = true;
  }

  function hideMessage() {
    message.hidden = true;
    message.classList.add('is-hidden');
    content.hidden = false;
  }

  function unit(value, type, digits = 0) {
    const n = finiteNumber(value);
    if (n === null) return '—';
    if (state.unit === 'imperial') {
      if (type === 'temperature') return `${(n * 9 / 5 + 32).toFixed(digits)}°F`;
      if (type === 'snow') return `${(n / 25.4).toFixed(digits)} in`;
      if (type === 'wind') return `${(n * 2.236936).toFixed(digits)} mph`;
      if (type === 'elevation') return `${(n * 3.28084).toLocaleString('en-US', { maximumFractionDigits: 0 })} ft`;
      if (type === 'distance') return `${(n * 3.28084).toLocaleString('en-US', { maximumFractionDigits: 0 })} ft`;
    } else {
      if (type === 'temperature') return `${n.toFixed(digits)}°C`;
      if (type === 'snow') return `${(n / 10).toFixed(digits)} cm`;
      if (type === 'wind') return `${n.toFixed(digits)} m/s`;
      if (type === 'elevation') return `${n.toLocaleString('en-US', { maximumFractionDigits: 0 })} m`;
      if (type === 'distance') return `${n.toLocaleString('en-US', { maximumFractionDigits: 0 })} m`;
    }
    if (type === 'probability') return `${n.toFixed(digits)}%`;
    if (type === 'humidity') return `${n.toFixed(digits)}%`;
    if (type === 'precip') return `${n.toFixed(digits)} mm`;
    return `${n.toFixed(digits)}`;
  }

  function localTime(value, options = {}) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return new Intl.DateTimeFormat('en-US', { timeZone: state.forecast?.timezone || 'America/Los_Angeles', ...options }).format(date);
  }

  function dateLabel(value, options = { weekday: 'short', month: 'short', day: 'numeric' }) {
    if (!value) return '—';
    const d = new Date(`${value}T12:00:00`);
    if (Number.isNaN(d.getTime())) return value;
    return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options }).format(d);
  }

  function seasonStatusText(resort) {
    const status = String(resort?.operating_status || '').toLowerCase();
    if (!status || ['unknown', 'not_verified', 'not_independently_verified'].includes(status)) {
      return resort?.status_source_url || resort?.daily_conditions_url
        ? 'Season status has not been independently verified. See official source links for current operations.'
        : 'Season status has not been verified; an official operations source has not been added yet.';
    }
    let label = status.replaceAll('_', ' ');
    label = label.replace(/^open for (\d{4}) (\d{2}) season$/, 'Open for $1/$2 season');
    label = label.charAt(0).toUpperCase() + label.slice(1);
    const checked = resort?.status_checked_at ? ` · source checked ${dateLabel(resort.status_checked_at, { month: 'short', day: 'numeric', year: 'numeric' })}` : '';
    return `Season status: ${label}${checked}. This is not live lift-by-lift status; see the daily mountain report.`;
  }

  function updateResortLinks(resort) {
    const daily = safeHttpUrl(resort?.daily_conditions_url);
    const source = safeHttpUrl(resort?.status_source_url);
    const dailyLink = $('#daily-conditions-link');
    const sourceLink = $('#status-source-link');
    dailyLink.hidden = !daily;
    sourceLink.hidden = !source;
    if (daily) dailyLink.href = daily;
    if (source) sourceLink.href = source;
  }

  function cacheAge(seconds) {
    const age = finiteNumber(seconds);
    if (age === null) return 'age unknown';
    if (age < 60) return `${Math.max(0, Math.floor(age))}s old`;
    if (age < 3600) return `${Math.floor(age / 60)}m old`;
    if (age < 86400) return `${Math.floor(age / 3600)}h ${Math.floor((age % 3600) / 60)}m old`;
    return `${Math.floor(age / 86400)}d old`;
  }

  function cacheStateText(data) {
    const cache = data?.cache || {};
    const models = enabledLocations().flatMap((location) => location.models || []);
    let stale = false;
    const parts = state.selectedModels.map((modelId) => {
      const label = MODELS[modelId]?.label || modelId;
      const entry = cache[modelId];
      const model = models.find((item) => item.id === modelId);
      if (!entry) return `${label}: ${model?.available ? 'retrieved · age unavailable' : 'unavailable'}`;
      if (entry.status === 'hit') return `${label}: cached ${cacheAge(entry.age_seconds)}`;
      if (entry.status === 'refreshed') return `${label}: retrieved just now`;
      if (entry.status === 'stale_fallback') {
        stale = true;
        return `${label}: stale cache ${cacheAge(entry.age_seconds)} · refresh failed`;
      }
      if (entry.status === 'unavailable') return `${label}: unavailable`;
      return `${label}: ${entry.status || 'availability unknown'}`;
    });
    const available = models.some((model) => state.selectedModels.includes(model.id) && model.available);
    const wrapper = $('#data-state').closest('.provenance-state');
    wrapper.classList.toggle('is-stale', stale);
    wrapper.classList.toggle('is-unavailable', !available);
    return parts.length ? parts.join(' · ') : 'No model selected';
  }

  function timeWindow() {
    const allTimes = (state.forecast?.locations || []).flatMap((location) => (location.models || [])
      .filter((model) => model.available && state.selectedModels.includes(model.id))
      .flatMap((model) => (model.hourly || []).map((row) => row.time).filter(Boolean)));
    if (!allTimes.length) return 'Not available';
    const sorted = [...new Set(allTimes)].sort();
    const first = localTime(sorted[0], { month: 'short', day: 'numeric' });
    const last = localTime(sorted[sorted.length - 1], { month: 'short', day: 'numeric' });
    return `${first} — ${last}`;
  }

  function enabledLocations() {
    return (state.forecast?.locations || []).filter((location) => Array.isArray(location.models));
  }

  function modelsFor(location) {
    return (location?.models || []).filter((model) => state.selectedModels.includes(model.id));
  }

  function rowsInNextHours(rows, hours = 24) {
    const start = Date.now();
    const end = start + hours * 60 * 60 * 1000;
    return (rows || []).filter((row) => {
      const timestamp = Date.parse(row.time);
      return Number.isFinite(timestamp) && timestamp >= start && timestamp < end;
    });
  }

  function sumField(rows, field) {
    const sourceRows = rows || [];
    const values = sourceRows.map((row) => finiteNumber(row[field]));
    if (!values.length || values.some((value) => value === null)) return null;
    return values.reduce((sum, value) => sum + value, 0);
  }

  function commonNextDaySnow(models) {
    const available = models.filter((model) => model.available);
    if (available.length < 2) return null;
    const maps = available.map((model) => new Map(rowsInNextHours(model.hourly)
      .map((row) => [row.time, finiteNumber(row.snowfall_mm)])
      .filter(([, value]) => value !== null)));
    const commonTimes = [...maps[0].keys()].filter((time) => maps.slice(1).every((map) => map.has(time))).sort();
    if (!commonTimes.length) return null;
    const totals = maps.map((map) => commonTimes.reduce((sum, time) => sum + (Number.isFinite(map.get(time)) ? map.get(time) : 0), 0));
    return { spread: Math.max(...totals) - Math.min(...totals), totals };
  }

  function pickBase() {
    const locations = enabledLocations();
    return locations.find((x) => x.id === 'base') || locations[0] || null;
  }

  function summarize() {
    const base = pickBase();
    const models = modelsFor(base || {}).filter((model) => model.available);
    const avgWindow = (values) => {
      const valid = values.filter(Number.isFinite);
      return valid.length ? unit(valid.reduce((sum, value) => sum + value, 0) / valid.length, 'snow', 1) : '—';
    };
    const sumHorizonHours = (model, hours) => {
      const slice = rowsInNextHours(model?.hourly, hours);
      return slice.length >= hours ? sumField(slice.slice(0, hours), 'snowfall_mm') : null;
    };
    const snow24 = models.map((model) => sumHorizonHours(model, 24));
    const snow72 = models.map((model) => sumHorizonHours(model, 72));
    const snow7d = models.map((model) => {
      const rows = model.daily || [];
      return rows.length >= 7 ? sumField(rows.slice(0, 7), 'snowfall_mm') : null;
    });
    const snow14d = models.map((model) => {
      const rows = model.daily || [];
      return rows.length >= 14 ? sumField(rows.slice(0, 14), 'snowfall_mm') : null;
    });

    const commonSpread = commonNextDaySnow(models);
    const spread = commonSpread?.spread ?? null;
    const maxWind = models.flatMap((model) => rowsInNextHours(model.hourly, 72)
      .map((row) => finiteNumber(row.wind_gusts_m_s))
      .filter((value) => value !== null));
    const forecastModels = (state.forecast?.locations || []).flatMap((location) => location.models || []).filter((m) => state.selectedModels.includes(m.id));
    const availableModels = [...new Set(forecastModels.filter((m) => m.available).map((m) => m.id))];
    const totalModels = state.selectedModels.length;
    const spreadText = spread === null ? '—' : unit(spread, 'snow', 1);
    const gustText = maxWind.length ? unit(Math.max(...maxWind), 'wind', 0) : '—';
    const noteText = (availableModels.length === 0)
      ? 'No selected model is available'
      : `${availableModels.length} of ${totalModels} selected model${totalModels === 1 ? '' : 's'} available`;

    $('#summary-grid').innerHTML = [
      `<div class="summary-cell"><div class="summary-label">24-hour total snow</div><div class="summary-value">${escapeHTML(avgWindow(snow24))}</div><div class="summary-note">Base average · 24h model spread ${escapeHTML(spreadText)}</div></div>`,
      `<div class="summary-cell"><div class="summary-label">72-hour total snow</div><div class="summary-value">${escapeHTML(avgWindow(snow72))}</div><div class="summary-note">Next 72h · peak gust ${escapeHTML(gustText)}</div></div>`,
      `<div class="summary-cell"><div class="summary-label">7-day total snow</div><div class="summary-value">${escapeHTML(avgWindow(snow7d))}</div><div class="summary-note">First 7 local days across long-range models</div></div>`,
      `<div class="summary-cell"><div class="summary-label">14-day total snow</div><div class="summary-value">${escapeHTML(avgWindow(snow14d))}</div><div class="summary-note">${escapeHTML(noteText)}</div></div>`,
    ].join('');
  }

  function renderChart() {
    const base = pickBase();
    const models = modelsFor(base || {}).filter((model) => model.available);
    const columns = models.map((model) => ({
      ...model,
      values: (model.daily || []).slice(0, 15).map((row) => ({ date: row.date, snow: finiteNumber(row.snowfall_mm) })),
    }));
    const hasData = columns.some((model) => model.values.some((row) => row.snow !== null));
    const colorClass = (id) => {
      const c = MODELS[id]?.color;
      return c && c !== 'pine' ? ` ${c}` : '';
    };
    $('#chart-legend').innerHTML = columns.map((model) => {
      return `<span class="legend-item"><i class="legend-swatch${colorClass(model.id)}" aria-hidden="true"></i>${escapeHTML(MODELS[model.id]?.label || model.label || model.id)}</span>`;
    }).join('');
    $('#snow-chart').replaceChildren();
    $('#snow-chart-empty').hidden = hasData;
    $('#snow-chart').hidden = !hasData;
    $('#chart-table-wrap').hidden = !hasData;
    if (!hasData) return;

    const allValues = columns.flatMap((model) => model.values.map((row) => row.snow).filter((value) => value !== null));
    const max = Math.max(1, ...allValues);
    const dates = columns.flatMap((model) => model.values.map((row) => row.date).filter(Boolean));
    const uniqueDates = [...new Set(dates)].slice(0, 15);
    uniqueDates.forEach((date) => {
      const col = document.createElement('div');
      col.className = 'day-column';
      const bars = document.createElement('div');
      bars.className = 'day-values';
      bars.setAttribute('aria-hidden', 'true');
      columns.forEach((model) => {
        const row = model.values.find((value) => value.date === date);
        const value = row?.snow ?? null;
        const track = document.createElement('div');
        track.className = 'bar-track';
        const bar = document.createElement('div');
        bar.className = `bar${colorClass(model.id)}${value === null ? ' is-missing' : ''}`;
        bar.style.height = value === null ? '3px' : `${Math.max(1, (value / max) * 100)}%`;
        if (value === null) bar.title = `${MODELS[model.id]?.label || model.id}: snowfall unavailable`;
        track.append(bar);
        bars.append(track);
      });
      const label = document.createElement('div');
      label.className = 'day-label';
      label.textContent = dateLabel(date, { weekday: 'short', day: 'numeric' });
      col.append(bars, label);
      $('#snow-chart').append(col);
    });
    const rows = uniqueDates.map((date) => {
      const cols = columns.map((model) => {
        const value = model.values.find((x) => x.date === date)?.snow;
        return `<td>${value !== null && value !== undefined ? escapeHTML(unit(value, 'snow', 1)) : '—'}</td>`;
      }).join('');
      return `<tr><td>${escapeHTML(dateLabel(date))}</td>${cols}</tr>`;
    }).join('');
    const headers = columns.map((model) => `<th scope="col">${escapeHTML(MODELS[model.id]?.label || model.id)}</th>`).join('');
    $('#chart-table-wrap').innerHTML = `<table class="data-table"><caption class="sr-only">Daily snowfall forecast values at ${escapeHTML(base?.name || 'base elevation')}</caption><thead><tr><th scope="col">Local date</th>${headers}</tr></thead><tbody>${rows}</tbody></table>`;
    $('#snow-chart').setAttribute('aria-label', `Daily snowfall chart at ${base?.name || 'base'}: ${columns.map((m) => MODELS[m.id]?.label || m.id).join(' compared with ')}. See data table below.`);
  }

  function renderElevations() {
    const locations = enabledLocations();
    const cards = locations.map((location) => {
      const model = modelsFor(location).find((m) => m.available && (m.hourly || []).length) || modelsFor(location).find((m) => m.available);
      const row = rowsInNextHours(model?.hourly, 24)[0];
      const h72 = rowsInNextHours(model?.hourly, 72);
      const snow72 = h72.length >= 72 ? sumField(h72.slice(0, 72), 'snowfall_mm') : null;
      const snow7d = (model?.daily || []).length >= 7 ? sumField(model.daily.slice(0, 7), 'snowfall_mm') : null;
      const elevationM = finiteNumber(location.elevation_m);
      const latitude = finiteNumber(location.latitude);
      const longitude = finiteNumber(location.longitude);
      const elevation = elevationM !== null ? unit(elevationM, 'elevation') : 'Elevation unavailable';
      const coord = latitude !== null && longitude !== null
        ? `${latitude.toFixed(3)}°, ${longitude.toFixed(3)}°` : 'Coordinates unavailable';
      const readings = [
        ['72H SNOW', snow72 !== null ? unit(snow72, 'snow', 1) : '—'],
        ['7D SNOW', snow7d !== null ? unit(snow7d, 'snow', 1) : '—'],
        ['AIR TEMP', row ? unit(row.temperature_c, 'temperature', 0) : '—'],
        ['0°C LEVEL', row ? unit(row.freezing_level_m, 'elevation') : '—'],
        ['WIND', row ? unit(row.wind_speed_m_s, 'wind', 0) : '—'],
        ['SNOW / HOUR', row ? unit(row.snowfall_mm, 'snow', 1) : '—'],
      ];
      const details = readings.map(([label, value]) => `<div><span class="reading-label">${label}</span><span class="reading-value${value === '—' ? ' missing' : ''}">${escapeHTML(value === '—' ? 'Unavailable' : value)}</span></div>`).join('');
      const provider = model ? (MODELS[model.id]?.label || model.label || model.id) : 'No selected model available';
      const note = location.metadata_note
        ? `<p class="elevation-note">${escapeHTML(location.metadata_note)}</p>` : '';
      const coordinateSource = safeHttpUrl(location.coordinate_source_url);
      const elevationSource = safeHttpUrl(location.elevation_source_url);
      const sources = [...new Set([coordinateSource, elevationSource].filter(Boolean))];
      const sourceLinks = sources.map((href, index) => `<a href="${escapeHTML(href)}" target="_blank" rel="noreferrer">${sources.length === 1 ? 'Location and elevation source' : index === 0 ? 'Coordinate source' : 'Elevation source'}</a>`).join(' · ');
      const sourceMarkup = sourceLinks ? `<p class="elevation-sources">${sourceLinks}</p>` : '';
      return `<article class="elevation-card"><div class="elevation-top"><h4 class="elevation-name">${escapeHTML(location.name || location.id)}</h4><span class="elevation-altitude">${escapeHTML(elevation)}</span></div><p class="elevation-coord">${escapeHTML(coord)}</p>${note}${sourceMarkup}<div class="elevation-reading">${details}</div><span class="elevation-model">${escapeHTML(provider)} · ${row?.time ? `valid ${escapeHTML(localTime(row.time, { weekday: 'short', hour: 'numeric' }))}` : 'no valid time'}</span></article>`;
    });
    $('#elevation-grid').innerHTML = cards.length ? cards.join('') : '<div class="empty-state">No elevation locations are available for this resort.</div>';
  }

  function renderComparison() {
    const base = pickBase();
    if (!base) {
      $('#comparison-table-wrap').innerHTML = '<div class="empty-state">No location data is available.</div>';
      return;
    }
    const models = modelsFor(base);
    const rows = [
      ['Status', (m) => m.available ? 'Available' : 'Unavailable'],
      ['Next 24h snowfall', (m) => {
        if (!m.available) return '—';
        const h24 = rowsInNextHours(m.hourly, 24);
        return h24.length >= 24 ? unit(sumField(h24.slice(0, 24), 'snowfall_mm'), 'snow', 1) : '—';
      }],
      ['Next 72h snowfall', (m) => {
        if (!m.available) return '—';
        const h72 = rowsInNextHours(m.hourly, 72);
        return h72.length >= 72 ? unit(sumField(h72.slice(0, 72), 'snowfall_mm'), 'snow', 1) : '—';
      }],
      ['7-day snowfall', (m) => m.available && (m.daily || []).length >= 7 ? unit(sumField(m.daily.slice(0, 7), 'snowfall_mm'), 'snow', 1) : '—'],
      ['14-day snowfall', (m) => m.available && (m.daily || []).length >= 14 ? unit(sumField(m.daily.slice(0, 14), 'snowfall_mm'), 'snow', 1) : '—'],
      ['Next 72h liquid precip', (m) => m.available ? unit(sumField(rowsInNextHours(m.hourly, 72), 'precipitation_mm'), 'precip', 0) : '—'],
      ['Next forecast hour · air temp', (m) => m.available ? unit(rowsInNextHours(m.hourly, 48)[0]?.temperature_c, 'temperature', 0) : '—'],
      ['Peak gust · next 72h', (m) => {
        if (!m.available) return '—';
        const speeds = rowsInNextHours(m.hourly, 72)
          .map((r) => finiteNumber(r.wind_gusts_m_s))
          .filter((value) => value !== null);
        return speeds.length ? unit(Math.max(...speeds), 'wind', 0) : '—';
      }],
    ];
    const colorClass = (id) => {
      const c = MODELS[id]?.color;
      return c && c !== 'pine' ? ` ${c}` : '';
    };
    const headerModels = models.map((model) => `<th scope="col"><span class="model-pill${colorClass(model.id)}">${escapeHTML(MODELS[model.id]?.label || model.label || model.id)}</span></th>`).join('');
    const body = rows.map(([label, get]) => `<tr><td>${escapeHTML(label)}</td>${models.map((model) => `<td>${model.available ? escapeHTML(get(model)) : `<span class="model-unavailable">${escapeHTML(model.error || 'Unavailable')}</span>`}</td>`).join('')}</tr>`).join('');
    const noSelectedModels = !models.length;
    $('#comparison-table-wrap').innerHTML = noSelectedModels
      ? '<div class="empty-state">Select at least one model to compare.</div>'
      : `<table class="comparison-table"><caption class="sr-only">Forecast model comparison at ${escapeHTML(base.name || 'base elevation')}</caption><thead><tr><th scope="col">${escapeHTML(base.name || 'Location')}</th>${headerModels}</tr></thead><tbody>${body}</tbody></table>`;
  }

  function renderProvenance() {
    const data = state.forecast;
    const source = data?.source || {};
    const sourceHref = safeHttpUrl(source.url);
    const licenseHref = safeHttpUrl(source.license_url);
    const sourceUrl = sourceHref ? `<a href="${escapeHTML(sourceHref)}" target="_blank" rel="noreferrer">${escapeHTML(source.name || 'Forecast source')}</a>` : escapeHTML(source.name || 'Source unavailable');
    $('#source-name').innerHTML = sourceUrl;
    $('#retrieved-time').textContent = data?.retrieved_at ? localTime(data.retrieved_at, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : 'Unavailable';
    $('#forecast-window').textContent = timeWindow();
    $('#data-state').textContent = cacheStateText(data);
    updateResortLinks(data?.resort || state.resort);
    const license = source.license ? `${source.license}` : 'License details unavailable';
    const attribution = source.attribution ? `${source.attribution} ` : '';
    const modified = source.modifications ? `AlpineIQ modified these data for display: ${source.modifications}` : 'AlpineIQ converts provider snowfall units for display; forecasts remain provider output.';
    const archiveNote = data?.archive_status === 'not_available' ? ' Static GitHub Pages mode does not save forecasts to a server archive.' : '';
    $('#source-footer').innerHTML = `${attribution}${escapeHTML(source.name || 'Forecast source')} · ${escapeHTML(license)}. ${escapeHTML(modified)}${licenseHref ? ` <a href="${escapeHTML(licenseHref)}" target="_blank" rel="noreferrer">License terms</a>.` : ''}${escapeHTML(archiveNote)}`;
  }

  function render() {
    const resort = state.forecast?.resort || state.resort || {};
    $('#resort-name').textContent = resort.name || 'Mountain forecast';
    $('#resort-region').textContent = resort.region || 'Tahoe forecast';
    $('#resort-subtitle').textContent = `${seasonStatusText(resort)} Forecasts are provider output by location.`;
    updateResortLinks(resort);
    renderProvenance();
    summarize();
    renderChart();
    renderElevations();
    renderComparison();
    hideMessage();
  }

  async function loadForecast(slug, { initial = false } = {}) {
    const resort = state.resorts.find((item) => item.slug === slug) || null;
    state.resort = resort;
    if (!resort?.forecast_available) {
      state.forecast = null;
      $('#resort-name').textContent = resort?.name || 'Select a resort';
      $('#resort-region').textContent = resort?.region || 'Tahoe forecast';
      $('#resort-subtitle').textContent = seasonStatusText(resort);
      updateResortLinks(resort);
      setMessage(resort?.unavailable_reason || 'A forecast source has not been verified for this resort yet.', 'error');
      return;
    }
    const modelParams = state.selectedModels.join(',');
    if (!modelParams) {
      setMessage('Select at least one model to load its forecast.', 'error');
      return;
    }
    setMessage(`Loading ${resort.name} from the selected forecast models…`);
    try {
      const data = await fetchForecastData(slug, resort, state.selectedModels, { staticMode: state.staticMode });
      if (data.no_data) throw new Error('All selected forecast models are unavailable.');
      state.forecast = data;
      state.resort = data.resort || resort;
      render();
    } catch (error) {
      state.forecast = null;
      setMessage(`Forecast service unavailable: ${error?.message || 'No response from the AlpineIQ API.'} Retry when the API is reachable.`, 'error');
      if (!initial) {
        $('#resort-name').textContent = resort.name;
        $('#resort-region').textContent = resort.region || 'Tahoe forecast';
        $('#resort-subtitle').textContent = seasonStatusText(resort);
        updateResortLinks(resort);
      }
    }
  }

  async function loadResorts() {
    try {
      state.staticMode = isGitHubPages();
      state.resorts = await fetchResortRegistry({ staticMode: state.staticMode });
      if (!state.resorts.length) throw new Error('The resort registry returned no resorts.');
      select.replaceChildren();
      state.resorts.forEach((resort) => {
        const option = document.createElement('option');
        option.value = resort.slug;
        const unavailable = resort.forecast_available === false ? ' · forecast not available' : '';
        option.textContent = `${resort.name}${unavailable}`;
        option.disabled = false;
        select.append(option);
      });
      const firstAvailable = state.resorts.find((resort) => resort.forecast_available);
      if (!firstAvailable) {
        setMessage('The resort registry is available, but no forecast source is enabled yet.', 'error');
        return;
      }
      select.value = firstAvailable.slug;
      await loadForecast(firstAvailable.slug, { initial: true });
    } catch (error) {
      select.innerHTML = '<option value="">Resort registry unavailable</option>';
      setMessage(`AlpineIQ resort data is unavailable: ${error?.message || 'No resort data received.'} Refresh when the data source is reachable.`, 'error');
    }
  }

  document.querySelectorAll('.unit-button').forEach((button) => {
    button.addEventListener('click', () => {
      state.unit = button.dataset.unit;
      document.querySelectorAll('.unit-button').forEach((peer) => {
        const active = peer === button;
        peer.classList.toggle('is-active', active);
        peer.setAttribute('aria-pressed', String(active));
      });
      if (state.forecast) render();
    });
  });
  document.querySelectorAll('.model-check input').forEach((input) => {
    input.addEventListener('change', () => {
      state.selectedModels = [...document.querySelectorAll('.model-check input:checked')].map((item) => item.value);
      loadForecast(select.value);
    });
  });
  select.addEventListener('change', () => loadForecast(select.value));
  $('#refresh-button').addEventListener('click', () => select.value && loadForecast(select.value));
  loadResorts();
})();
