import { useEffect, useState } from 'react';
import { activeGrouping, allLayers, isKaleidoscope, kaleidoscopeSidesOf } from '../../../lib/groupings.js';
import { FULL_OVERLAYS_SENTENCE, placeTakeCell } from '../../../lib/compGrid.js';
import { TAKE_COLOURS, addTake, nextTakeIdentity, takePicture } from '../../../lib/paintTake.js';
import { useProject } from '../../../state/ProjectContext.jsx';
import { useGroupings } from '../hooks/useGroupings.js';
import { selectOverlay } from '../layers/overlayStore.js';
import { markGridCell } from '../comps/compsGridStore.js';
import {
  enterPaintLive, exitPaintLive, paintElapsedMs, sayPaint, setPaintBrush, setPaintColour, setPaintFold, startPaintRecording, stopPaintRecording, usePaintLive,
} from './paintLiveStore.js';
import '../paint-live.css';

// The folds Paint live offers (the take format also knows 3).
export const PAINT_FOLDS = Object.freeze([1, 2, 4, 6, 8]);

// The fold a new Paint live session starts with: the sides of the arrangement's
// Kaleidoscope layer when it has one (the nearest fold on offer), else 4.
export function defaultPaintFold(grouping) {
  const layer = allLayers(grouping?.layers || []).find(isKaleidoscope);
  if (!layer) return 4;
  const sides = kaleidoscopeSidesOf(layer);
  return PAINT_FOLDS.reduce((best, fold) => (Math.abs(fold - sides) < Math.abs(best - sides) ? fold : best), 4);
}

/** Enter Paint live on the open arrangement (the tool in the tool strip, and the Comps cells, call this). */
export const openPaintLive = grouping => enterPaintLive(defaultPaintFold(grouping));

const BRUSHES = [
  { id: 'trail', label: 'Trail', title: 'Trail: a comet with a tail' },
  { id: 'glow', label: 'Glow', title: 'Glow: wide and soft' },
  { id: 'spark', label: 'Spark', title: 'Spark: short and twinkly' },
];

let mounted = 0;

const clock = ms => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// Paint live's options, in the Control bar while the tool is chosen:
// Brush, Colour, Fold on the left; the record timer, Stop and Done on the right.
// (LayoutCanvas puts it in the Control bar's slot.)
export function PaintLiveBar({ strips }) {
  const paint = usePaintLive();
  const { projectId } = useProject();
  const [groupings, update] = useGroupings(projectId, strips);
  const grouping = activeGrouping(groupings);
  const [elapsed, setElapsed] = useState(0);
  // The fold a session starts with follows the arrangement (its Kaleidoscope's sides).
  useEffect(() => { if (grouping) setPaintFold(defaultPaintFold(grouping)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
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
    <div className="lw-control-bar lw-paint-bar" data-testid="paint-live-dock" data-kind="paint" role="toolbar" aria-label="Paint live">
      <span className="cb-name pl-bar-name">Paint live</span>
      <span className="cb-sep" aria-hidden="true"/>
      <span className="cb-field" role="group" aria-label="Brush">
        <span className="cb-label">Brush</span>
        <span className="mini-seg">
          {BRUSHES.map(brush => (
            <button key={brush.id} type="button" className={`pl-seg-btn${paint.brush === brush.id ? ' on' : ''}`} aria-pressed={paint.brush === brush.id} disabled={locked}
                    data-testid={`paint-brush-${brush.id}`} title={brush.title} onClick={() => setPaintBrush(brush.id)}>{brush.label}</button>
          ))}
        </span>
      </span>
      <span className="cb-field" role="group" aria-label="Colour">
        <span className="cb-label">Colour</span>
        <span className="pl-dots">
          {TAKE_COLOURS.map(colour => (
            <button key={colour.id} type="button" className="pl-dot" aria-pressed={paint.colourId === colour.id} disabled={locked}
                    data-testid={`paint-colour-${colour.id}`} aria-label={colour.name} title={colour.name}
                    style={{ background: `rgb(${colour.rgb.join(',')})` }} onClick={() => setPaintColour(colour.id)}/>
          ))}
        </span>
      </span>
      <span className="cb-field" role="group" aria-label="Fold">
        <span className="cb-label">Fold</span>
        <span className="mini-seg">
          {PAINT_FOLDS.map(fold => (
            <button key={fold} type="button" className={`pl-seg-btn pl-seg-btn--num${paint.fold === fold ? ' on' : ''}`} aria-pressed={paint.fold === fold} disabled={locked}
                    data-testid={`paint-fold-${fold}`} aria-label={`Fold ${fold} ${fold === 1 ? 'way' : 'ways'}`}
                    title={fold === 1 ? 'No fold' : `Folded ${fold} ways around the middle`} onClick={() => setPaintFold(fold)}>{fold}</button>
          ))}
        </span>
      </span>
      <span className="cb-grow"/>
      <span className="pl-say" data-testid="paint-live-say" role="status">{paint.say}</span>
      <span className="pl-rec-readout" data-testid="paint-live-pill" data-recording={paint.recording ? 'true' : 'false'}>
        <i className="pl-rec-dot" aria-hidden="true"/>
        <span className="pl-time" data-testid="paint-live-time">{clock(elapsed)}</span>
      </span>
      <button type="button" className="pl-rec-btn" data-testid="paint-live-rec" aria-pressed={paint.recording} disabled={!visible.length}
              title={paint.recording ? 'Stop and keep this take' : 'Record a take'} onClick={() => (paint.recording ? stop() : startPaintRecording(visible))}>
        {paint.recording ? 'Stop' : 'Record'}
      </button>
      <button type="button" className="pl-done-btn" data-testid="paint-live-done" onClick={() => { if (paint.recording) stop(); exitPaintLive(); }}>Done</button>
    </div>
  );
}
