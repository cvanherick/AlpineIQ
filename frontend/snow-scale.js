const COLORS = ['#95d4df', '#559dc9', '#3f72c0', '#594daf', '#832d87'];
export const ZERO_COLOR = '#dce5e4';

export function overlaps(a, b) {
  return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
}

export function buildSnowScale(cells, valueAt, resortBounds) {
  const sourcePoints = new Set();
  const values = [];
  for (const cell of cells) {
    if (!overlaps(cell.bounds, resortBounds)) continue;
    const value = valueAt(cell);
    if (!Number.isFinite(value)) continue;
    values.push(value);
    if (Number.isFinite(cell.gridLatitude) && Number.isFinite(cell.gridLongitude)) {
      sourcePoints.add(`${cell.gridLatitude},${cell.gridLongitude}`);
    }
  }
  if (!values.length) return { range: null, sourceCount: 0, grades: [], color: () => ZERO_COLOR };
  const range = [Math.min(...values), Math.max(...values)];
  const positive = values.filter(value => value > 0);
  const grades = range[0] === 0 ? [{ from: 0, color: ZERO_COLOR }] : [];
  if (positive.length) {
    const low = Math.min(...positive);
    const high = range[1];
    if (low === high) {
      grades.push({ from: low, color: COLORS[2] });
    } else {
      COLORS.forEach((color, index) => {
        grades.push({ from: low + (high - low) * index / (COLORS.length - 1), color });
      });
    }
  }
  return {
    range, grades, sourceCount: sourcePoints.size,
    color(value) {
      if (value === 0) return ZERO_COLOR;
      return grades.findLast(grade => grade.from > 0 && value >= grade.from)?.color ??
        (positive.length ? COLORS[0] : COLORS[2]);
    },
  };
}

const DEPTH_COLORS = [
  [221, 240, 239], [145, 205, 226], [76, 147, 203], [75, 89, 178], [116, 47, 133],
];

export function depthColor(range, value) {
  const [low, high] = range;
  const proportion = low === high ? (low > 0 ? .5 : 0) :
    Math.max(0, Math.min(1, (value - low) / (high - low)));
  const last = DEPTH_COLORS.length - 1;
  const stop = proportion * last;
  const lower = Math.min(last - 1, Math.floor(stop));
  const fraction = stop - lower;
  const rgb = DEPTH_COLORS[lower].map((channel, i) =>
    Math.round(channel + (DEPTH_COLORS[lower + 1][i] - channel) * fraction),
  );
  return 'rgb(' + rgb.join(',') + ')';
}

function interpolateStops(stops, value) {
  if (!Number.isFinite(value)) return null;
  if (value <= stops[0].at) return stops[0].rgba;
  const tail = stops[stops.length - 1];
  if (value >= tail.at) return tail.rgba;
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (value >= a.at && value <= b.at) {
      const t = (value - a.at) / (b.at - a.at || 1);
      return a.rgba.map((c, idx) => Math.round(c + (b.rgba[idx] - c) * t));
    }
  }
  return tail.rgba;
}

// OpenSnow-inspired physical snowfall scale (meters of snow depth).
const SNOW_STOPS = [
  { at: 0, rgba: [224, 232, 236, 45] },
  { at: 0.002, rgba: [167, 228, 246, 165] },  // ~0.1 in
  { at: 0.025, rgba: [110, 198, 242, 185] },  // ~1 in
  { at: 0.076, rgba: [56, 146, 224, 195] },   // ~3 in
  { at: 0.152, rgba: [50, 96, 206, 205] },    // ~6 in
  { at: 0.305, rgba: [98, 63, 191, 215] },    // ~12 in
  { at: 0.457, rgba: [148, 43, 173, 222] },   // ~18 in
  { at: 0.610, rgba: [192, 28, 134, 230] },   // ~24 in
  { at: 0.914, rgba: [224, 24, 90, 235] },    // ~36+ in
];

const PRECIP_STOPS = [
  { at: 0, rgba: [226, 234, 232, 35] },
  { at: 1, rgba: [162, 225, 209, 170] },
  { at: 6, rgba: [74, 189, 165, 185] },
  { at: 20, rgba: [29, 142, 149, 200] },
  { at: 50, rgba: [26, 86, 143, 215] },
  { at: 100, rgba: [69, 43, 128, 225] },
];

