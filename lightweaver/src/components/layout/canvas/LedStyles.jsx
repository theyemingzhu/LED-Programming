// How the pixels of a strip are drawn. Adrian chose chips over today's soft
// glow (30 Nov 2026); bead and tube stay as alternatives behind a storage key.
// Each one answers the same two questions without a blur: exactly where is
// every LED, and which layer does it belong to.
//   chip  the real part: a small dark square with a lit window, turned to
//         follow the strip, edged in the layer's colour
//   bead  a ring in the layer's colour around a lit centre, on a thin wire
//   tube  a diffuser: one lit capsule per LED with a dark gap between them
// `colours[i]` is what the pattern shows on LED i, or null when it is dark.

export const LED_STYLES = ['chip', 'bead', 'tube'];
const LED_STYLE_KEY = 'lw_layout_led_style';

export function readLedStyle() {
  try {
    const value = window.localStorage.getItem(LED_STYLE_KEY);
    return LED_STYLES.includes(value) ? value : 'chip';
  } catch { return 'chip'; }
}

const DARK = 'oklch(24% 0.012 65)';

// The wiring aid: white for a pixel being counted, blue at its first, red at its last. These are
// literal colours on purpose. They stand for the real light on the strip, not
// for interface chrome, so they must not follow the theme.
export const MARKER_LIGHT = { white: '#ffffff', blue: '#2f6bff', red: '#ff2020' };
const BODY = 'oklch(15% 0.012 65)';
// The frame around an end pixel is interface, not light: a soft green at the
// first LED and a warm coral at the last, gentler than the pure light inside them.
const END_MARK = { blue: 'oklch(74% 0.14 145)', red: 'oklch(70% 0.17 28)' };

// Direction of travel at each pixel, from its neighbours.
function tangents(pixels) {
  return pixels.map((px, i) => {
    const a = pixels[Math.max(0, i - 1)];
    const b = pixels[Math.min(pixels.length - 1, i + 1)];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: dx / len, y: dy / len, deg: Math.atan2(dy, dx) * 180 / Math.PI };
  });
}

// How much of each LED to draw at this zoom, from the LED spacing in screen pixels:
// 'line' when they blur into one line, 'chips' as usual, 'numbered' close in, where
// every LED also shows its number and the way the data runs.
export const LED_DETAIL_LINE_PX = 5;
export const LED_DETAIL_NUMBERS_PX = 30;
export function ledDetail(pitch, scale) {
  if (!(pitch > 0) || !Number.isFinite(pitch) || !(scale > 0)) return 'chips';
  const screen = pitch / scale;
  if (screen < LED_DETAIL_LINE_PX) return 'line';
  if (screen >= LED_DETAIL_NUMBERS_PX) return 'numbered';
  return 'chips';
}

// Close in: the number of every LED beside it (LED 1 is the first light), and a
// small chevron between neighbours pointing the way the data runs.
function LedNumbers({ pixels, dirs, size, scale, pitch }) {
  const font = Math.min(scale * 12, pitch * 0.3);
  const off = size * 0.5 + font * 0.9;
  const chev = Math.min(scale * 3.2, pitch * 0.1);
  return (
    <g className="lw-led-numbers" data-testid="led-numbers" aria-hidden="true">
      {pixels.map((px, i) => {
        const d = dirs[i];
        const nx = -d.y; const ny = d.x;
        return <text key={`n${i}`} className="lw-led-number" x={px.x + nx * off} y={px.y + ny * off} fontSize={font}
                     textAnchor="middle" dominantBaseline="central">{i + 1}</text>;
      })}
      {pixels.slice(1).map((px, j) => {
        const a = pixels[j];
        const mx = (a.x + px.x) / 2; const my = (a.y + px.y) / 2;
        const deg = Math.atan2(px.y - a.y, px.x - a.x) * 180 / Math.PI;
        return <path key={`c${j}`} className="lw-led-chevron" transform={`translate(${mx} ${my}) rotate(${deg})`}
                     d={`M${-chev * 0.5} ${-chev} L${chev * 0.5} 0 L${-chev * 0.5} ${chev}`} strokeWidth={scale * 1.1}/>;
      })}
    </g>
  );
}

function pitchOf(pixels) {
  if (pixels.length < 2) return Infinity;
  let total = 0;
  for (let i = 1; i < pixels.length; i += 1) total += Math.hypot(pixels[i].x - pixels[i - 1].x, pixels[i].y - pixels[i - 1].y);
  return total / (pixels.length - 1);
}

