// "Linked pieces", a small step inside All together: which pieces of the place
// play together, and which hangs first. Nothing is saved until Done, and then
// once. Contract: docs/place-set.md.
import { useRef, useState } from 'react';

import { IconGrip } from '../card/CardIcons.jsx';
import { moveCard } from '../../lib/linkPieces.js';
import { dropIndex, pieceSpot, spotLabel } from '../../lib/placeSet.js';

// artworks: every piece this person can see, the linked ones first, in order.
// linked: the ids that play together now. pieces: what was found, or null while looking.
// onSave(ids) answers { ok }. onDone closes the step.
export function LinkPieces({ artworks, linked, pieces, busy, sentence, onBlink, onSave, onDone }) {
  const [order, setOrder] = useState(() => artworks.map(artwork => artwork.id));
  const [on, setOn] = useState(() => new Set(linked));
  const [drag, setDrag] = useState(null); // { id, from, startY, dy, middles }
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const [said, setSaid] = useState('');
  const listRef = useRef(null);
  const chosen = order.filter(id => on.has(id));
  const nameOf = id => artworks.find(artwork => artwork.id === id)?.name;

  const put = next => {
    if (next.join('|') === order.join('|')) return;
    setOrder(next);
    setProblem('');
    setSaid(`From left to right: ${next.filter(id => on.has(id)).map(nameOf).join(', ')}.`);
  };
  const toggle = id => {
    setProblem('');
    setOn(now => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; });
  };
  const done = async () => {
    if (chosen.join('|') === linked.join('|')) { onDone(); return; }
    setSaving(true);
    setProblem('');
    const result = await onSave(chosen);
    if (result?.ok) { onDone(); return; }
    setSaving(false);
    setProblem(`Not saved, so the pieces are linked as they were. ${result?.error?.message || 'Try again.'}`);
  };

  // A mouse drags the whole card. A finger drags by the handle, so the sheet still scrolls.
  const start = (event, id) => {
    const handle = event.target.closest('[data-link-handle]');
    if (event.button !== 0 || saving || (!handle && (event.pointerType !== 'mouse' || event.target.closest('button, label')))) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const middles = [...listRef.current.children].map(element => {
      const box = element.getBoundingClientRect();
      return box.top + box.height / 2;
    });
    setDrag({ id, from: order.indexOf(id), startY: event.clientY, dy: 0, middles });
  };
  const end = event => {
    if (!drag) return;
    setDrag(null);
    if (event.type === 'pointercancel') return;
    const to = dropIndex(drag.middles, drag.from, drag.middles[drag.from] + event.clientY - drag.startY);
    put(moveCard(order, drag.id, to - drag.from));
  };

  return (
    <div className="link-step" role="group" aria-label="Linked pieces" data-testid="link-step">
      <p className="place-panel-line">Choose the pieces that play together. Drag them into the order they hang, from left to right.</p>
      <ul className="link-cards" ref={listRef}>
        {order.map(id => {
          const name = nameOf(id);
          const piece = pieces?.find(item => item.artworkId === id);
          const linkedNow = on.has(id);
          const spot = pieceSpot(chosen.indexOf(id), chosen.length);
          const found = !pieces ? 'looking' : piece?.reachable ? 'found' : 'not found';
          return (
            <li key={id} className="link-card" data-testid="link-card" data-linked={linkedNow ? 'yes' : 'no'} data-dragging={drag?.id === id || undefined}
              style={drag?.id === id ? { transform: `translateY(${drag.dy}px)` } : undefined}
              onPointerDown={linkedNow ? event => start(event, id) : undefined}
              onPointerMove={event => { if (drag?.id === id) { const dy = event.clientY - drag.startY; setDrag(now => now && { ...now, dy }); } }}
              onPointerUp={end} onPointerCancel={end}>
              <div className="link-card-top">
                {linkedNow && (
                  <button type="button" className="link-handle" data-link-handle aria-label={`Move ${name}, ${spotLabel(spot)}. Use the arrow keys.`}
                    title="Drag to say where it hangs, or use the arrow keys" disabled={saving}
                    onKeyDown={event => {
                      const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
                      if (!step) return;
                      event.preventDefault();
                      // Past the next linked piece, also when one that is off lies between.
                      const next = chosen[chosen.indexOf(id) + step];
                      if (next) put(moveCard(order, id, order.indexOf(next) - order.indexOf(id)));
                    }}><IconGrip size={16} /></button>
                )}
                <span className="link-words">
                  <strong>{name}</strong>
                  <span>{linkedNow ? spotLabel(spot) : 'On its own'} · {found}</span>
                </span>
                <button type="button" className="btn ghost-sm" aria-label={`Blink ${name}`} title="Dim this piece for a moment, to see which one it is"
                  disabled={!piece?.reachable || busy || saving} onClick={() => onBlink(piece)}>Blink</button>
              </div>
              <label className="link-switch">
                <span>Plays with the others</span>
                <input type="checkbox" role="switch" aria-label={`${name} plays with the others`} checked={linkedNow} disabled={saving} onChange={() => toggle(id)} />
              </label>
            </li>
          );
        })}
      </ul>
      <span className="sr-only" aria-live="polite">{said}</span>
      {(problem || sentence) && <p className="place-sentence" role={problem ? 'alert' : 'status'} data-testid="link-sentence">{problem || sentence}</p>}
      <div className="link-actions">
        <button type="button" className="btn ghost-sm" disabled={saving} onClick={onDone}>Cancel</button>
        <button type="button" className="btn primary" data-testid="link-done" disabled={saving} onClick={() => void done()}>{saving ? 'Saving' : 'Done'}</button>
      </div>
    </div>
  );
}
