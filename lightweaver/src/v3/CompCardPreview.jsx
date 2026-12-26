import React, { useEffect, useMemo, useState } from 'react';
import { claimLiveStream, releaseLiveStream, useLiveFrameStream, useLiveStreamOwner } from '../components/layout/hooks/useLiveFrameStream.js';
import { compFrameReader } from '../lib/layoutLiveFrame.js';
import { wiringGuardFor } from '../lib/cardWiringMatch.js';
import { liveStreamProblem, lightsStateOf } from '../lib/lightsStateLine.js';
import { followOf, usePublishFollow } from '../lib/followState.js';
import { useFollowRetry } from '../components/layout/hooks/useFollowRetry.js';
import { useFollowStopped } from '../components/layout/hooks/useFollowStopped.js';

// A composition can span many zones. Stream the same frames as the artwork
// instead of saving it or issuing a separate command for every layer.
// It draws nothing: the top bar says what the piece is doing (PieceStatus.jsx).
export function CompCardPreview({ frame, design, segments, compiled, cardLink, projectId, busy, permitted, blackout, holding }) {
  const [wanted, setWanted] = useState(false);
  const [problem, setProblem] = useState('');
  const owner = useLiveStreamOwner();
  const reader = useMemo(() => compFrameReader(segments, compiled), [segments, compiled]);
  const outputs = cardLink.readiness?.outputs;
  const wiring = useMemo(() => wiringGuardFor('physical', outputs, compiled?.outputs), [outputs, compiled]);
  const cardId = cardLink.card?.id;
  const reason = blackout ? 'The lights are off. Recover lights first.'
    : !permitted || !cardId || !cardLink.host ? 'Check the connected card and open its project first.'
    : !reader || wiring.state === 'unknown' ? 'Waiting for the complete layout and wiring.'
    : wiring.blocks ? wiring.sentence : '';
  const running = wanted && !reason && !busy && owner === 'patterns';
  const live = useLiveFrameStream({
    running, host: running ? cardLink.host : '', cardId, projectId, screen: 'pattern', immediateStop: true,
    getFrame: () => frame.current?.segments === segments ? reader?.(frame.current.pixels) : null,
  });
  const failure = liveStreamProblem(live);
  const stopped = useFollowStopped(design, () => setWanted(false));
  useEffect(() => {
    if (!wanted) return;
    if (failure) setProblem(failure);
    if (reason || busy || owner !== 'patterns' || failure) setWanted(false);
  }, [wanted, owner, reason, busy, failure]);
  useEffect(() => {
    holding.current = running || live?.state === 'stopping';
    if (!wanted) releaseLiveStream('patterns');
  }, [wanted, running, live?.state, holding]);
  useEffect(() => () => {
    holding.current = false;
    releaseLiveStream('patterns');
  }, [holding]);

  // The piece follows this page by itself: no button (Adrian, 2026-12-26).
  const auto = !wanted && !reason && !busy && !problem && !owner && !stopped && live?.state !== 'stopping';
  useEffect(() => {
    if (!auto) return;
    claimLiveStream('patterns');
    setWanted(true);
  }, [auto]);
  const lights = lightsStateOf({ wanted, live });
  useFollowRetry(problem, () => setProblem(''), lights?.tone === 'live');
  usePublishFollow('patterns', !reason, live?.otherWindow ? 'window' : followOf(lights, problem), problem);
  return null;
}