// `marker`: per pixel 'white' | 'blue' | 'red' | 'dim' (see lib/wiringMarker.js). White and
// red replace the pattern colour whatever the Light toggle says; 'dim' leaves
// the pixel at its usual resting look.
export function LedStyleStrip({ style, pixels, colours: patternColours, tint, scale, selected = false, stripId, marker = null, numbers = true }) {
  if (!pixels?.length) return null;
  const marked = Boolean(marker?.some(mark => mark === 'white' || mark === 'blue' || mark === 'red'));
  const colours = marked ? pixels.map((_, i) => MARKER_LIGHT[marker[i]] || patternColours[i] || null) : patternColours;
  const markOf = i => (marked && MARKER_LIGHT[marker[i]] ? marker[i] : undefined);
  const pitch = pitchOf(pixels);
  const dirs = tangents(pixels);
  const wire = pixels.map((px, i) => `${i ? 'L' : 'M'}${px.x} ${px.y}`).join(' ');
  // The wiring aid has to show every chip, however far out.
  const detail = marked && ledDetail(pitch, scale) === 'line' ? 'chips' : ledDetail(pitch, scale);

  // Far out the LEDs are closer than a few screen pixels: the strip reads as one
  // continuous line of light, each stretch in its own LED's colour.
  if (detail === 'line') {
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    return (
      <g pointerEvents="none" data-strip-chips={stripId} data-detail="line" strokeLinecap="round">
        <path d={wire} fill="none" stroke={tint} strokeWidth={scale * 4.2} opacity={0.5}/>
        {pixels.map((px, i) => {
          const a = i ? mid(pixels[i - 1], px) : px;
          const b = i < pixels.length - 1 ? mid(px, pixels[i + 1]) : px;
          return <path key={i} d={`M${a.x} ${a.y} L${px.x} ${px.y} L${b.x} ${b.y}`} fill="none"
                       stroke={colours[i] || DARK} strokeWidth={scale * 2.6}/>;
        })}
      </g>
    );
  }

  if (style === 'chip') {
    // Close in the chips grow with the zoom (up to 40 screen px) so each LED stays the thing you see.
    const size = Math.min(Math.max(scale * 9, pitch * 0.32), scale * 40, pitch * 0.72);
    const win = size * 0.8;
    // Lit, the wire steps back and the light fills its chip, so the LEDs are what you see.
    const lit = colours.some(Boolean);
    return (
      <g pointerEvents="none" data-strip-chips={stripId}>
        <path d={wire} fill="none" stroke={tint} strokeWidth={Math.min(scale * 0.8, size * 0.11)} opacity={lit ? 0.22 : 0.45}/>
        {pixels.map((px, i) => (
          <g key={i} data-marker={markOf(i)} transform={`translate(${px.x} ${px.y}) rotate(${dirs[i].deg})`}>
            <rect x={-size / 2} y={-size / 2} width={size} height={size} rx={size * 0.16}
                  fill={BODY} stroke={tint} strokeWidth={size * (selected ? 0.14 : 0.09)}/>
            {colours[i] && <rect x={-size / 2} y={-size / 2} width={size} height={size} rx={size * 0.16} fill={colours[i]} opacity={0.38}/>}
            <circle r={(colours[i] ? size * 0.96 : win) / 2} fill={colours[i] || DARK}/>
            {/* The hot centre of a lit LED: its own colour run toward white, as the eye sees a real one. */}
            {colours[i] && <circle r={win * 0.3} fill={`color-mix(in oklch, ${colours[i]} 38%, white)`} opacity={0.95}/>}
            {colours[i] && <circle cx={-win * 0.14} cy={-win * 0.14} r={win * 0.14} fill="white" opacity={0.45}/>}
            {/* An end pixel is the thing being looked for: a soft halo and a thin rounded frame in the chip's own shape make it findable under labels and selection marks without shouting. */}
            {END_MARK[markOf(i)] && <>
              <rect x={-size * 0.95} y={-size * 0.95} width={size * 1.9} height={size * 1.9} rx={size * 0.5} fill={END_MARK[markOf(i)]} opacity={0.2}/>
              <rect x={-size * 0.85} y={-size * 0.85} width={size * 1.7} height={size * 1.7} rx={size * 0.42} fill="none" stroke={END_MARK[markOf(i)]} strokeWidth={size * 0.15}/>
            </>}
          </g>
        ))}
        {detail === 'numbered' && numbers && <LedNumbers pixels={pixels} dirs={dirs} size={size} scale={scale} pitch={pitch}/>}
      </g>
    );
  }

  if (style === 'bead') {
    const r = Math.min(scale * 5, pitch * 0.4);
    return (
      <g pointerEvents="none" data-strip-chips={stripId}>
        <path d={wire} fill="none" stroke={tint} strokeWidth={Math.min(scale * 0.7, r * 0.2)} opacity={0.5}/>
        {pixels.map((px, i) => (
          <g key={i} data-marker={markOf(i)}>
            {colours[i] && <circle cx={px.x} cy={px.y} r={r * 1.7} fill={colours[i]} opacity={0.22}/>}
            <circle cx={px.x} cy={px.y} r={r} fill={BODY} stroke={tint} strokeWidth={r * (selected ? 0.34 : 0.24)}/>
            <circle cx={px.x} cy={px.y} r={r * 0.5} fill={colours[i] || DARK}/>
          </g>
        ))}
      </g>
    );
  }

  // tube
  const half = Math.min(scale * 7, pitch * 0.4);
  const thick = Math.min(scale * 6, pitch * 0.6);
  return (
    <g pointerEvents="none" strokeLinecap="butt" data-strip-chips={stripId}>
      {pixels.map((px, i) => {
        const d = dirs[i];
        const x1 = px.x - d.x * half; const y1 = px.y - d.y * half;
        const x2 = px.x + d.x * half; const y2 = px.y + d.y * half;
        return (
          <g key={i} data-marker={markOf(i)}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={tint} strokeWidth={thick + scale * (selected ? 2.6 : 1.8)}/>
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={BODY} strokeWidth={thick}/>
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={colours[i] || DARK} strokeWidth={thick * 0.62}/>
          </g>
        );
      })}
    </g>
  );
}
