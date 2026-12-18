// The thin line along the bottom of a number box that shows where the value sits
// in its range. Returns the props to spread on the input, or {} when the range is
// not known (no max, or a flat range), so such a field looks exactly as before.
export function rangeFillProps(value, min, max) {
  const lo = Number(min);
  const hi = Number(max);
  const now = Number(value);
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || !(hi > lo) || value === '' || !Number.isFinite(now)) return {};
  const share = Math.min(1, Math.max(0, (now - lo) / (hi - lo)));
  return { 'data-range-fill': '', style: { '--fill': `${Math.round(share * 1000) / 10}%` } };
}
