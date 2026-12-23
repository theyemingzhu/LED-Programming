// The line of a Brightness or Speed row, with soft light under it. Drawn in its own
// box: x in pixels of the Moment, y in percent of the row.
export function CurveShape({ line, toX, toY, width, floor = 100, rest }) {
  const points = line.map(point => `${toX(point.at)},${toY(point)}`).join(' ');
  const last = line[line.length - 1];
  return (
    <svg className="tl-curve" width={width} height="100%" viewBox={`0 0 ${Math.max(1, width)} 100`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <line className="tl-curve-guide" x1="0" x2={width} y1={rest} y2={rest}/>
      <polygon className="tl-curve-area" points={`${toX(line[0].at)},${floor} ${points} ${toX(last.at)},${floor}`}/>
      <polyline className="tl-curve-line" points={points}/>
    </svg>
  );
}

/** Points with a flat run to both ends of the Moment; none at all is the resting value throughout. */
export function wholeLine(points, seconds, rest) {
  const sorted = [...points].sort((a, b) => a.at - b.at);
  const end = seconds * 10;
  return sorted.length ? [{ ...sorted[0], at: 0 }, ...sorted, { ...sorted[sorted.length - 1], at: end }] : [{ ...rest, at: 0 }, { ...rest, at: end }];
}
