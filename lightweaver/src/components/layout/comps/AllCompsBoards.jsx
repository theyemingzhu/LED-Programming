import { useMemo } from 'react';
import { useProject } from '../../../state/ProjectContext.jsx';
import { useGroupings } from '../hooks/useGroupings.js';
import { activeGrouping } from '../../../lib/groupings.js';
import { activeColumnId, columnsOf } from '../../../lib/compColumns.js';
import { pieceShape } from '../../../lib/pieceShape.js';
import { PieceCanvas } from './PieceCanvas.jsx';
import { playComp } from './playComp.js';
import { setCompsView } from './compsGridStore.js';
import { useCompFrames } from './useCompFrames.js';
import './comps-grid.css';

// The All view: every comp of the open arrangement as its own board on the
// canvas, a scaled copy of the piece playing that comp's look, two across.
// Click a board to play it; double-click to open it and go back to one comp.
export function AllCompsBoards({ strips, art = strips, viewBox }) {
  const { projectId } = useProject();
  const [groupings, update] = useGroupings(projectId, strips);
  const grouping = activeGrouping(groupings);
  const columns = useMemo(() => columnsOf(grouping), [grouping]);
  const frames = useCompFrames({ groupings, groupingId: grouping?.id, columns, strips, enabled: Boolean(grouping), fps: 12 });
  const shape = useMemo(() => pieceShape(art), [art, viewBox]);
  if (!grouping) return null;
  const openId = activeColumnId(grouping);
  return (
    <div className="cg-all" data-testid="comps-all" role="group" aria-label="All comps">
      {columns.map((column, index) => {
        const playing = column.id === openId;
        return (
          <button key={column.id} type="button" className={`cg-board${playing ? ' is-playing' : ''}`} data-testid={`comp-board-${column.id}`} data-playing={playing ? 'true' : undefined}
                  aria-pressed={playing} aria-label={`${column.name}${playing ? ', on the piece' : ''}`}
                  onClick={() => playComp(update, grouping, column.id)}
                  onDoubleClick={() => { playComp(update, grouping, column.id); setCompsView('strip'); }}>
            <span className="cg-board-art"><PieceCanvas strips={art} frame={frames.get(column.id)} viewBox={viewBox} round={shape === 'round'} ring={playing}/></span>
            <span className="cg-board-name"><span className="cg-board-num">{index + 1}</span><span>{column.name}</span></span>
            <span className="cg-board-live cg-board-live-pad">{playing ? 'On the piece' : ''}</span>
          </button>
        );
      })}
    </div>
  );
}
