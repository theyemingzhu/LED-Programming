import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { availableFilters, filterKey } from '../../../lib/swatchFilter.js';
import './swatch-filter.css';

// The filter button and its chips: find a swatch by colour, pace, motion or
// sound. The chips open beside the side panel, so the tiles stay in view and
// change as each chip is pressed. Used by the Swatches panel and Patterns.

const GAP = 8;
const icon = <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11L9.5 8.5v4l-3 1v-5z"/></svg>;

// facetsList: a function giving the facets of every swatch on offer; only called while the chips are open.
export function SwatchFilter({ selected, onChange, facetsList, className = '', testId = 'swatch-filter' }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState(null);
  const buttonRef = useRef(null);
  const boxRef = useRef(null);
  const groups = open ? availableFilters(facetsList(), selected) : [];

  // Left of the panel the button sits in; with no room there, over the button.
  useLayoutEffect(() => {
    if (!open) { setPlace(null); return undefined; }
    const put = () => {
      const button = buttonRef.current;
      const box = boxRef.current;
      if (!button || !box) return;
      const at = button.getBoundingClientRect();
      const panel = button.closest('.ptn, .dock-panel, aside') || button;
      const { width, height } = box.getBoundingClientRect();
      const beside = panel.getBoundingClientRect().left - width - GAP;
      const fits = beside >= GAP;
      const left = fits ? beside : Math.min(Math.max(GAP, at.right - width), window.innerWidth - width - GAP);
      const below = at.bottom + GAP;
      let top = fits ? at.bottom - height : at.top - height - GAP;
      if (!fits && top < GAP) top = below;
      top = Math.max(GAP, Math.min(top, window.innerHeight - height - GAP));
      setPlace(current => (current && current.left === left && current.top === top ? current : { left, top }));
    };
    put();
    window.addEventListener('resize', put);
    return () => window.removeEventListener('resize', put);
  });

  useEffect(() => {
    if (!open) return undefined;
    const outside = event => {
      if (!boxRef.current?.contains(event.target) && !buttonRef.current?.contains(event.target)) setOpen(false);
    };
    const onKey = event => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const toggle = key => {
    const next = new Set(selected);
    if (!next.delete(key)) next.add(key);
    onChange(next);
  };
  const label = selected.size ? `Filter: ${selected.size} on` : 'Filter by colour, pace or motion';

  return (
    <>
      <button type="button" ref={buttonRef} className={`${className}${selected.size ? ' swf-on' : ''}`} data-testid={testId}
              aria-label={label} title={label} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(value => !value)}>{icon}</button>
      {open && createPortal(
        <div ref={boxRef} className="swf" role="dialog" aria-label="Filter swatches" data-testid={`${testId}-chips`}
             style={place || { left: 0, top: 0, visibility: 'hidden' }}>
          <button type="button" className="swf-chip" aria-pressed={!selected.size} data-testid={`${testId}-all`}
                  onClick={() => onChange(new Set())}>All</button>
          {groups.map(group => (
            <div key={group.id} className="swf-group" role="group" aria-label={group.label}>
              {group.chips.map(item => {
                const key = filterKey(group.id, item.id);
                return (
                  <button key={key} type="button" className="swf-chip" aria-pressed={selected.has(key)} data-filter={key}
                          onClick={() => toggle(key)}>{item.label}</button>
                );
              })}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
