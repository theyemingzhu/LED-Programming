// The drawings of the owner's guide. One stroke weight, round caps, one accent
// per drawing for the thing that matters. Colour comes only from the page's
// tokens (see guide.css): the outline takes the text colour, the accent takes
// --accent. A piece is always drawn the same way: a rounded shape with a few
// lights along a curve. A phone is a rounded rectangle with its content.
import { useId } from 'react';

const VIEW = '0 0 240 160';

function Art({ label, crop = false, children }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg className="guide-art" viewBox={VIEW} role="img" aria-label={label} focusable="false" data-crop={crop ? 'bottom' : undefined}>
      <defs>
        <filter id={`${id}b`} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="9" /></filter>
      </defs>
      {typeof children === 'function' ? children(`url(#${id}b)`) : children}
    </svg>
  );
}

// Points along the S-curve of lights inside a piece.
function ledPoints(x, y, w, h, count) {
  const p = [[0.14, 0.7], [0.34, 0.05], [0.66, 1.0], [0.86, 0.3]].map(([u, v]) => [x + u * w, y + v * h * 0.86 + h * 0.07]);
  return Array.from({ length: count }, (_, i) => {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const m = 1 - t;
    const k = [m * m * m, 3 * m * m * t, 3 * m * t * t, t * t * t];
    return [k[0] * p[0][0] + k[1] * p[1][0] + k[2] * p[2][0] + k[3] * p[3][0], k[0] * p[0][1] + k[1] * p[1][1] + k[2] * p[2][1] + k[3] * p[3][1]];
  });
}

function Piece({ x, y, w, h, lit = false, count = 8, delay = 0, halo = null, accentEdge = false }) {
  return (
    <g>
      {lit && halo && <ellipse className="ga-halo" cx={x + w / 2} cy={y + h / 2} rx={w * 0.62} ry={h * 0.62} filter={halo} />}
      <rect className={`ga-line${accentEdge ? ' ga-acc' : ''}`} x={x} y={y} width={w} height={h} rx="9" />
      {ledPoints(x, y, w, h, count).map(([cx, cy], i) => (
        <circle key={i} className={lit ? 'ga-led ga-glow' : 'ga-led-off'} cx={cx} cy={cy} r="2.6"
          style={lit ? { animationDelay: `${(delay + i * 0.22).toFixed(2)}s` } : undefined} />
      ))}
    </g>
  );
}

// Wi-Fi arcs opening upward from (cx, cy); `faint` draws them dashed and dim.
function Arcs({ cx, cy, step = 13, rings = 3, accent = true, faint = false }) {
  const arcs = Array.from({ length: rings }, (_, i) => {
    const r = step * (i + 1);
    const dx = r * 0.72;
    const dy = r * 0.72;
    return `M ${(cx - dx).toFixed(1)} ${(cy - dy).toFixed(1)} A ${r} ${r} 0 0 1 ${(cx + dx).toFixed(1)} ${(cy - dy).toFixed(1)}`;
  });
  return (
    <g className={faint ? 'ga-dashed' : undefined}>
      {arcs.map(d => <path key={d} className={`ga-line${accent && !faint ? ' ga-acc' : ''}`} d={d} />)}
      <circle className={accent && !faint ? 'ga-led' : 'ga-led-off'} cx={cx} cy={cy} r="2.8" />
    </g>
  );
}

// The top of a phone, open at the bottom so a list or a page can run off it.
function Phone({ x = 45, y = 10, w = 150, h = 160, children }) {
  const r = 16;
  return (
    <g>
      <path className="ga-line" d={`M ${x} ${y + h} V ${y + r} A ${r} ${r} 0 0 1 ${x + r} ${y} H ${x + w - r} A ${r} ${r} 0 0 1 ${x + w} ${y + r} V ${y + h}`} />
      <path className="ga-line ga-faint" d={`M ${x + w / 2 - 12} ${y + 9} H ${x + w / 2 + 12}`} />
      {children}
    </g>
  );
}

