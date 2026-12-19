import { FADES, setCompsFade, setCompsView, useCompsFade, useCompsView } from './compsGridStore.js';
import './comps-grid.css';

// The two small segmented controls the Comps strip and the All view's bar share.
// Fixed button widths, so choosing one never moves anything.

export function FadeSegment({ prefix = 'comp-fade' }) {
  const fade = useCompsFade();
  return (
    <span className="cg-seg-group" role="group" aria-label="Fade between comps">
      <span className="cg-seg-label">Fade</span>
      <span className="mini-seg cg-seg">
        {FADES.map(item => (
          <button key={item.ms} type="button" className={`cg-seg-btn${fade === item.ms ? ' on' : ''}`} aria-pressed={fade === item.ms}
                  data-testid={`${prefix}-${item.ms}`} onClick={() => setCompsFade(item.ms)}>{item.label}</button>
        ))}
      </span>
    </span>
  );
}

export function ViewSegment() {
  const view = useCompsView();
  return (
    <span className="mini-seg cg-seg" role="group" aria-label="What the canvas shows">
      <button type="button" className={`cg-seg-btn cg-seg-btn--wide${view === 'strip' ? ' on' : ''}`} aria-pressed={view === 'strip'}
              data-testid="comps-view-strip" title="Show the comp that is open" onClick={() => setCompsView('strip')}>Strip</button>
      <button type="button" className={`cg-seg-btn cg-seg-btn--wide${view === 'all' ? ' on' : ''}`} aria-pressed={view === 'all'}
              data-testid="comps-view-all" title="Show every comp as its own board" onClick={() => setCompsView('all')}>All</button>
    </span>
  );
}