const TEMP_STOPS = [
  { at: -18, rgba: [78, 59, 163, 195] },   // ~0°F
  { at: -10, rgba: [47, 108, 196, 190] },  // ~14°F
  { at: -3, rgba: [78, 173, 222, 180] },   // ~27°F
  { at: 0, rgba: [169, 224, 232, 170] },    // 32°F
  { at: 3, rgba: [243, 207, 110, 175] },   // ~37°F
  { at: 8, rgba: [232, 126, 73, 185] },    // ~46°F
  { at: 15, rgba: [192, 57, 43, 195] },    // ~59°F
];

const WIND_STOPS = [
  { at: 0, rgba: [215, 236, 232, 110] },
  { at: 5, rgba: [120, 201, 188, 165] },   // ~11 mph
  { at: 11, rgba: [238, 195, 78, 185] },   // ~25 mph
  { at: 18, rgba: [230, 118, 55, 200] },   // ~40 mph
  { at: 25, rgba: [196, 48, 86, 215] },    // ~56 mph
];

const CLOUD_STOPS = [
  { at: 0, rgba: [120, 175, 220, 15] },
  { at: 25, rgba: [185, 206, 224, 95] },
  { at: 60, rgba: [134, 154, 175, 150] },
  { at: 100, rgba: [75, 92, 112, 190] },
];

export const OVERLAY_SCALES = {
  snow: {
    stops: SNOW_STOPS,
    ticksM: [0, 0.0254, 0.0762, 0.1524, 0.3048, 0.6096, 0.9144],
  },
  precip: {
    stops: PRECIP_STOPS,
    ticksMm: [0, 5, 15, 35, 75, 120],
  },
  temp: {
    stops: TEMP_STOPS,
    ticksC: [-15, -8, 0, 5, 12],
  },
  wind: {
    stops: WIND_STOPS,
    ticksMs: [0, 5, 11, 18, 25],
  },
  cloud: {
    stops: CLOUD_STOPS,
    ticksPct: [0, 25, 50, 75, 100],
  },
};

export function rgbaString(rgba) {
  return `rgba(${rgba[0]},${rgba[1]},${rgba[2]},${(rgba[3] / 255).toFixed(3)})`;
}

export function overlayStops(kind, range) {
  const stops = OVERLAY_SCALES[kind]?.stops;
  if (!stops || !range || !['snow', 'precip'].includes(kind)) return stops;
  const [low, high] = range;
  if (high <= 0) return [stops[0]];
  if (low === high) return [{ at: high, rgba: stops[3].rgba }];
  const palette = low > 0 ? stops.slice(1) : stops;
  const first = palette[0].at;
  const factor = (high - low) / (palette.at(-1).at - first);
  return palette.map(stop => ({ at: low + (stop.at - first) * factor, rgba: stop.rgba }));
}

export function overlayRgba(kind, value, range) {
  const stops = overlayStops(kind, range);
  if (!stops || !Number.isFinite(value)) return null;
  if (value === 0 && ['snow', 'precip'].includes(kind)) return OVERLAY_SCALES[kind].stops[0].rgba;
  return interpolateStops(stops, value);
}

export function freezingLevelRgba(terrainElevationM, freezingLevelM) {
  if (!Number.isFinite(terrainElevationM) || !Number.isFinite(freezingLevelM)) return null;
  const diff = terrainElevationM - freezingLevelM;
  if (Math.abs(diff) <= 45) return [245, 198, 48, 230];       // 0°C freezing line contour
  if (diff > 150) {
    const t = Math.min(1, (diff - 150) / 600);
    return [Math.round(62 - t * 24), Math.round(158 - t * 44), Math.round(218 - t * 18), 150];
  }
  if (diff > 45) return [114, 194, 224, 140];
  if (diff >= -150) return [236, 158, 66, 155];
  const t = Math.min(1, (-diff - 150) / 500);
  return [Math.round(216 - t * 20), Math.round(102 - t * 34), Math.round(68 - t * 14), 160];
}
