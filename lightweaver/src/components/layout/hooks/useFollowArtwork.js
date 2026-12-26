import { useEffect, useMemo, useRef, useState } from 'react';
import { useProject } from '../../../state/ProjectContext.jsx';
import { useCardStatus } from '../../../hooks/useCardStatus.js';
import { useGroupings } from './useGroupings.js';
import { followOf, usePublishFollow } from '../../../lib/followState.js';
import { layoutPhysicalFrame } from '../../../lib/layoutLiveFrame.js';
import { liveStreamProblem, lightsStateOf } from '../../../lib/lightsStateLine.js';
import { physicalStrips } from '../../../lib/stripTwins.js';
import { useCardWiringGuard } from '../layers/CardWiringGuard.jsx';
import { useFollowRetry } from './useFollowRetry.js';
import { useFollowStopped } from './useFollowStopped.js';
import { claimLiveStream, releaseLiveStream, useLiveFrameStream, useLiveStreamOwner } from './useLiveFrameStream.js';

// The real strips show the frame the artwork is drawing, live, whenever the card
// is connected (Adrian, 2026-12-26: no Live button). Live frames only, never
// saved; the card's own look comes back when Layout is left. `inFront` is false
// while the Wiring tab, which has its own marker, has the lights.
export function useFollowArtwork({ state, strips, groupings, liveFrameRef = null, inFront = true }) {
  const { projectId, compiledWiring } = useProject();
  const { previewPlaying, togglePreviewPlaying } = state;
  const card = useCardStatus({ enabled: true });
  const cardId = card.status?.cardId;
  // A card that holds other pins or counts gets each frame laid out for its own wires (guard.fit).
  const wiringGuard = useCardWiringGuard(card);
  const now = useRef(null);
  now.current = { strips, compiledWiring, fit: wiringGuard.fit };
  // A card that says it holds another project is another piece, and an empty one
  // is nobody's yet. Both are left alone, also when that happens while following.
  const notThisPiece = card.connected && (wiringGuard.otherPiece || wiringGuard.emptyCard);
  const wiringHeld = wiringGuard.noSharedPin || notThisPiece;
  const [liveWanted, setLiveWanted] = useState(false);
  const [problem, setProblem] = useState('');
  const streamOwner = useLiveStreamOwner();
  const allowed = card.connected && Boolean(compiledWiring?.ok);
  const live = useLiveFrameStream({
    running: liveWanted && inFront && allowed && !wiringHeld,
    // Naming a card lets the lights get ready for it, so only one that answers and is this piece is named.
    host: card.connected && !notThisPiece ? card.host || '' : '', cardId, projectId,
    getFrame: () => now.current.fit(layoutPhysicalFrame(liveFrameRef?.current, now.current.strips, now.current.compiledWiring)),
  });
  useEffect(() => { if (!inFront || !allowed || (streamOwner && streamOwner !== 'arrange')) setLiveWanted(false); }, [inFront, allowed, streamOwner]);
  useEffect(() => { if (notThisPiece) setLiveWanted(false); }, [notThisPiece]);
  useEffect(() => { if (!liveWanted) releaseLiveStream('arrange'); }, [liveWanted]);
  useEffect(() => () => releaseLiveStream('arrange'), []);
  useEffect(() => { setLiveWanted(false); }, [projectId, cardId]);
  // A stream that fails says so and stands down: the words never claim the
  // strip is following when nothing is reaching it. Then it tries again.
  useEffect(() => {
    const found = liveStreamProblem(live);
    if (!found || !liveWanted) return;
    setProblem(found);
    setLiveWanted(false);
  }, [live, liveWanted]);
  const stopped = useFollowStopped(groupings, why => { if (why === 'stop') setLiveWanted(false); });
  // Coming back from Wiring takes the lights straight from its marker, with no gap.
  const auto = !stopped && inFront && allowed && !notThisPiece && !liveWanted && !problem && (!streamOwner || streamOwner === 'wiring') && live?.state !== 'stopping';
  useEffect(() => {
    if (!auto) return;
    claimLiveStream('arrange');
    // The lights keep moving only while the preview does: start it, and a pause holds the last frame.
    if (!previewPlaying) togglePreviewPlaying();
    setLiveWanted(true);
  }, [auto]); // eslint-disable-line react-hooks/exhaustive-deps
  const lights = lightsStateOf({ wanted: liveWanted, live });
  useFollowRetry(problem, () => setProblem(''), lights?.tone === 'live');
  usePublishFollow('arrange', inFront && !wiringHeld, followOf(lights, problem), problem);
  return { card, wiringGuard, liveWanted };
}

// The same, for the moments the Layers panel is not on screen (Specs, Advanced).
export function FollowArtwork({ state, liveFrameRef }) {
  const { projectId } = useProject();
  const strips = useMemo(() => physicalStrips(state.strips), [state.strips]);
  const [groupings] = useGroupings(projectId, strips);
  useFollowArtwork({ state, strips, groupings, liveFrameRef });
  return null;
}
