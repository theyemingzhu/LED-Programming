import { useMemo, useRef } from 'react';
import { activeGrouping } from '../../lib/groupings.js';
import { activeColumnId, columnsOf } from '../../lib/compColumns.js';
import { pieceShape } from '../../lib/pieceShape.js';
import { PieceCanvas } from '../layout/comps/PieceCanvas.jsx';
import { playComp } from '../layout/comps/playComp.js';
import { useCompFrames } from '../layout/comps/useCompFrames.js';

const lit = frame => [...(frame?.values() || [])].some(strip => strip?.leds?.some(led => led && led.r + led.g + led.b > 60));

// One big pad per comp of the open arrangement (the columns of the Comps grid).
// A tap plays that comp, exactly as a click on its chip in the grid does.
/** Play a comp in Stage. Pads and the song strip both switch through here. */
export const playPad = (update, grouping, columnId) => playComp(update, grouping, columnId);

// `onPick(columnId)` may take a tap for itself (the song strip, giving a part its look).
export function StagePads({ groupings, update, strips, art = strips, viewBox, liveFrameRef, onPick = null }) {
  const grouping = activeGrouping(groupings);
  const columns = useMemo(() => columnsOf(grouping), [grouping]);
  const frames = useCompFrames({ groupings, groupingId: grouping?.id, columns, strips, enabled: Boolean(grouping), fps: 8 });
  const round = useMemo(() => pieceShape(art, viewBox) === 'round', [art, viewBox]);
  const openId = grouping ? activeColumnId(grouping) : null;
  // A comp whose layers name no look of their own has no thumbnail to draw. Its
  // pad shows what the canvas showed while it played, and keeps that.
  const seen = useRef(new Map());
  const pictureOf = columnId => {
    const drawn = frames.get(columnId);
    if (lit(drawn)) return drawn;
    if (columnId === openId && lit(liveFrameRef?.current)) seen.current.set(columnId, liveFrameRef.current);
    return seen.current.get(columnId) || drawn;
  };
  return (
    <div className="stg-pads" role="group" aria-label="Comps">
      {grouping && columns.map((column, index) => {
        const playing = column.id === openId;
        return (
          <button key={column.id} type="button" className="stg-btn stg-pad" data-testid={`stage-pad-${index + 1}`} aria-pressed={playing}
                  title={playing ? `${column.name} is playing` : `Play ${column.name}`} onClick={() => { if (!onPick?.(column.id)) playPad(update, grouping, column.id); }}>
            <span className="stg-pad-art"><PieceCanvas strips={art} frame={pictureOf(column.id)} viewBox={viewBox} round={round} tight label=""/></span>
            <span className="stg-pad-words">
              <span className="stg-pad-name">{column.name}</span>
              <span className="stg-pad-sub">{playing ? 'Playing' : 'Comp'}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
