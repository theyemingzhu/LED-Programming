import { useEffect, useState } from 'react';
import { activeGrouping, allLayers, isKaleidoscope, kaleidoscopeSidesOf } from '../../../lib/groupings.js';
import { FULL_OVERLAYS_SENTENCE, placeTakeCell } from '../../../lib/compGrid.js';
import { TAKE_COLOURS, TAKE_FOLDS, addTake, nextTakeIdentity, takePicture } from '../../../lib/paintTake.js';
import { useProject } from '../../../state/ProjectContext.jsx';
import { useGroupings } from '../hooks/useGroupings.js';
import { selectOverlay } from '../layers/overlayStore.js';
import { markGridCell } from '../comps/compsGridStore.js';
import {
  enterPaintLive, exitPaintLive, paintElapsedMs, setPaintBrush, sayPaint, setPaintColour, setPaintFold, startPaintRecording, stopPaintRecording, usePaintLive,
} from './paintLiveStore.js';
import '../paint-live.css';

// The fold a new Paint live session starts with: the sides of the arrangement's
// Kaleidoscope layer when it has one (the nearest fold on offer), else 4.
export function defaultPaintFold(grouping) {
  const layer = allLayers(grouping?.layers || []).find(isKaleidoscope);
  if (!layer) return 4;
  const sides = kaleidoscopeSidesOf(layer);
  return TAKE_FOLDS.reduce((best, fold) => (Math.abs(fold - sides) < Math.abs(best - sides) ? fold : best), 4);
}

/** Open Paint live on the open arrangement. */
export const openPaintLive = grouping => enterPaintLive(defaultPaintFold(grouping));

const BRUSHES = [
  { id: 'trail', label: 'Trail', title: 'Trail: a comet with a tail', icon: <path d="M2 14c4-1 7-4 9-9m-3 7c3-1 5-3 6-6M13 3l.5 2.500L16 6l-2.500.5"/> },
  { id: 'glow', label: 'Glow', title: 'Glow: wide and soft', icon: <><circle cx="9" cy="9" r="3"/><circle cx="9" cy="9" r="6.500" strokeOpacity="0.5"/></> },
  { id: 'spark', label: 'Spark', title: 'Spark: short and twinkly', icon: <path d="M9 2v4M9 12v4M2 9h4M12 9h4M4.500 4.500l2 2M11.500 11.500l2 2M13.500 4.500l-2 2M6.500 11.500l-2 2"/> },
];

let mounted = 0;

const clock = ms => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// The floating controls over the canvas while Paint live is on: a small dock on
// the left (Brush, Colour, Fold), the Rec pill along the bottom, Done at the
// top right. The side panels are put away by the screen (la--paint-live).
export function PaintLiveDock({ strips }) {
  const paint = usePaintLive();
  const { projectId } = useProject();
  const [groupings, update] = useGroupings(projectId, strips);
  const grouping = activeGrouping(groupings);
  const [elapsed, setElapsed] = useState(0);
  // Leaving the screen ends the mode. (A StrictMode remount in development
  // unmounts and mounts at once, so the exit waits a moment and checks.)
  useEffect(() => {
    mounted += 1;
    return () => { mounted -= 1; setTimeout(() => { if (mounted === 0) exitPaintLive(); }, 0); };
  }, []);
  useEffect(() => {
    if (!paint.recording) { setElapsed(0); return undefined; }
    const id = setInterval(() => setElapsed(paintElapsedMs()), 200);
    return () => clearInterval(id);
  }, [paint.recording]);

  const stop = () => {
    const take = stopPaintRecording();
    if (!take || !grouping) return;
    let placed = null;
    update(current => {
      const made = addTake(current, { ...take, ...nextTakeIdentity(current) });
      if (!made.takeId) return current;
      // The first empty overlay row of the open comp, else a new row; the take is kept either way.
      placed = placeTakeCell(made.state, grouping.id, { picture: takePicture(made.takeId, take.fold, 0), blend: 'add', amount: 1 });
      return placed.state;
    });
    if (placed?.rowId) {
      selectOverlay(grouping.id, placed.rowId);
      markGridCell({ groupingId: grouping.id, columnId: placed.columnId, rowId: placed.rowId });
    } else if (placed?.full) sayPaint(FULL_OVERLAYS_SENTENCE);
  };

  const visible = strips.filter(Boolean);
  const locked = paint.recording;
  return (
    <>
      <div className="pl-dock pl-panel" data-testid="paint-live-dock" role="group" aria-label="Paint live tools">
        <div className="pl-group" role="group" aria-label="Brush">
          <span className="pl-label">Brush</span>
          <div className="pl-row">
            {BRUSHES.map(brush => (
              <button key={brush.id} type="button" className="pl-chip pl-brush" aria-pressed={paint.brush === brush.id} disabled={locked}
                      data-testid={`paint-brush-${brush.id}`} aria-label={brush.label} title={brush.title} onClick={() => setPaintBrush(brush.id)}>
                <svg viewBox="0 0 18 18" aria-hidden="true">{brush.icon}</svg>
              </button>
            ))}
          </div>
        </div>
        <div className="pl-group" role="group" aria-label="Colour">
          <span className="pl-label">Colour</span>
          <div className="pl-row">
            {TAKE_COLOURS.map(colour => (
              <button key={colour.id} type="button" className="pl-dot" aria-pressed={paint.colourId === colour.id} disabled={locked}
                      data-testid={`paint-colour-${colour.id}`} aria-label={colour.name} title={colour.name}
                      style={{ background: `rgb(${colour.rgb.join(',')})` }} onClick={() => setPaintColour(colour.id)}/>
            ))}
          </div>
        </div>
        <div className="pl-group" role="group" aria-label="Fold">
          <span className="pl-label">Fold</span>
          <div className="pl-row">
            {TAKE_FOLDS.map(fold => (
              <button key={fold} type="button" className="pl-fold" aria-pressed={paint.fold === fold} disabled={locked}
                      data-testid={`paint-fold-${fold}`} aria-label={`Fold ${fold} ${fold === 1 ? 'way' : 'ways'}`}
                      title={fold === 1 ? 'No fold' : `Folded ${fold} ways around the middle`} onClick={() => setPaintFold(fold)}>{fold}</button>
            ))}
          </div>
        </div>
      </div>

      <div className="pl-pill pl-panel" data-testid="paint-live-pill" role="group" aria-label="Record">
        <button type="button" className="pl-rec" data-testid="paint-live-rec" aria-pressed={paint.recording} disabled={!visible.length}
                title={paint.recording ? 'Stop and keep this take' : 'Record a take'} onClick={() => (paint.recording ? stop() : startPaintRecording(visible))}>
          <i aria-hidden="true"/>{paint.recording ? 'Stop' : 'Rec'}
        </button>
        <span className="pl-time" data-testid="paint-live-time">{clock(elapsed)}</span>
        <span className="pl-say" data-testid="paint-live-say" role="status">
          {paint.say || (paint.recording ? 'Drag for a trail, tap for a ripple, hold to light it all.' : '')}
        </span>
        <button type="button" className="pl-done" data-testid="paint-live-done" onClick={() => { if (paint.recording) stop(); exitPaintLive(); }}>Done</button>
      </div>

    </>
  );
}
