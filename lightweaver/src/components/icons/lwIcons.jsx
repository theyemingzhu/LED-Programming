// Lightweaver's own icon set. One grid (16 by 16), one line (round caps and
// joins, drawn at the stroke the CSS gives), and one signature: where an icon
// is about light or strips, the LEDs are small filled dots. The shapes keep the
// places and meanings Illustrator users know (arrow, hand, magnifier, scissors),
// so nothing has to be learned again; only the drawing is ours.
//
// Each entry is the inside of an <svg viewBox="0 0 16 16">. `LwIcon` wraps one.

const dot = (cx, cy, r = 0.95) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={r} fill="currentColor" stroke="none"/>;

export const LW = {
  // Tools
  select: <path fill="currentColor" d="M3.6 1.9v10.6l2.9-2.7 1.9 4.2 1.9-.9-1.9-4.1h3.9z"/>,
  direct: <path d="M3.6 1.9v10.6l2.9-2.7 1.9 4.2 1.9-.9-1.9-4.1h3.9z"/>,
  scissors: <><circle cx="4.3" cy="11.8" r="1.9"/><circle cx="11.7" cy="11.8" r="1.9"/><path d="M5.7 10.4 11.6 2.2M10.3 10.4 4.4 2.2"/></>,
  rotate: <><path d="M12.8 8.4a4.9 4.9 0 1 1-1.5-4.2"/><path d="M12.9 1.9v3.2H9.7"/>{dot(8, 8.2, 0.9)}</>,
  reflect: <><path d="M8 1.8v12.4" strokeDasharray="1.4 1.6"/><path d="M5.6 4.6 2.2 8l3.4 3.4zM10.4 4.6 13.8 8l-3.4 3.4z"/></>,
  hand: <path d="M5.4 8.6V4.3a1 1 0 0 1 2 0V7.2M7.4 7.2V2.9a1 1 0 0 1 2 0v4.3M9.4 7.2V3.9a1 1 0 0 1 2 0v4.2M11.4 6.4a1 1 0 0 1 2 0v3.5a4.6 4.6 0 0 1-4.6 4.6h-.6a4 4 0 0 1-2.9-1.2L2.7 10.6a1 1 0 0 1 1.4-1.4l1.3 1.2"/>,
  zoom: <><circle cx="7" cy="7" r="4.6"/><path d="m10.4 10.4 3.8 3.8M5 7h4M7 5v4"/></>,
  // Making strips
  draw: <><path d="M11.3 1.9 14.1 4.7 7.6 11.2l-3.4.6.6-3.4z"/>{dot(2.4, 14.2, 0.85)}{dot(5.2, 14.2, 0.85)}{dot(8, 14.2, 0.85)}</>,
  addStrip: <><rect x="1.6" y="6" width="9.4" height="4" rx="2"/>{dot(4.2, 8)}{dot(6.3, 8)}{dot(8.4, 8)}<path d="M13.4 5.2v5.6M10.6 8h5.6" strokeWidth="1.2"/></>,
  shapes: <><circle cx="6" cy="6.4" r="3.9"/><rect x="7.6" y="7.6" width="6.6" height="6.6" rx="1.2"/></>,
  import: <><path d="M8 2v8M4.9 7 8 10.1 11.1 7"/><path d="M2.4 10.6v2a1.4 1.4 0 0 0 1.4 1.4h8.4a1.4 1.4 0 0 0 1.4-1.4v-2"/></>,
  undo: <path d="M5.6 3.4 2.6 6.4l3 3M2.8 6.4h6.9a3.8 3.8 0 0 1 0 7.6H7.2"/>,
  redo: <path d="m10.4 3.4 3 3-3 3M13.2 6.4H6.3a3.8 3.8 0 0 0 0 7.6h2.5"/>,
  close: <path d="M8.4 4.4 4.8 8l3.6 3.6M12.2 4.4 8.6 8l3.6 3.6"/>,
  // Preview
  playOn: <path d="M4.6 2.6v10.8l8.6-5.4z" fill="currentColor"/>,
  pause: <><rect x="3.8" y="2.8" width="2.8" height="10.4" rx="0.7" fill="currentColor" stroke="none"/><rect x="9.4" y="2.8" width="2.8" height="10.4" rx="0.7" fill="currentColor" stroke="none"/></>,
  bulb: <><path d="M6.1 12.3h3.8M6.7 14.3h2.6"/><path d="M8 1.9a4.2 4.2 0 0 0-2.7 7.4c.6.6 1 1.3 1 2h3.4c0-.7.4-1.4 1-2A4.2 4.2 0 0 0 8 1.9z"/>{dot(8, 6.2, 1)}</>,
  leds: <>{[3.4, 8, 12.6].flatMap(y => [3.4, 8, 12.6].map(x => dot(x, y, 1.25)))}</>,
  // Comps bar, Timeline
  boards: <><rect x="2" y="2.4" width="5.2" height="5" rx="1"/><rect x="8.8" y="2.4" width="5.2" height="5" rx="1"/><rect x="2" y="8.8" width="5.2" height="5" rx="1"/><rect x="8.8" y="8.8" width="5.2" height="5" rx="1"/></>,
  film: <><rect x="2" y="3" width="12" height="10" rx="1.4"/><path d="M5 3v10M11 3v10M2 6.4h3M2 9.6h3M11 6.4h3M11 9.6h3"/></>,
  section: <><rect x="2" y="4" width="12" height="8" rx="1.4"/><path d="M2 8h12" strokeDasharray="1.4 1.6"/>{dot(8, 6, 0.9)}</>,
  eye: <><path d="M1.6 8C3.2 5 5.4 3.6 8 3.6s4.8 1.4 6.4 4.4c-1.6 3-3.8 4.4-6.4 4.4S3.2 11 1.6 8z"/><circle cx="8" cy="8" r="2"/></>,
  // Timeline transport. Solid shapes play, line shapes set how it plays.
  prevMoment: <><path d="M3.6 3.2v9.6"/><path d="M12.6 3.6v8.8L6.2 8z" fill="currentColor"/></>,
  nextMoment: <><path d="M12.4 3.2v9.6"/><path d="M3.4 3.6v8.8L9.8 8z" fill="currentColor"/></>,
  playFill: <path d="M5 3.2v9.6L12.6 8z" fill="currentColor"/>,
  loopOne: <><path d="M2.4 7.4V6.6a2.8 2.8 0 0 1 2.8-2.8h7.4M10.8 1.9l1.9 1.9-1.9 1.9M13.6 8.6v.8a2.8 2.8 0 0 1-2.8 2.8H3.4M5.2 14.1l-1.9-1.9 1.9-1.9"/><path d="M7.3 7.1 8.4 6.4v3.3"/></>,
  endRepeat: <path d="M2.4 7.4V6.6a2.8 2.8 0 0 1 2.8-2.8h7.4M10.8 1.9l1.9 1.9-1.9 1.9M13.6 8.6v.8a2.8 2.8 0 0 1-2.8 2.8H3.4M5.2 14.1l-1.9-1.9 1.9-1.9"/>,
  endShuffle: <path d="M2 4.6h1.7c1 0 1.9.5 2.5 1.3l3.4 4.2c.6.8 1.5 1.3 2.5 1.3h1.7M2 11.4h1.7c1 0 1.9-.5 2.5-1.3l.5-.6M9.1 6.5l.5-.6c.6-.8 1.5-1.3 2.5-1.3h1.7M12.1 2.8l1.8 1.8-1.8 1.8M12.1 9.6l1.8 1.8-1.8 1.8"/>,
  endHold: <path d="M2.2 8h8.2M7.6 5 10.6 8l-3 3M13.4 3.4v9.2"/>,
  crossfade: <path d="M1.8 4.2c5.2 0 7.2 7.6 12.4 7.6M1.8 11.8c5.2 0 7.2-7.6 12.4-7.6"/>,
  wand: <><path d="M2.6 13.4 9 7"/><path d="M11.2 1.8l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" fill="currentColor"/>{dot(13.2, 10.6)}{dot(5.4, 3.4)}</>,
  magnet: <path d="M3.4 13V7.2a4.6 4.6 0 0 1 9.2 0V13M3.4 10.4h2.8M9.8 10.4h2.8M6.2 13V7.2a1.8 1.8 0 0 1 3.6 0V13M3.4 13h2.8M9.8 13h2.8"/>,
  plus: <path d="M8 3.2v9.6M3.2 8h9.6"/>,
  fitWidth: <path d="M2.4 3.4v9.2M13.6 3.4v9.2M4.8 8h6.4M6.4 6.2 4.6 8l1.8 1.8M9.6 6.2 11.4 8l-1.8 1.8"/>,
  clips: <><rect x="1.8" y="4.6" width="6" height="6.8" rx="1.2"/><rect x="9.4" y="4.6" width="4.8" height="6.8" rx="1.2"/></>,
  sun: <><circle cx="8" cy="8" r="2.5" fill="currentColor"/><path d="M8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M3.6 12.4l1.2-1.2M11.2 4.8l1.2-1.2"/></>,
  speed: <><path d="M2.6 12a6 6 0 1 1 10.8 0"/><path d="M8 9.6l2.8-3.8"/>{dot(8, 9.8, 1.2)}</>,
  // Rooms in the left bar
  card: <><rect x="3" y="2.6" width="10" height="10.8" rx="1.6"/><path d="M1.4 5.6H3M1.4 8H3M1.4 10.4H3M13 5.6h1.6M13 8h1.6M13 10.4h1.6"/>{dot(8, 8, 1.4)}</>,
  layout: <><rect x="1.8" y="2.4" width="12.4" height="11.2" rx="1.6"/>{dot(5, 5.6)}{dot(7.4, 7.2)}{dot(9.8, 8.8)}{dot(12.2, 10.4, 0.8)}</>,
  looks: <><path d="M1.8 6.6c1.6-3 3.6-3 5.2 0s3.6 3 5.2 0"/><path d="M1.8 11.4c1.6-2 3.6-2 5.2 0s3.6 2 5.2 0"/>{dot(14.2, 6.6)}{dot(14.2, 11.4)}</>,
  play: <><path d="M2 4h7.6M2 8h7.6M2 12h4.6"/><path d="M10.8 9.2v5.2l4-2.6z" fill="currentColor"/></>,
  workshop: <><rect x="1.8" y="5.4" width="12.4" height="8.2" rx="1.4"/><path d="M5.6 5.4V3.2h4.8v2.2M1.8 9h12.4"/>{dot(8, 9, 1)}</>,
  // Wiring tools
  wireTool: <><path d="M2.5 13.5c3 0 4-2.5 5.5-5s3-5 5.5-5"/><circle cx="13.5" cy="3.5" r="1.3"/><circle cx="2.5" cy="13.5" r="1.3"/></>,
  reverseEnds: <path d="M2.5 5.5h10m-2.5-2.5 2.5 2.5-2.5 2.5M13.5 10.5h-10m2.5-2.5-2.5 2.5 2.5 2.5"/>,
  joinStrips: <><rect x="1.5" y="5.5" width="4.5" height="5" rx="1"/><rect x="10" y="5.5" width="4.5" height="5" rx="1"/><path d="M6 8h4"/></>,
  findWall: <path d="M5.5 10.5a4 4 0 1 1 5 0v1.5h-5zM6.5 14h3"/>,
  testDots: <><circle cx="3" cy="8" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="13" cy="8" r="1.4"/></>,
  fromBehind: <><path d="M8 2v12"/><path d="M6 4 2.5 12H6zM10 4l3.5 8H10z"/></>,
  colourOrder: <><circle cx="6" cy="6" r="3.2"/><circle cx="10" cy="6" r="3.2"/><circle cx="8" cy="10" r="3.2"/></>,
  exportOut: <path d="M8 10V2.5m-3 3 3-3 3 3M3 9.5v4h10v-4"/>,
  eyeOpen: <><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/></>,
  eyeShut: <path d="M1.5 8S4 3.5 8 3.5c.9 0 1.7.2 2.4.5M14.5 8s-2.5 4.5-6.5 4.5c-.9 0-1.7-.2-2.4-.5M2.5 2.5l11 11"/>,
};

export function LwIcon({ name, size = 16, className, strokeWidth }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor"
         strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">{LW[name]}</svg>
  );
}
