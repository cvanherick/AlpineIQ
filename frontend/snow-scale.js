const COLORS = ['#95d4df', '#559dc9', '#3f72c0', '#594daf', '#832d87'];
export const ZERO_COLOR = '#dce5e4';

export function overlaps(a, b) {
  return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
}

export function buildSnowScale(cells, valueAt, resortBounds) {
  const values = cells.filter(cell => overlaps(cell.bounds, resortBounds))
    .map(valueAt).filter(Number.isFinite);
  if (!values.length) return { range: null, grades: [], color: () => ZERO_COLOR };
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
    range, grades,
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
