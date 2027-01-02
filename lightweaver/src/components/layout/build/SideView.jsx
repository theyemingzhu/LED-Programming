// The stack seen edge on: the wall at the left, you at the right. A sketch of the order
// and of which way each light points, not a measured section.
const W = 300;
const H = 132;
const WALL = 34;
const FRONT = 264;

export function SideView({ stack, selectedId }) {
  const back = [...stack].reverse();
  const step = Math.min(46, (FRONT - WALL) / (back.length + 1));
  const at = index => WALL + step * (index + 1);
  const mid = H / 2;
  return (
    <>
    <svg className="bld-side" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Side view from the right, facing the wall on the left" data-testid="build-side-view">
      <rect className="bld-side-wall" x={WALL - 6} y="0" width="6" height={H}/>
      {back.map((item, index) => {
        const x = at(index);
        const picked = item.id === selectedId || undefined;
        if (item.kind === 'wood') {
          const half = Math.max(24, 56 - index * 5);
          return (
            <g key={item.id} data-picked={picked} className="bld-side-wood">
              {[[-1, -0.62], [-0.38, 0.38], [0.62, 1]].map(([from, to]) => <rect key={from} x={x - 3.5} y={mid + from * half} width="7" height={(to - from) * half} rx="1"/>)}
            </g>
          );
        }
        // Light runs on until the next wood behind it, or the wall.
        const behind = back.slice(0, index).map((other, i) => (other.kind === 'wood' ? at(i) + 4 : null)).filter(Boolean).pop() || WALL;
        return (
          <g key={item.id} data-picked={picked} className="bld-side-light">
            {[mid - 28, mid + 28].map(y => (
              <g key={y}>
                {item.aim === 'back' && <path className="bld-beam" d={`M${x - 3} ${y - 3}L${behind} ${y - 15}V${y + 15}L${x - 3} ${y + 3}Z`}/>}
                {item.aim === 'front' && <path className="bld-beam" d={`M${x + 3} ${y - 3}L${x + 30} ${y - 13}V${y + 13}L${x + 3} ${y + 3}Z`}/>}
                {item.aim === 'side' && <path className="bld-beam" d={`M${x - 3} ${y}L${x - 9} ${y - 22}H${x + 9}L${x + 3} ${y}L${x + 9} ${y + 22}H${x - 9}Z`}/>}
                <rect x={x - 2.5} y={y - 4.500} width="5" height="9" rx="1.500"/>
              </g>
            ))}
          </g>
        );
      })}
      <text x="4" y={mid + 4}>Wall</text>
      <path className="bld-sight" d="M294 58h-24m6-5-6 5 6 5"/>
      <text x={W - 4} y={mid + 12} textAnchor="end">You</text>
    </svg>
    <div className="bld-side-key" data-testid="build-side-key">
      <span><i className="bld-key-wall"/>Wall</span>
      {back.some(item => item.kind === 'wood') && <span><i className="bld-key-wood"/>Wood</span>}
      {back.some(item => item.kind === 'light') && <span><i className="bld-key-light"/>LEDs</span>}
    </div>
    </>
  );
}
