import { useEffect, useMemo, useRef, useState } from 'react';
import { useProject } from '../../../state/ProjectContext.jsx';
import { useCardStatus } from '../../../hooks/useCardStatus.js';
import { useGroupings } from './useGroupings.js';
import { followOf, usePublishFollow } from '../../../lib/followState.js';
import { useEditorPaused } from '../../../lib/installedLook.js';
import { layoutPhysicalFrame } from '../../../lib/layoutLiveFrame.js';
import { liveStreamProblem, lightsStateOf } from '../../../lib/lightsStateLine.js';
import { physicalStrips } from '../../../lib/stripTwins.js';
import { useCardWiringGuard } from '../layers/CardWiringGuard.jsx';
import { useFollowRetry } from './useFollowRetry.js';
import { useFollowPower } from './useFollowPower.js';
import { useFollowStopped } from './useFollowStopped.js';
import { editorLeads, useCheckingLights, useEditorController } from '../../../lib/editorControl.js';
import { compSource } from '../../../lib/whatPlays.js';
import { swatchLabel } from '../timeline/timelineColours.js';
import { useTimelineEngagementState } from '../timeline/timelineEngagement.js';
import { claimLiveStream, releaseLiveStream, useLiveFrameStream, useLiveStreamOwner } from './useLiveFrameStream.js';

// The real strips show the frame the artwork is drawing, live, whenever the card
// is connected (Adrian, 2026-12-26: no Live button). Live frames only, never
// saved; the card's own look comes back when Layout is left. `inFront` is false
// while the Wiring tab, which has its own marker, has the lights.
export function useFollowArtwork({ state, strips, groupings, liveFrameRef = null, inFront = true }) {
  const { projectId, compiledWiring } = useProject();
  const { previewPlaying, togglePreviewPlaying } = state;
  const timeline = useTimelineEngagementState();
  const previewError = timeline.engaged ? timeline.error : state.layoutPreviewError;
  const card = useCardStatus({ enabled: true });
  const cardId = card.status?.cardId;
  const control = useEditorController(cardId);
  const viewer = card.connected && !editorLeads(control);
  const checking = useCheckingLights(cardId);
  const source = useMemo(() => timeline.engaged ? ['Timeline', timeline.label].filter(Boolean).join(' · ')
    : compSource(groupings, strips, swatchLabel), [groupings, strips, timeline.engaged, timeline.label]);
  const paused = useEditorPaused(cardId, projectId);
  // A card that holds other pins or counts gets each frame laid out for its own wires (guard.fit).
  const wiringGuard = useCardWiringGuard(card);
  const now = useRef(null);
  now.current = { strips, compiledWiring, fit: wiringGuard.fit };
  // A card that says it holds another project is another piece, and an empty one
  // is nobody's yet. Both are left alone, also when that happens while following.
  const notThisPiece = card.connected && (wiringGuard.otherPiece || wiringGuard.emptyCard);
  const wiringHeld = wiringGuard.noSharedPin || notThisPiece;
  const powerHold = useFollowPower(card.status, projectId, card.connected && !wiringHeld);
  const [liveWanted, setLiveWanted] = useState(false);
  const [problem, setProblem] = useState('');
  const streamOwner = useLiveStreamOwner();
  // The canvas keeps its last good picture on a renderer fault. Sending that
  // picture repeatedly would keep an obsolete preview marked live.
  const allowed = !viewer && !checking && !control.busy && !powerHold && !paused && card.connected && Boolean(compiledWiring?.ok) && !previewError;
  const live = useLiveFrameStream({
    running: liveWanted && inFront && allowed && !wiringHeld,
    editorFollow: true, bootId: card.status?.bootId, source,
    // Naming a card lets the lights get ready for it, so only one that answers and is this piece is named.
    host: card.connected && !notThisPiece ? card.host || '' : '', cardId, projectId,
    // The canvas can still show the comp while the first Timeline picture
    // is being rendered. Never send that fallback under the Timeline name.
    getFrame: () => timeline.engaged && !timeline.ready ? null
      : now.current.fit(layoutPhysicalFrame(liveFrameRef?.current, now.current.strips, now.current.compiledWiring)),
  });
  useEffect(() => { if (!inFront || !allowed || (streamOwner && streamOwner !== 'arrange')) setLiveWanted(false); }, [inFront, allowed, streamOwner]);
  useEffect(() => { if (notThisPiece) setLiveWanted(false); }, [notThisPiece]);
  useEffect(() => { if (!liveWanted) releaseLiveStream('arrange'); }, [liveWanted]);
  useEffect(() => () => releaseLiveStream('arrange'), []);
  useEffect(() => { setLiveWanted(false); }, [projectId, cardId]);
  // A stream that fails says so and stands down: the words never claim the
  // strip is following when nothing is reaching it. Then it tries again.
  useEffect(() => {
    if (paused) { setProblem(''); return; }
    const found = liveStreamProblem(live);
    if (!found || !liveWanted) return;
    setProblem(found);
    setLiveWanted(false);
  }, [live, liveWanted, paused]);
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
  const lights = lightsStateOf({ wanted: liveWanted && allowed, live });
  useFollowRetry(problem, () => setProblem(''), lights?.tone === 'live');
  usePublishFollow('arrange', inFront && !wiringHeld, checking ? 'light-test' : powerHold || (paused ? 'paused' : previewError?.waiting ? 'preview-waiting'
    : previewError ? 'preview-stopped' : viewer ? 'viewing' : followOf(lights, problem)), previewError?.message || problem);
  return { card, wiringGuard, liveWanted, powerHold };
}

// The same, for the moments the Layers panel is not on screen (Specs, Advanced).
export function FollowArtwork({ state, liveFrameRef }) {
  const { projectId } = useProject();
  const strips = useMemo(() => physicalStrips(state.strips), [state.strips]);
  const [groupings] = useGroupings(projectId, strips);
  useFollowArtwork({ state, strips, groupings, liveFrameRef });
  return null;
}
