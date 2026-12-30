import { useMemo } from 'react';
import { activeColumnId } from '../../lib/compColumns.js';
import { activeGrouping } from '../../lib/groupings.js';
import { useMediaMatch } from '../../lib/useMediaMatch.js';
import { useProject } from '../../state/ProjectContext.jsx';
import { PieceCanvas } from '../layout/comps/PieceCanvas.jsx';
import { frameOfColumn, useCompClock } from '../layout/comps/useCompFrames.js';
import { useGroupings } from '../layout/hooks/useGroupings.js';

/** The open project's piece in small, playing its open comp. `fallback` stands in while it has no lights or nothing to play. */
export function LitPiece({ className = '', fallback = null }) {
  const { projectId, strips, viewBox } = useProject();
  const [groupings] = useGroupings(projectId, strips);
  const still = useMediaMatch('(prefers-reduced-motion: reduce)');
  const grouping = activeGrouping(groupings);
  const lit = Boolean(grouping) && strips.some(strip => strip.pixels?.length);
  const now = useCompClock(lit && !still, 8);
  const t = still ? 0 : now;
  const frame = useMemo(
    () => (lit ? frameOfColumn(groupings, grouping.id, activeColumnId(grouping), strips, t) : null),
    [lit, groupings, grouping, strips, t],
  );
  if (!frame) return fallback;
  return <span className={className} data-testid="lit-piece" aria-hidden="true"><PieceCanvas strips={strips} frame={frame} viewBox={viewBox} tight/></span>;
}
