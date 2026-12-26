// How the pixels of a strip are drawn. Adrian chose chips over today's soft
// glow (30 Nov 2026); bead and tube stay as alternatives behind a storage key.
// Each one answers the same two questions without a blur: exactly where is
// every LED, and which layer does it belong to.
//   chip  the real part: a small dark square with a lit window, turned to
//         follow the strip, edged in the layer's colour
//   bead  a ring in the layer's colour around a lit centre, on a thin wire
//   tube  a diffuser: one lit capsule per LED with a dark gap between them
// `leds[i]` is what the pattern shows on LED i (read through ledLight in
// lib/previewVisuals.js); no `leds` draws the strip without its light: the light is off,
// or `lightsElsewhere`: a large piece paints it on a bitmap over these (LedCanvas.jsx). Every shape is always drawn and
// only its strength follows the level, so a fading LED never jumps or changes size.

import { memo, useMemo } from 'react';
import { ledLight } from '../../../lib/previewVisuals.js';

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
export const MARKER_LIGHT = { white: '#ffffff', blue: '#2f6bff', red: '#ff2020', green: '#22e04c' };
const BODY = 'oklch(15% 0.012 65)';
// The frame around an end pixel is interface, not light: a soft green at the
// first LED and a warm coral at the last, gentler than the pure light inside them.
const END_MARK = { blue: 'oklch(74% 0.14 145)', red: 'oklch(70% 0.17 28)' };