// One row of a list inside a phone: a small Wi-Fi mark and a line, or text.
function Row({ x, y, w, active = false, text = '', short = 0 }) {
  return (
    <g>
      {active && <rect className="ga-line ga-acc" x={x} y={y} width={w} height="24" rx="7" />}
      <path className={`ga-line${active ? ' ga-acc' : ' ga-faint'}`} d={`M ${x + 8} ${y + 10} A 6 6 0 0 1 ${x + 18} ${y + 10} M ${x + 10.5} ${y + 14.5} A 2.6 2.6 0 0 1 ${x + 15.5} ${y + 14.5}`} />
      {text
        // Held inside the frame whatever size the page around it sets its small text.
        ? <text className="ga-text ga-text-hi ga-text-sm" x={x + 24} y={y + 16} textLength={w - 31} lengthAdjust="spacingAndGlyphs">{text}</text>
        : <path className="ga-line ga-faint" d={`M ${x + 28} ${y + 12} H ${x + w - 14 - short - ((x + y) % 5) * 5}`} />}
    </g>
  );
}

export function WelcomeArt() {
  return (
    <Art label="Three pieces on a wall, their lights softly glowing">
      {halo => (
        <>
          <Piece x={20} y={62} w={62} h={64} lit count={8} halo={halo} />
          <Piece x={89} y={32} w={62} h={94} lit count={11} delay={0.5} halo={halo} />
          <Piece x={158} y={62} w={62} h={64} lit count={8} delay={1} halo={halo} />
        </>
      )}
    </Art>
  );
}

export function LookArt() {
  return (
    <Art label="A piece glowing above three looks to choose from, one of them chosen">
      {halo => (
        <>
          <Piece x={62} y={10} w={116} h={84} lit count={12} halo={halo} />
          {[28, 94, 160].map((x, i) => (
            <g key={x}>
              <rect className={`ga-line${i === 1 ? ' ga-acc' : ''}`} x={x} y={110} width={52} height={36} rx="9" />
              {[0, 1, 2].map(k => (
                <circle key={k} className={i === 1 ? 'ga-led' : 'ga-led-off'} cx={x + 14 + k * 12} cy={128 + (k === 1 ? -5 : 2)} r="2.4" />
              ))}
            </g>
          ))}
        </>
      )}
    </Art>
  );
}

export function TogetherArt() {
  return (
    <Art label="Three pieces glowing together, with a ripple spreading from the middle one">
      {halo => (
        <>
          <Piece x={14} y={50} w={48} h={60} lit count={7} halo={halo} />
          <Piece x={96} y={50} w={48} h={60} lit count={7} delay={0.4} halo={halo} />
          <Piece x={178} y={50} w={48} h={60} lit count={7} delay={0.8} halo={halo} />
          <path className="ga-line ga-acc" d="M 152 68 Q 158 80 152 92 M 160 60 Q 170 80 160 100 M 88 68 Q 82 80 88 92 M 80 60 Q 70 80 80 100" />
        </>
      )}
    </Art>
  );
}

export function UpdatesArt() {
  return (
    <Art label="A new version arriving at a piece">
      {halo => (
        <>
          <rect className="ga-line" x={90} y={6} width={60} height={34} rx="8" />
          <path className="ga-line ga-faint" d="M 100 18 H 130 M 100 28 H 118" />
          <path className="ga-line ga-acc" d="M 120 48 V 70 M 111 62 L 120 71 L 129 62" />
          <Piece x={72} y={84} w={96} h={64} lit count={9} halo={halo} />
        </>
      )}
    </Art>
  );
}

export function WifiArt() {
  return (
    <Art label="A piece joining a new Wi-Fi network">
      {halo => (
        <>
          <Arcs cx={120} cy={64} step={15} />
          <Piece x={72} y={80} w={96} h={64} lit count={9} halo={halo} />
        </>
      )}
    </Art>
  );
}

