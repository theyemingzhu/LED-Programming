import { useMemo } from 'react';
import { PieceCanvas } from '../comps/PieceCanvas.jsx';
import { frameOfColumn } from '../comps/useCompFrames.js';

// The piece itself, wearing this Moment's comp: what the clip looks like on the wall.
// Still, except for the Moment under the playhead, which moves with the Timeline.
export function MomentPicture({ moment, arrangements, piece, seconds }) {
  const frame = useMemo(
    () => frameOfColumn(arrangements, moment.groupingId, moment.columnId || null, piece.strips, seconds),
    [arrangements, moment.groupingId, moment.columnId, piece.strips, seconds],
  );
  return (
    <span className="tl-moment-pic" data-testid={`timeline-picture-${moment.id}`} aria-hidden="true">
      <PieceCanvas strips={piece.strips} frame={frame} viewBox={piece.viewBox} round={piece.round} tight/>
    </span>
  );
}
