// The drawings of "Start here". Same hand as components/pieces/guideArt.jsx:
// viewBox 0 0 240 160, one stroke weight, round caps, the outline in the text
// colour and one accent per drawing for the thing that matters. A piece is a
// rounded shape with a few lights along a curve. Colour comes only from the
// page's tokens (see start-here.css); nothing here types a colour.
import { useId } from 'react';

const VIEW = '0 0 240 160';

function Art({ label, children }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg className="sh-art" viewBox={VIEW} role="img" aria-label={label} focusable="false">
      <defs>
        <filter id={`${id}b`} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="9" /></filter>
      </defs>
      {typeof children === 'function' ? children(`url(#${id}b)`) : children}
    </svg>
  );
}

// Points along the S-curve of lights inside a piece (the same curve as the owner's guide).
function ledPoints(x, y, w, h, count) {
  const p = [[0.14, 0.7], [0.34, 0.05], [0.66, 1.0], [0.86, 0.3]].map(([u, v]) => [x + u * w, y + v * h * 0.86 + h * 0.07]);
  return Array.from({ length: count }, (_, i) => {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const m = 1 - t;
    const k = [m * m * m, 3 * m * m * t, 3 * m * t * t, t * t * t];
    return [k[0] * p[0][0] + k[1] * p[1][0] + k[2] * p[2][0] + k[3] * p[3][0], k[0] * p[0][1] + k[1] * p[1][1] + k[2] * p[2][1] + k[3] * p[3][1]];
  });
}

function Piece({ x, y, w, h, lit = false, count = 9, halo = null }) {
  return (
    <g>
      {lit && halo && <ellipse className="sh-halo" cx={x + w / 2} cy={y + h / 2} rx={w * 0.62} ry={h * 0.62} filter={halo} />}
      <rect className="sh-line" x={x} y={y} width={w} height={h} rx="9" />
      {ledPoints(x, y, w, h, count).map(([cx, cy], i) => (
        <circle key={i} className={lit ? 'sh-led sh-glow' : 'sh-led-off'} cx={cx} cy={cy} r="2.6"
          style={lit ? { animationDelay: `${(i * 0.22).toFixed(2)}s` } : undefined} />
      ))}
    </g>
  );
}

// Step 1: the two printed labels, with the cable plugged into COM.
export function PlugArt() {
  return (
    <Art label="A USB data cable plugged into the socket marked COM on a two-socket card">
      <rect x={72} y={8} width={160} height={144} rx="14" fill="none" stroke="currentColor" strokeWidth="4" />
      <path d="M 4 46 H 50" stroke="var(--accent)" strokeWidth="8" strokeLinecap="round" />
      <rect x={46} y={26} width={48} height={40} rx="6" fill="var(--accent)" />
      <text x={107} y={61} fill="var(--accent)" fontSize="43" fontWeight="700">COM</text>
      <rect x={57} y={99} width={34} height={30} rx="5" fill="var(--bg-sel)" stroke="currentColor" strokeWidth="4" />
      <text x={108} y={127} fill="currentColor" fontSize="37" fontWeight="500">USB</text>
    </Art>
  );
}

// Step 2: the card hands its project to the screen: a small card, an arrow, a page.
export function OpenArt() {
  return (
    <Art label="The card's project opening on the screen">
      <rect className="sh-line" x={22} y={58} width={62} height={46} rx="9" />
      {[0, 1, 2].map(k => <circle key={k} className="sh-led-off" cx={38 + k * 15} cy={88} r="2.6" />)}
      <path className="sh-line sh-acc" d="M 96 82 H 134 M 124 72 L 135 82 L 124 92" />
      <rect className="sh-line" x={146} y={34} width={76} height={96} rx="9" />
      <Piece x={156} y={48} w={56} h={44} count={7} />
      <path className="sh-line sh-faint" d="M 156 106 H 204 M 156 118 H 188" />
    </Art>
  );
}

// Step 3: a piece lit up, with three looks beneath it to choose from.
export function LightsArt() {
  return (
    <Art label="A piece glowing above three looks to choose from">
      {halo => (
        <>
          <Piece x={62} y={8} w={116} h={84} lit count={12} halo={halo} />
          {[28, 94, 160].map((x, i) => (
            <g key={x}>
              <rect className={`sh-line${i === 1 ? ' sh-acc' : ''}`} x={x} y={110} width={52} height={36} rx="9" />
              {[0, 1, 2].map(k => <circle key={k} className={i === 1 ? 'sh-led' : 'sh-led-off'} cx={x + 14 + k * 12} cy={128 + (k === 1 ? -5 : 2)} r="2.4" />)}
            </g>
          ))}
        </>
      )}
    </Art>
  );
}

// The finish: the same piece, glowing, with a tick.
export function DoneArt() {
  return (
    <Art label="A piece with its lights on, and a tick">
      {halo => (
        <>
          <Piece x={44} y={30} w={116} h={84} lit count={12} halo={halo} />
          <circle className="sh-line sh-acc" cx={196} cy={72} r="22" />
          <path className="sh-line sh-acc" d="M 186 72 L 193 79 L 206 65" />
        </>
      )}
    </Art>
  );
}

function WifiArt() {
  return (
    <svg viewBox="0 0 24 24" className="sh-intro-wifi" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M2 8a15 15 0 0 1 20 0M5 11a11 11 0 0 1 14 0M8 14a6 6 0 0 1 8 0" />
      <circle cx="12" cy="18" r="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

const ART = { wifi: WifiArt, plug: PlugArt, open: OpenArt, lights: LightsArt, done: DoneArt };

export function StartHereArt({ id }) {
  const Drawing = ART[id];
  return Drawing ? <Drawing /> : null;
}
