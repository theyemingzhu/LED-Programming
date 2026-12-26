import { useMemo } from 'react';
import { useProject } from '../../../state/ProjectContext.jsx';
import { useGroupings } from '../hooks/useGroupings.js';
import { activeGrouping } from '../../../lib/groupings.js';
import { activeColumnId } from '../../../lib/compColumns.js';
import { allComps } from '../../../lib/compGrid.js';
import { earlierLooks, lookToComp } from '../../../lib/lookToComp.js';
import { normalizeSavedLooks } from '../../../lib/sectionLookModel.js';
import { pieceShape } from '../../../lib/pieceShape.js';
import { PieceCanvas } from './PieceCanvas.jsx';
import { playComp } from './playComp.js';
import { setCompsView } from './compsGridStore.js';
import { frameOfColumn, useCompClock } from './useCompFrames.js';
import './comps-grid.css';

// The All view: every comp as its own board on the canvas, a scaled copy of the
// piece playing that comp, two across. Click a board to play it; double-click to
// open it and go back to one comp. Saved looks from before comps follow at the
// end: a click opens one as a comp (lib/lookToComp.js).
export function AllCompsBoards({ strips, art = strips, viewBox }) {
  const { projectId, standaloneController, patchBoard, layoutSymmetry } = useProject();
  const [groupings, update] = useGroupings(projectId, strips);
  const grouping = activeGrouping(groupings);
  const context = useMemo(() => ({ stripIds: strips.map(strip => strip.id), patchBoard, symmetry: layoutSymmetry }), [strips, patchBoard, layoutSymmetry]);
  const boards = useMemo(() => {
    const openId = grouping ? activeColumnId(grouping) : null;
    const comps = allComps(groupings).map(({ groupingId, column }) => ({
      key: groupingId === grouping?.id ? column.id : `${groupingId}-${column.id}`, state: groupings, groupingId, columnId: column.id, name: column.name,
      playing: groupingId === grouping?.id && column.id === openId,
    }));
    const looks = !grouping ? [] : earlierLooks(groupings, normalizeSavedLooks(standaloneController?.looks)).flatMap(look => {
      const made = lookToComp(groupings, grouping.id, look, context);
      return made ? [{ key: `look-${look.id}`, look, state: made.state, groupingId: made.groupingId, columnId: made.columnId, name: look.label, playing: false }] : [];
    });
    return [...comps, ...looks];
  }, [groupings, grouping, standaloneController?.looks, context]);
  const t = useCompClock(Boolean(grouping), 12);
  const shape = useMemo(() => pieceShape(art), [art, viewBox]);
  if (!grouping) return null;
  const play = board => {
    if (board.look) { update(current => lookToComp(current, grouping.id, board.look, context)?.state || current); return; }
    playComp(update, groupings.groupings.find(item => item.id === board.groupingId), board.columnId, { otherArrangement: board.groupingId !== grouping.id });
  };
  return (
    <div className="cg-all" data-testid="comps-all" role="group" aria-label="All comps">
      {boards.map((board, index) => (
        <button key={board.key} type="button" className={`cg-board${board.playing ? ' is-playing' : ''}`} data-testid={`comp-board-${board.key}`} data-playing={board.playing ? 'true' : undefined}
                aria-pressed={board.playing} aria-label={`${board.name}${board.playing ? ', on the piece' : ''}`}
                title={board.look ? 'A look you saved earlier. Click to play it as a comp.' : undefined}
                onClick={() => play(board)}
                onDoubleClick={() => { play(board); setCompsView('strip'); }}>
          <span className="cg-board-art"><PieceCanvas strips={art} frame={frameOfColumn(board.state, board.groupingId, board.columnId, strips, t)} viewBox={viewBox} round={shape === 'round'} ring={board.playing}/></span>
          <span className="cg-board-name"><span className="cg-board-num">{index + 1}</span><span>{board.name}</span></span>
          <span className="cg-board-live cg-board-live-pad">{board.playing ? 'On the piece' : board.look ? 'Earlier look' : ''}</span>
        </button>
      ))}
    </div>
  );
}