export function ComputerArt() {
  return (
    <Art label="A laptop on Wi-Fi">
      <g transform="translate(0 12)">
        <rect className="ga-line" x={52} y={16} width={136} height={88} rx="9" />
        <path className="ga-line" d="M 32 124 H 208 M 32 124 Q 32 112 44 112 H 196 Q 208 112 208 124" />
        <Arcs cx={120} cy={82} step={13} />
      </g>
    </Art>
  );
}

// ---- the Wi-Fi walk, one drawing per step ----

export function WifiWaitArt() {
  return (
    <Art label="A piece plugged in and lit, looking for its Wi-Fi, with a small clock">
      {halo => (
        <>
          <Arcs cx={96} cy={52} step={13} accent={false} faint />
          <Piece x={52} y={62} w={88} h={64} lit count={9} halo={halo} />
          <path className="ga-line" d="M 96 126 V 134 Q 96 146 108 146 H 150 M 150 139 H 160 Q 166 139 166 146 Q 166 153 160 153 H 150 Z M 166 143 H 173 M 166 149 H 173" />
          <circle className="ga-line ga-acc" cx={186} cy={86} r="24" />
          <path className="ga-line ga-acc" d="M 186 72 V 86 L 196 93" />
        </>
      )}
    </Art>
  );
}

export function WifiJoinArt({ network = 'Lightweaver-A1B2' }) {
  return (
    <Art crop label={`A phone's Wi-Fi list with the network named ${network} chosen`}>
      <Phone>
        <Row x={57} y={34} w={126} />
        <Row x={57} y={66} w={126} active text={network} />
        <Row x={57} y={98} w={126} />
        <Row x={57} y={130} w={126} />
      </Phone>
    </Art>
  );
}

export function WifiPageArt() {
  return (
    <Art crop label="A phone showing the piece's page, with the Change network button highlighted">
      <Phone>
        <path className="ga-line ga-faint" d="M 62 38 H 134 M 62 52 H 112" />
        <rect className="ga-line ga-acc" x={57} y={74} width={126} height={32} rx="10" />
        <text className="ga-text ga-text-hi ga-text-sm" x={120} y={94} textAnchor="middle">Change network</text>
        <path className="ga-line ga-faint" d="M 62 128 H 150 M 62 142 H 130" />
      </Phone>
    </Art>
  );
}

export function WifiChooseArt() {
  return (
    <Art crop label="A phone with a Wi-Fi network picked and a password being typed">
      <Phone>
        <Row x={57} y={32} w={126} />
        <Row x={57} y={62} w={126} active short={26} />
        <path className="ga-line ga-acc" d="M 160 70 L 164 75 L 172 65" />
        <rect className="ga-line" x={57} y={102} width={126} height={32} rx="10" />
        {[0, 1, 2, 3, 4, 5].map(k => <circle key={k} className="ga-led" cx={75 + k * 13} cy={118} r="2.8" />)}
      </Phone>
    </Art>
  );
}

export function WifiDoneArt() {
  return (
    <Art label="A piece with its lights on and full Wi-Fi, with a tick">
      {halo => (
        <>
          <Arcs cx={104} cy={64} step={15} />
          <Piece x={56} y={78} w={96} h={64} lit count={9} halo={halo} />
          <circle className="ga-line ga-acc" cx={192} cy={96} r="22" />
          <path className="ga-line ga-acc" d="M 182 96 L 189 103 L 202 89" />
        </>
      )}
    </Art>
  );
}

// ---- the first visit: an invitation, the browser's question, the same Wi-Fi ----

export function SignInArt() {
  return (
    <Art label="A piece glowing, with a small key beside it">
      {halo => (
        <>
          <Piece x={50} y={26} w={96} h={96} lit count={11} halo={halo} />
          <circle className="ga-line ga-acc" cx={176} cy={104} r="13" />
          <path className="ga-line ga-acc" d="M 176 117 V 146 M 176 130 H 187 M 176 142 H 185" />
        </>
      )}
    </Art>
  );
}

