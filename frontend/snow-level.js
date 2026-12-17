import { overlaps } from './snow-scale.js';

export function snowLevelAt(cell, time) {
  if (!(cell?.precipByEnd?.get(time) > 0)) return null;
  const level = cell.snowLevelByEnd?.get(time);
  return Number.isFinite(level) ? level : null;
}

export function chooseSnowLevelFrame(forecast, area, isInWindow) {
  const cells = forecast.cells.filter(cell => overlaps(cell.bounds, area));
  return forecast.endTimes.find(time => isInWindow(time) && cells.some(cell => snowLevelAt(cell, time) !== null));
}

// Evaluate the published level against terrain. Colors encode only which side
// of the threshold the ground falls on, never a snowfall amount.
export function projectSnowLevel(forecast, time, width, height, elevationAt) {
  const { columns, rows, west, south, east, north } = forecast.grid;
  const levels = forecast.cells.map(cell => snowLevelAt(cell, time));
  const zones = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const northFraction = (y + .5) / height;
    const row = rows - 1 - Math.floor(northFraction * rows);
    const lat = north - northFraction * (north - south);
    for (let x = 0; x < width; x++) {
      const eastFraction = (x + .5) / width;
      const col = Math.floor(eastFraction * columns);
      const level = levels[row * columns + col];
      if (level === null) continue;
      const elevation = elevationAt(west + eastFraction * (east - west), lat);
      if (!Number.isFinite(elevation)) continue;
      zones[y * width + x] = elevation < level ? 1 : 2;
    }
  }
  return zones;
}