// Direction of travel at each pixel, from its neighbours.
export function tangents(pixels) {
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

// The whole piece turns into lines together; numbers need room on this strip.
// The wiring aid has to show every chip, however far out.
export function stripDetail(piece, pitch, scale, marked = false) {
  const far = ledDetail(piece.middle, scale) === 'line';
  if (far) return marked ? 'chips' : 'line';
  return ledDetail(pitch, scale) === 'numbered' ? 'numbered' : 'chips';
}

export function hasMarkerLight(marker) {
  return Boolean(marker?.some(mark => Object.hasOwn(MARKER_LIGHT, mark)));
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

export function pitchOf(pixels) {
  if (pixels.length < 2) return Infinity;
  let total = 0;
  for (let i = 1; i < pixels.length; i += 1) total += Math.hypot(pixels[i].x - pixels[i - 1].x, pixels[i].y - pixels[i - 1].y);
  return total / (pixels.length - 1);
}

// LEDs are one size in real life, so one size is drawn for the whole piece. `tight` is the
// spacing nine in ten LEDs have room for (a stray short path does not shrink the rest) and
// `middle` the usual spacing, which decides when the piece reads as lines.
export function piecePitch(strips) {
  const spaced = strips.map(strip => ({ pitch: pitchOf(strip.pixels || []), count: strip.pixels?.length || 0 }))
    .filter(({ pitch }) => pitch > 0 && Number.isFinite(pitch))
    .sort((a, b) => a.pitch - b.pitch);
  const total = spaced.reduce((sum, { count }) => sum + count, 0);
  const at = share => {
    let seen = 0;
    return spaced.find(({ count }) => (seen += count) > total * share)?.pitch ?? Infinity;
  };
  return { tight: at(0.1), middle: at(0.5) };
}

export function chipSize(piece, own, scale) {
  const room = Math.max(piece.tight, scale * LED_DETAIL_LINE_PX);
  // Only a strip too dense for the piece's size draws smaller, so its LEDs never overlap.
  return Math.min(Math.max(scale * 9, room * 0.32), scale * 40, room * 0.72, own * 0.9);
}

// The centre is the LED's own colour, a little lighter. It used to run most of the way to
// white, as a bare LED looks to the eye, but then every warm or pale colour read as white
// dots (Adrian, 2026-12-23): the artwork has to say which colour plays.
function buildChipParts(size, tint, selected) {
  const win = size * 0.8;
  const square = { x: -size / 2, y: -size / 2, width: size, height: size, rx: size * 0.16 };
  return {
    body: <>
      <rect {...square} fill={BODY} stroke={tint} strokeWidth={size * (selected ? 0.14 : 0.09)}/>
      <circle r={win / 2} fill={DARK}/>
    </>,
    glow: <>
      <rect {...square} fill="currentColor" opacity={0.38}/>
      <circle r={size * 0.48} fill="currentColor"/>
      <circle r={win * 0.3} fill="color-mix(in oklch, currentColor 86%, white)" opacity={0.95}/>
      <circle cx={-win * 0.14} cy={-win * 0.14} r={win * 0.14} fill="white" opacity={0.14}/>
    </>,
  };
}

// An end pixel is the thing being looked for: a soft halo and a thin rounded frame in the
// chip's own shape make it findable under labels and selection marks without shouting.
function EndMark({ color, size }) {
  return <>
    <rect x={-size * 0.95} y={-size * 0.95} width={size * 1.9} height={size * 1.9} rx={size * 0.5} fill={color} opacity={0.2}/>
    <rect x={-size * 0.85} y={-size * 0.85} width={size * 1.7} height={size * 1.7} rx={size * 0.42} fill="none" stroke={color} strokeWidth={size * 0.15}/>
  </>;
}

// The end pixels of a strip whose lights are painted on the bitmap: they go over it.
export const StripEndMarks = memo(function StripEndMarks({ pixels, marker, piece, scale }) {
  const { pitch, dirs } = useMemo(() => ({ pitch: pitchOf(pixels), dirs: tangents(pixels) }), [pixels]);
  const size = chipSize(piece, pitch, scale);
  return pixels.map((px, i) => END_MARK[marker[i]] && (
    <g key={i} data-marker={marker[i]} pointerEvents="none" transform={`translate(${px.x} ${px.y}) rotate(${dirs[i].deg})`}>
      <EndMark color={END_MARK[marker[i]]} size={size}/>
    </g>
  ));
});

const at = value => Math.round(value * 1000) / 1000;

// Every chip of a strip in two outlines instead of three elements per LED: the bodies, and
// the dark windows in them. Used where the light is painted over them on a bitmap.
export function chipOutlines(pixels, dirs, size) {
  const half = size / 2;
  const round = size * 0.16;
  const win = size * 0.4;
  let bodies = '';
  let windows = '';
  pixels.forEach((px, i) => {
    const d = dirs[i];
    const p = (x, y) => `${at(px.x + x * d.x - y * d.y)} ${at(px.y + x * d.y + y * d.x)}`;
    const corner = `A${at(round)} ${at(round)} 0 0 1 `;
    bodies += `M${p(round - half, -half)}L${p(half - round, -half)}${corner}${p(half, round - half)}L${p(half, half - round)}${corner}${p(half - round, half)}`
      + `L${p(round - half, half)}${corner}${p(-half, half - round)}L${p(-half, round - half)}${corner}${p(round - half, -half)}Z`;
    windows += `M${p(-win, 0)}A${at(win)} ${at(win)} 0 1 1 ${p(win, 0)}A${at(win)} ${at(win)} 0 1 1 ${p(-win, 0)}Z`;
  });
  return { bodies, windows };
}

// `marker`: per pixel 'white' | 'blue' | 'red' | 'green' | 'dim' (see lib/wiringMarker.js). White and
// red replace the pattern colour whatever the Light toggle says; 'dim' leaves
// the pixel at its usual resting look.
// Memoised: only a strip whose own light changed is drawn again for a new picture.
export const LedStyleStrip = memo(function LedStyleStrip({ style, pixels, leds = null, lit = Boolean(leds), lightsElsewhere = false, piece = null, tint, scale, selected = false, stripId, marker = null, numbers = true }) {
  const { pitch, dirs, wire } = useMemo(() => ({
    pitch: pitchOf(pixels || []),
    dirs: tangents(pixels || []),
    wire: (pixels || []).map((px, i) => `${i ? 'L' : 'M'}${px.x} ${px.y}`).join(' '),
  }), [pixels]);
  const spacing = piece || { tight: pitch, middle: pitch };
  const size = chipSize(spacing, pitch, scale);
  const parts = useMemo(() => buildChipParts(size, tint, selected), [size, tint, selected]);
  const outlines = useMemo(() => (lightsElsewhere && pixels?.length ? chipOutlines(pixels, dirs, size) : null), [lightsElsewhere, pixels, dirs, size]);
  if (!pixels?.length) return null;
  const marked = hasMarkerLight(marker);
  const lights = pixels.map((_, i) => (marked && MARKER_LIGHT[marker[i]] ? { color: MARKER_LIGHT[marker[i]], level: 1 } : ledLight(leds?.[i])));
  const colorOf = i => lights[i]?.color || DARK;
  // The eye sees half power as well over half as bright, so the drawn strength is lifted; it still starts at nothing.
  const levelOf = i => (lights[i]?.level || 0) ** 0.55;
  const markOf = i => (marked && MARKER_LIGHT[marker[i]] ? marker[i] : undefined);
  const detail = stripDetail(spacing, pitch, scale, marked);

  // Far out the LEDs are closer than a few screen pixels: the strip reads as one
  // continuous line of light, each stretch in its own LED's colour.
  if (detail === 'line') {
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    return (
      <g pointerEvents="none" data-strip-chips={stripId} data-detail="line" strokeLinecap="round">
        <path d={wire} fill="none" stroke={tint} strokeWidth={scale * 4.2} opacity={0.5}/>
        {lightsElsewhere ? <path d={wire} fill="none" stroke={DARK} strokeWidth={scale * 2.6}/> : pixels.map((px, i) => {
          const a = i ? mid(pixels[i - 1], px) : px;
          const b = i < pixels.length - 1 ? mid(px, pixels[i + 1]) : px;
          const d = `M${a.x} ${a.y} L${px.x} ${px.y} L${b.x} ${b.y}`;
          return <g key={i} fill="none" strokeWidth={scale * 2.6}>
            <path d={d} stroke={DARK}/>
            {lights[i] && <path d={d} stroke={colorOf(i)} opacity={levelOf(i)}/>}
          </g>;
        })}
      </g>
    );
  }

  if (style === 'chip') {
    // Close in the chips grow with the zoom (up to 40 screen px) so each LED stays the thing you see.
    // Lit, the wire steps back and the light fills its chip, so the LEDs are what you see.
    // Shared by every LED of the strip, so a new frame only changes each LED's colour and strength.
    const { body, glow } = parts;
    return (
      <g pointerEvents="none" data-strip-chips={stripId}>
        <path d={wire} fill="none" stroke={tint} strokeWidth={Math.min(scale * 0.8, size * 0.11)} opacity={lit || marked ? 0.22 : 0.45}/>
        {outlines ? <>
          <path d={outlines.bodies} fill={BODY} stroke={tint} strokeWidth={size * (selected ? 0.14 : 0.09)}/>
          <path d={outlines.windows} fill={DARK}/>
        </> : pixels.map((px, i) => (
          <g key={i} data-marker={markOf(i)} transform={`translate(${px.x} ${px.y}) rotate(${dirs[i].deg})`}>
            {body}
            {lights[i] && <g color={colorOf(i)} opacity={levelOf(i)}>{glow}</g>}
            {END_MARK[markOf(i)] && <EndMark color={END_MARK[markOf(i)]} size={size}/>}
          </g>
        ))}
        {detail === 'numbered' && numbers && <LedNumbers pixels={pixels} dirs={dirs} size={size} scale={scale} pitch={pitch}/>}
      </g>
    );
  }

  if (style === 'bead') {
    const r = Math.min(scale * 5, spacing.tight * 0.4, pitch * 0.45);
    return (
      <g pointerEvents="none" data-strip-chips={stripId}>
        <path d={wire} fill="none" stroke={tint} strokeWidth={Math.min(scale * 0.7, r * 0.2)} opacity={0.5}/>
        {pixels.map((px, i) => (
          <g key={i} data-marker={markOf(i)}>
            {lights[i] && <circle cx={px.x} cy={px.y} r={r * 1.7} fill={colorOf(i)} opacity={0.22 * levelOf(i)}/>}
            <circle cx={px.x} cy={px.y} r={r} fill={BODY} stroke={tint} strokeWidth={r * (selected ? 0.34 : 0.24)}/>
            <circle cx={px.x} cy={px.y} r={r * 0.5} fill={DARK}/>
            {lights[i] && <circle cx={px.x} cy={px.y} r={r * 0.5} fill={colorOf(i)} opacity={levelOf(i)}/>}
          </g>
        ))}
      </g>
    );
  }

  // tube
  const half = Math.min(scale * 7, spacing.tight * 0.4, pitch * 0.45);
  const thick = Math.min(scale * 6, spacing.tight * 0.6, pitch * 0.6);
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
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={DARK} strokeWidth={thick * 0.62}/>
            {lights[i] && <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={colorOf(i)} strokeWidth={thick * 0.62} opacity={levelOf(i)}/>}
          </g>
        );
      })}
    </g>
  );
});