export function CodeArt() {
  return (
    <Art label="An envelope with a six digit code">
      <rect className="ga-line" x={56} y={24} width={128} height={84} rx="10" />
      <path className="ga-line" d="M 56 34 L 120 78 L 184 34" />
      {[0, 1, 2, 3, 4, 5].map(k => <circle key={k} className="ga-led" cx={78 + k * 17} cy={136} r="3.2" />)}
    </Art>
  );
}

export function FindArt() {
  return (
    <Art label="A phone looking for a piece, with a question about the network">
      {halo => (
        <>
          <Phone x={20} y={26} w={74} h={134}>
            <rect className="ga-line ga-acc" x={30} y={104} width={54} height={20} rx="7" />
          </Phone>
          <path className="ga-line ga-acc ga-dashed" d="M 104 80 H 136" />
          <Piece x={140} y={44} w={72} h={72} lit count={9} halo={halo} />
        </>
      )}
    </Art>
  );
}

export function SameWifiArt() {
  return (
    <Art label="A piece with Wi-Fi arcs, not yet joined">
      <Arcs cx={120} cy={62} step={15} accent={false} faint />
      <Piece x={72} y={78} w={96} h={64} lit={false} count={9} />
      <circle className="ga-line ga-acc" cx={196} cy={50} r="14" />
      <path className="ga-line ga-acc" d="M 190 46 Q 190 40 196 40 Q 202 40 202 46 Q 202 50 196 52 V 55 M 196 60 V 61" />
    </Art>
  );
}

// ---- what else a piece does ----

export function MakeArt() {
  return (
    <Art label="A piece glowing beside a small palette of colours, one of them chosen">
      {halo => (
        <>
          <Piece x={28} y={34} w={96} h={92} lit count={11} halo={halo} />
          {[0, 1, 2, 3, 4, 5].map(k => {
            const cx = 158 + (k % 2) * 36;
            const cy = 48 + Math.floor(k / 2) * 32;
            return (
              <g key={k}>
                <circle className={`ga-line${k === 2 ? ' ga-acc' : ''}`} cx={cx} cy={cy} r="11" />
                <circle className={k === 2 ? 'ga-led' : 'ga-led-off'} cx={cx} cy={cy} r={k === 2 ? 5 : 3} />
              </g>
            );
          })}
        </>
      )}
    </Art>
  );
}

export function PlaylistArt() {
  return (
    <Art label="Three looks, one after another, going round">
      {halo => (
        <>
          <Piece x={16} y={40} w={58} h={58} lit count={7} halo={halo} />
          <Piece x={91} y={40} w={58} h={58} lit={false} count={7} />
          <Piece x={166} y={40} w={58} h={58} lit={false} count={7} />
          <path className="ga-line ga-acc" d="M 195 110 V 118 Q 195 130 183 130 H 57 Q 45 130 45 118 V 110 M 38 117 L 45 109 L 52 117" />
        </>
      )}
    </Art>
  );
}

const ART = {
  welcome: WelcomeArt, look: LookArt, together: TogetherArt, updates: UpdatesArt, wifi: WifiArt, computer: ComputerArt,
  'wifi-wait': WifiWaitArt, 'wifi-join': WifiJoinArt, 'wifi-page': WifiPageArt, 'wifi-choose': WifiChooseArt, 'wifi-done': WifiDoneArt,
  make: MakeArt, playlist: PlaylistArt, 'sign-in': SignInArt, code: CodeArt, find: FindArt, 'same-wifi': SameWifiArt,
};

// `network` is the name of the piece's own Wi-Fi, for the drawing that shows it.
export function GuideArt({ id, network }) {
  const Drawing = ART[id];
  return Drawing ? <Drawing network={network} /> : null;
}

