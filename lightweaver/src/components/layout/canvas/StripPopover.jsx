import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

// What a double-click on a strip offers, where the pointer is. Two strips wired to
// one output always light the same but only one is drawn: this draws the other one.
// Pointing at a choice shows the middle line it mirrors across (onAim).
const CHOICES = {
  across: { label: 'Same light on the other side', help: 'For two strips wired to one output. The second one shows on the other half, left or right. The card plays exactly as before.' },
  down: { label: 'Same light above and below', help: 'The same, with the second strip on the top or bottom half.' },
};

export function StripPopover({ pop, onAim, onChoose, onCancel }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.querySelector('button:not(:disabled)')?.focus?.({ preventScroll: true });
    const outside = event => { if (!ref.current?.contains(event.target)) onCancel(); };
    window.addEventListener('pointerdown', outside, true);
    return () => { window.removeEventListener('pointerdown', outside, true); onAim(null); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const left = Math.max(8, Math.min(pop.at.x + 12, window.innerWidth - 304));
  const top = Math.max(8, Math.min(pop.at.y + 12, window.innerHeight - 290));
  const on = pop.side !== 'off';
  // A portal: a fixed box inside a blurred ancestor would be placed against that ancestor.
  return createPortal(
    <div ref={ref} className="la-reflect-pop" role="dialog" aria-label={pop.name} data-testid="strip-popover"
         style={{ left, top }} onPointerDown={event => event.stopPropagation()}>
      <span className="la-strip-pop-name">{pop.name}</span>
      {on ? (
        <button type="button" className="la-reflect-choice" data-testid="strip-pop-off" onClick={() => onChoose('off')}>
          <span className="la-reflect-label">Take the other side away</span>
          <span className="la-reflect-help">Only this strip is drawn again. The card plays exactly as before.</span>
        </button>
      ) : pop.sides.map(side => (
        <button key={side.id} type="button" className="la-reflect-choice" data-testid={`strip-pop-${side.id}`} disabled={Boolean(side.reason)}
                onPointerEnter={() => onAim(side.id)} onFocus={() => onAim(side.id)} onClick={() => onChoose(side.id)}>
          <span className="la-reflect-label">{CHOICES[side.id].label}</span>
          <span className="la-reflect-help">{side.reason || CHOICES[side.id].help}</span>
        </button>
      ))}
      <button type="button" className="la-reflect-cancel" data-testid="strip-pop-settings" onClick={() => onChoose('settings')}>Strip settings</button>
    </div>,
    document.body,
  );
}
