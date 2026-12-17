import { HOUR } from './snow-data.js';

export function firstForecastHour(data) {
  return Math.floor(data.retrievedAt / HOUR) * HOUR + HOUR;
}

export function timelineFrames(data, horizon, { instantaneous, mode, stepHours }) {
  if (!data) return [];
  if (horizon.type === 'days' && !instantaneous) return data.dates.slice(0, horizon.value);
  const first = firstForecastHour(data);
  const available = data.endTimes.at(-1);
  const horizonHours = horizon.value * (horizon.type === 'days' ? 24 : 1);
  const last = Math.min(available, first + (horizonHours - 1) * HOUR);
  const start = first + (mode === 'step' && !instantaneous ? stepHours - 1 : 0) * HOUR;
  if (!Number.isFinite(last) || last < start) return [];
  return Array.from({ length: Math.floor((last - start) / HOUR) + 1 }, (_, index) => start + index * HOUR);
}
