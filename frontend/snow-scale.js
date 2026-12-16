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
