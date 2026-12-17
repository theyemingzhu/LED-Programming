import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

// What Reflect can do with the strips, asked where the mirror line was set.
// Every choice says what it does on the card, not only on the drawing.
const CHOICES = [
  {
    id: 'flip', label: 'Flip it', testId: 'reflect-flip',
    help: 'The strips move to their mirrored place. Same strips, same outputs, LED order unchanged. The card plays exactly as before.',
  },
  {
    id: 'twin', label: 'Add a twin on the same output', testId: 'reflect-twin',
    help: 'For two strips wired in parallel on one data wire, which always light the same. Adds no LEDs and nothing for the card to play.',
  },
  {
    id: 'new', label: 'Add a new strip', testId: 'reflect-new',
    help: 'A real strip with its own LEDs, mirrored on the drawing. It plays its own part on the card. To make it reflect the first one, put both in a Kaleidoscope.',
  },
];

export function ReflectPopover({ at, onChoose, onCancel }) {
  const ref = useRef(null);
  useEffect(() => {
    const first = ref.current?.querySelector('button');
    first?.focus?.({ preventScroll: true });
  }, []);
  if (!at) return null;
  const left = Math.max(8, Math.min(at.x + 8, (typeof window === 'undefined' ? 1200 : window.innerWidth) - 304));
  const top = Math.max(8, Math.min(at.y + 8, (typeof window === 'undefined' ? 800 : window.innerHeight) - 260));
  // A portal: a fixed box inside a blurred ancestor would be placed against that ancestor.
  return createPortal(
    <div ref={ref} className="la-reflect-pop" role="dialog" aria-label="Reflect these strips" data-testid="reflect-popover"
         style={{ left, top }} onPointerDown={event => event.stopPropagation()}>
      {CHOICES.map(choice => (
        <button key={choice.id} type="button" className="la-reflect-choice" data-testid={choice.testId}
                title={choice.help} onClick={() => onChoose(choice.id)}>
          <span className="la-reflect-label">{choice.label}</span>
          <span className="la-reflect-help">{choice.help}</span>
        </button>
      ))}
      <button type="button" className="la-reflect-cancel" data-testid="reflect-cancel" onClick={onCancel}>Cancel</button>
    </div>,
    document.body,
  );
}

// The mirror line, drawn across the whole view through its point.
export function ReflectLine({ line, unit }) {
  if (!line?.point) return null;
  const t = line.angle * Math.PI / 180;
  const far = 100000;
  const dx = Math.cos(t) * far;
  const dy = Math.sin(t) * far;
  return (
    <g data-testid="reflect-line" data-angle={Number(line.angle.toFixed(2))} pointerEvents="none">
      <line x1={line.point.x - dx} y1={line.point.y - dy} x2={line.point.x + dx} y2={line.point.y + dy}
            stroke="var(--accent-hi)" strokeWidth="1.5" strokeDasharray="6 4" vectorEffect="non-scaling-stroke"/>
      <circle cx={line.point.x} cy={line.point.y} r={4 * unit} fill="var(--bg-panel)" stroke="var(--accent-hi)" strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"/>
    </g>
  );
}
