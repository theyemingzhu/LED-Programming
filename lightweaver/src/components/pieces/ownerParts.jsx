// Small parts the owner's screens share.
import { useEffect, useState } from 'react';
import { OWNER_LIMITS, cleanName } from '../../lib/ownerSetShape.js';

const Glyph = ({ children }) => (
  <svg className="piece-glyph" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{children}</svg>
);
export const Back = () => <Glyph><path d="M12.5 4.5L7 10l5.5 5.5" /></Glyph>;
export const Gear = () => <Glyph><circle cx="10" cy="10" r="2.6" /><path d="M10 2.8v2M10 15.2v2M2.8 10h2M15.2 10h2M4.9 4.9l1.4 1.4M13.7 13.7l1.4 1.4M15.1 4.9l-1.4 1.4M6.3 13.7l-1.4 1.4" /></Glyph>;
export const Plus = () => <Glyph><path d="M10 4.5v11M4.5 10h11" /></Glyph>;
export const Check = () => <Glyph><path d="M4.5 10.5l3.6 3.6 7.4-8" /></Glyph>;
export const Dice = () => <Glyph><rect x="3.5" y="3.5" width="13" height="13" rx="3" /><path d="M7.2 7.2h.01M12.8 7.2h.01M10 10h.01M7.2 12.8h.01M12.8 12.8h.01" /></Glyph>;
export const Shuffle = () => <Glyph><path d="M3 6h2.5c4 0 4.5 8 8.5 8H17M3 14h2.5c1.6 0 2.6-1.3 3.4-2.9M11 8.9C11.7 7.3 12.5 6 14 6h3M15 4l2 2-2 2M15 12l2 2-2 2" /></Glyph>;
const Grip = () => <Glyph><path d="M4.5 7.5h11M4.5 12.5h11" /></Glyph>;

export function GripButton({ name, ...handlers }) {
  return (
    <button type="button" className="owner-grip" aria-label={`Move ${name}. Drag, or use the up and down keys.`} title="Drag to reorder" {...handlers}><Grip /></button>
  );
}

/** A name in a box. Saved on leaving it or on Enter; an empty one goes back. */
export function NameField({ value, label, onSave, testId }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const keep = () => {
    const name = cleanName(text);
    if (name && name !== value) onSave(name);
    else setText(value);
  };
  return (
    <input type="text" className="owner-field" aria-label={label} data-testid={testId} value={text} maxLength={OWNER_LIMITS.name}
      autoComplete="off" onChange={event => setText(event.target.value)} onBlur={keep}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
  );
}

export function SliderField({ label, word, value, onChange, testId, min = 0, max = 100, step = 1 }) {
  return (
    <label className="owner-slider">
      <span>{label}</span><output>{word}</output>
      <input type="range" className="lw" min={min} max={max} step={step} value={value} data-testid={testId}
        aria-label={label} aria-valuetext={word}
        style={{ '--fill': `${((value - min) / (max - min)) * 100}%` }} onChange={event => onChange(Number(event.target.value))} />
    </label>
  );
}
