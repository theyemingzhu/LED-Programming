import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { swatchWhere } from '../../../lib/swatchWhere.js';
import { swatchMotionLine } from '../../../lib/swatchWords.js';
import { shownStops } from '../../../lib/swatchMotionPrint.js';
import './swatch-card.css';

// The info card for a swatch the pointer (or keyboard focus) rests on: its name,
// its colours as a bar and as a short strip of moving dots, its motion in words,
// and where it is used. It sits to the LEFT of the side panel, over the canvas
// edge, so it does not cover the strip being tried. It never takes the pointer.

const DOTS = 24;
const dotIndexes = Array.from({ length: DOTS }, (_, at) => at);

const channels = hex => {
  const text = String(hex || '').replace('#', '');
  const full = text.length === 3 ? [...text].map(ch => ch + ch).join('') : text;
  return [0, 2, 4].map(at => parseInt(full.slice(at, at + 2), 16) || 0);
};

// The palette at a position 0..1, wrapping round, blended between neighbouring colours.
function sampleAt(rgbs, position) {
  const scaled = (((position % 1) + 1) % 1) * rgbs.length;
  const from = Math.floor(scaled);
  const mix = scaled - from;
  const a = rgbs[from % rgbs.length];
  const b = rgbs[(from + 1) % rgbs.length];
  return `rgb(${a.map((value, at) => Math.round(value + (b[at] - value) * mix)).join(' ')})`;
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
export function usedLine(groupings, swatchId) {
  const where = swatchWhere(groupings, null, swatchId);
  if (!where.total) return 'Not used yet';
  const parts = [];
  if (where.layers.length) parts.push(plural(where.layers.length, 'layer'));
  if (where.strips.length) parts.push(plural(where.strips.length, 'strip'));
  return `On ${parts.join(' and ')}`;
}

const reduced = () => {
  try { return window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true; } catch { return false; }
};

export function SwatchCard({ entry, anchor, groupings }) {
  const cardRef = useRef(null);
  const dotsRef = useRef(null);
  const [place, setPlace] = useState(null);
  const palette = shownStops({ patternId: entry.pattern.id, palette: entry.pattern.pal, look: entry });
  const gradient = `linear-gradient(90deg, ${palette.join(', ')})`;
  const paletteKey = palette.join(',');

  // Beside the side panel's left edge, level with the swatch, and kept on screen.
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card || !anchor?.isConnected) { setPlace(null); return; }
    const side = anchor.closest('aside.side, .la-side-floating, [data-testid="layers-panel"]') || anchor;
    const edge = side.getBoundingClientRect().left;
    const box = anchor.getBoundingClientRect();
    const { width, height } = card.getBoundingClientRect();
    const gap = 12;
    const left = Math.max(gap, edge - width - gap);
    const top = Math.min(Math.max(gap, box.top + box.height / 2 - height / 2), window.innerHeight - height - gap);
    setPlace(current => (current && current.left === left && current.top === top ? current : { left, top }));
  }, [anchor, entry.id]);

  // The dots drift through the palette at the swatch's own speed. A cheap stand-in for the pattern, not the pattern.
  useEffect(() => {
    const host = dotsRef.current;
    if (!host) return undefined;
    const rgbs = paletteKey.split(',').map(channels);
    const dots = [...host.children];
    const paint = seconds => dots.forEach((dot, at) => { dot.style.background = sampleAt(rgbs, at / DOTS - seconds * 0.12 * (entry.speed || 1)); });
    paint(0);
    if (reduced()) return undefined;
    let frame = 0;
    const started = performance.now();
    const tick = now => { paint((now - started) / 1000); frame = window.requestAnimationFrame(tick); };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [paletteKey, entry.speed]);

  // Dim brightness the way the swatch does, so a dark look reads dark.
  const glow = Math.max(0.2, Math.min(1, entry.brightness ?? 1));
  return createPortal(
    <div ref={cardRef} className="swc" data-swatch-card={entry.id} data-testid="swatch-card" role="status"
         style={place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: 'hidden' }}>
      <div className="swc-name" data-testid="swatch-card-name">{entry.label}</div>
      <div className="swc-bar" style={{ background: gradient, filter: `brightness(${glow})` }}/>
      <div className="swc-dots" ref={dotsRef} aria-hidden="true" style={{ filter: `brightness(${glow})` }}>
        {dotIndexes.map(at => <i key={at}/>)}
      </div>
      <div className="swc-motion" data-testid="swatch-card-motion">{swatchMotionLine(entry)}</div>
      <div className="swc-used" data-testid="swatch-card-used">{usedLine(groupings, entry.id)}</div>
    </div>,
    document.body,
  );
}
