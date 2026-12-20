// The five kinds of join as small icons (16 by 16 grid), and the loop mark.
// Icons carry no words; the buttons that hold them carry the titles.
const ICONS = {
  blend: <><path d="M2.5 3.5 8 8l-5.5 4.5zM13.5 3.5 8 8l5.5 4.5z" fill="currentColor" fillOpacity="0.45"/></>,
  wipe: <><path d="M3 3h5l3 10H3z" fill="currentColor" fillOpacity="0.55"/><path d="M8 3l3 10M10.4 8H14M12.6 6.2 14.4 8l-1.8 1.8"/></>,
  dissolve: <>{[[3, 4], [3, 8], [3, 12], [6.4, 6], [6.4, 10], [9.6, 4], [9.6, 12], [12.8, 8]].map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.1" fill="currentColor" stroke="none"/>)}</>,
  dark: <path d="M2 3.5 8 12.5 14 3.5" fill="currentColor" fillOpacity="0.35"/>,
  cut: <path d="M8 2.5v11"/>,
  loop: <><path d="M3 8.2V7a3 3 0 0 1 3-3h5.4M13 7.8V9a3 3 0 0 1-3 3H4.6"/><path d="m9.6 2 2 2-2 2M6.4 10l-2 2 2 2"/></>,
};
const ARROW_TURN = { forward: 0, back: 180, out: 270, in: 90 };

export function JoinIcon({ kind, dir, size = 16 }) {
  const turn = kind === 'wipe' ? ARROW_TURN[dir || 'forward'] : 0;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.3"
         strokeLinecap="round" strokeLinejoin="round" style={turn ? { transform: `rotate(${turn}deg)` } : undefined}>{ICONS[kind] || ICONS.blend}</svg>
  );
}
